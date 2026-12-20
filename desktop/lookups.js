const { Resolver } = require('node:dns/promises')
const { domainToASCII } = require('node:url')
const { spawn } = require('node:child_process')
const { createInterface } = require('node:readline')
const { setTimeout: wait } = require('node:timers/promises')
const ipaddr = require('ipaddr.js')
const { canonical } = require('../trace')
const { scope } = require('./geo')
const { tokenValue } = require('./credentials')

const providers = ['offline', 'nexttrace', 'nextv4', 'ipip', 'ipsb']
const names = {
  nexttrace: 'NextTrace API v3',
  nextv4: 'NextTrace API v4',
  ipip: 'IPIP.NET',
  ipsb: 'IP.SB',
}
function clean(value) {
  return typeof value === 'string'
    ? value
        .replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, '')
        .trim()
        .slice(0, 240)
    : ''
}
function publicIP(value) {
  const ip = canonical(value)
  if (!ip || scope(ip)) return ''
  const addr = ipaddr.process(ip)
  return addr.range() === 'unicast' ? addr.toString() : ''
}
function asNumber(value) {
  const parsed = String(value ?? '').match(/^(?:AS)?(\d{1,10})$/i)
  return parsed && +parsed[1] > 0 && +parsed[1] <= 4294967295 ? +parsed[1] : undefined
}
function failure(reason) {
  return { error: reason }
}
function coordinates(a, b) {
  const valid = (x) =>
    typeof x === 'number' || (typeof x === 'string' && /^-?\d+(?:\.\d+)?$/.test(x.trim()))
  if (!valid(a) || !valid(b) || !(Math.abs(+a) <= 90 && Math.abs(+b) <= 180) || (!+a && !+b)) return {}
  return { lat: +a, lon: +b }
}
function parseHttp(provider, body, ip, lang = 'zh-CN') {
  if (!body || typeof body !== 'object') return failure('invalid')
  const source = names[provider]
  let country, region, city, district, code, org, providerASN, isp, coord, prefix, address
  if (provider === 'ipip') {
    if (body.ret !== 'ok') return failure('rejected')
    const loc = body.data?.location
    if (!loc) return failure('empty')
    address = body.data.ip
    country = loc.country_name
    region = loc.region_name
    city = loc.city_name
    district = loc.district_name
    code = loc.country_code
    org = loc.owner_domain
    isp = loc.isp_domain
    providerASN = loc.asn
    coord = coordinates(loc.latitude, loc.longitude)
  } else if (provider === 'nextv4') {
    if (body.error) return failure('rejected')
    const pick = (key) =>
      lang === 'en' ? body[key + '_en'] || body[key] : body[key] || body[key + '_en']
    address = body.ip
    country = pick('country')
    region = pick('prov')
    city = pick('city')
    district = body.district
    org = body.owner || body.domain
    isp = body.isp
    providerASN = body.asnumber
    prefix = body.prefix
    coord = coordinates(body.lat, body.lng)
  } else if (provider === 'ipsb') {
    address = body.ip
    country = body.country
    region = body.region
    city = body.city
    code = body.country_code
    org = body.asn_organization || body.organization
    isp = body.isp
    providerASN = body.asn
    coord = coordinates(body.latitude, body.longitude)
  } else return failure('invalid')
  if (address && canonical(String(address)) !== ip) return failure('invalid')
  const label = [...new Set([country, region, city, district].map(clean).filter(Boolean))].join(' · ')
  const asn = asNumber(providerASN)
  if (!label && !asn && !clean(isp) && !clean(org)) return failure('empty')
  let block
  if (prefix && typeof prefix === 'string') {
    try {
      const cidr = ipaddr.parseCIDR(prefix)
      if (ipaddr.parse(ip).match(cidr)) block = cidr[0].toString() + '/' + cidr[1]
    } catch {}
  }
  return {
    source,
    label,
    country: clean(country),
    region: clean(region),
    city: clean(city),
    code: /^[A-Z]{2}$/.test(code) ? code : undefined,
    org: clean(org),
    isp: clean(isp),
    asn,
    block,
    anycast: /\banycast\b|任播/i.test(label),
    ...coord,
  }
}
function parseNali(line, ip) {
  if (!line.startsWith(ip + ' [') || !line.endsWith(']')) return failure('empty')
  const raw = clean(line.slice(ip.length + 2, -1))
  if (!raw || /^(?:网络故障|网络错误|Network (?:Error|Failure)|Unknown|未知|N\/A)$/i.test(raw))
    return failure('empty')
  const parts = raw.split(/,\s+/)
  const asn = asNumber(parts[0])
  if (asn) parts.shift()
  // --nali intentionally drops absent/duplicate fields. Never infer city/coordinates from position.
  const label = parts.join(' · ')
  return { source: names.nexttrace, asn, label, anycast: /\banycast\b|任播/i.test(raw) }
}
async function readResponse(response) {
  if (!response.ok) {
    await response.body?.cancel().catch(() => {})
    return failure(
      response.status === 429 ? 'quota' : [401, 403].includes(response.status) ? 'auth' : 'network',
    )
  }
  if (!response.body) return failure('empty')
  const chunks = []
  let n = 0
  for await (const part of response.body) {
    n += part.length
    if (n > 262144) return failure('invalid')
    chunks.push(part)
  }
  try {
    return { body: JSON.parse(Buffer.concat(chunks).toString('utf8')) }
  } catch {
    return failure('invalid')
  }
}

// A manual, separate view of route origins. The result never overwrites a location database
// or claims to identify which site answered a particular probe.
async function bgpOrigins(value, fetch) {
  const ip = publicIP(value)
  if (!ip) return failure('invalid')
  const url = new URL('https://stat.ripe.net/data/network-info/data.json')
  url.searchParams.set('resource', ip)
  url.searchParams.set('sourceapp', 'electrace')
  const signal = AbortSignal.timeout(6000)
  try {
    const response = await fetch(url.href, {
      credentials: 'omit',
      headers: { Accept: 'application/json' },
      redirect: 'error',
      cache: 'no-store',
      signal,
    })
    const result = await readResponse(response)
    if (result.error) return result
    const body = result.body
    if (body?.status !== 'ok' || !Array.isArray(body.data?.asns)) return failure('invalid')
    if (!body.data.prefix || !body.data.asns.length) return failure('empty')
    const asns = [...new Set(body.data.asns.map(asNumber).filter(Boolean))]
    if (!asns.length || asns.length > 128) return failure('invalid')
    try {
      const [network, length] = ipaddr.parseCIDR(body.data.prefix)
      if (!ipaddr.parse(ip).match(network, length)) return failure('invalid')
      return { prefix: network.toString() + '/' + length, asns, at: Date.now() }
    } catch {
      return failure('invalid')
    }
  } catch {
    return failure(signal.aborted ? 'timeout' : 'network')
  }
}

async function httpLookup({ provider, ip, fetch, lang, token, signal }) {
  ip = publicIP(ip)
  if (!ip || !['nextv4', 'ipip', 'ipsb'].includes(provider)) return failure('invalid')
  const headers = { Accept: 'application/json' }
  let url
  if (provider === 'nextv4') {
    url = 'https://api.nxtrace.org/v4/ipGeo?ip=' + encodeURIComponent(ip)
    headers['X-NextTrace-Token'] = tokenValue(token)
  } else if (provider === 'ipip') {
    url = 'https://ipapi.ipip.net/query/' + ip
    headers.Token = tokenValue(token)
  } else url = 'https://api.ip.sb/geoip/' + ip
  const timeout = AbortSignal.timeout(5200)
  try {
    const response = await fetch(url, {
      headers,
      credentials: 'omit',
      redirect: 'error',
      cache: 'no-store',
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    })
    const result = await readResponse(response)
    if (result.error) return result
    const parsed = parseHttp(provider, result.body, ip, lang)
    if (
      token &&
      !parsed.error &&
      Object.values(parsed).some((value) => typeof value === 'string' && value.includes(token.trim()))
    )
      return failure('invalid')
    return parsed
  } catch {
    return failure(signal?.aborted ? 'cancelled' : timeout.aborted ? 'timeout' : 'network')
  }
}

// Use the upstream, verified CLI for the official no-token mode. Only numeric addresses
// enter stdin. One child handles a complete trace, including repeated MTR rounds.
class NaliSession {
  constructor(next, settings, launch = spawn) {
    this.next = next
    this.settings = settings
    this.launch = launch
    this.pending = new Map()
    this.requests = new Map()
    this.closed = false
  }
  async open() {
    if (!this.next || !(await this.next.status()).ready) return 'install'
    if (this.closed) return 'cancelled'
    const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^NEXTTRACE_/i.test(k)))
    if (this.settings.proxy) env.NEXTTRACE_PROXY = 'http://127.0.0.1:7890'
    const args = [
      '--nali',
      '-d',
      'NextTrace-API',
      '-C',
      '--timeout',
      '3700',
      '-g',
      this.settings.language === 'en' ? 'en' : 'cn',
    ]
    if (this.settings.nextRegion === 'cn') args.push('--pow-provider', 'sakura')
    const child = (this.child = this.launch(this.next.file, args, {
      env,
      stdio: ['pipe', 'pipe', 'ignore'],
      shell: false,
      windowsHide: true,
    }))
    child.once('error', () => this.close('install'))
    child.once('close', () => this.close('network'))
    child.stdin.on('error', () => this.close('network'))
    const lines = createInterface({ input: child.stdout, crlfDelay: Infinity })
    lines.on('line', (line) => {
      const ip = line.split(' ', 1)[0]
      const resolve = this.pending.get(ip)
      if (!resolve) return
      this.pending.delete(ip)
      resolve(parseNali(line, ip))
    })
    lines.on('error', () => this.close('network'))
    return ''
  }
  query(value) {
    const ip = publicIP(value)
    if (!ip) return Promise.resolve(failure('invalid'))
    if (!this.requests.has(ip)) this.requests.set(ip, this.request(ip))
    return this.requests.get(ip)
  }
  async request(ip) {
    const failed = await (this.ready ??= this.open())
    if (failed || this.closed) return failure(failed || 'network')
    return new Promise((resolve) => {
      const timer = setTimeout(() => this.close('network'), 10000)
      this.pending.set(ip, (value) => {
        clearTimeout(timer)
        resolve(value)
      })
      this.child.stdin.write(ip + '\n')
    })
  }
  close(reason = 'cancelled') {
    if (this.closed) return
    this.closed = true
    for (const resolve of this.pending.values()) resolve(failure(reason))
    this.pending.clear()
    this.requests.clear()
    const child = this.child
    if (child) {
      child.stdin.end()
      if (child.exitCode == null) {
        child.kill()
        const timer = setTimeout(() => {
          if (child.exitCode == null) child.kill('SIGKILL')
        }, 1000)
        timer.unref()
        child.once('close', () => clearTimeout(timer))
      }
    }
  }
}

async function reverseIP(
  value,
  signal,
  createResolver = () => new Resolver({ timeout: 1800, tries: 1 }),
) {
  const address = canonical(value)
  if (!address) return { ptrState: 'missing' }
  const ip = ipaddr.process(address)
  if (ip.range() === 'loopback') return { ptrState: 'local', hostname: 'localhost' }
  if (!publicIP(address)) return { ptrState: 'private' }
  const resolver = createResolver()
  const stop = () => resolver.cancel()
  const timeout = AbortSignal.timeout(2400)
  const bound = signal ? AbortSignal.any([signal, timeout]) : timeout
  try {
    bound.throwIfAborted()
    bound.addEventListener('abort', stop, { once: true })
    const names = await resolver.reverse(ip.toString())
    const ptr = [
      ...new Set(
        names
          .map((n) => String(n).trim().replace(/\.$/, ''))
          .filter((n) => {
            if (!n || n.length > 253 || /[\\/:@?#\s\[\]]/.test(n)) return false
            const name = domainToASCII(n)
            return name && name.split('.').every((part) => /^[a-z0-9_-]{1,63}$/i.test(part))
          }),
      ),
    ].slice(0, 6)
    return ptr.length ? { ptrState: 'ok', ptr, hostname: ptr[0] } : { ptrState: 'missing' }
  } catch (e) {
    const ptrState = signal?.aborted
      ? 'cancelled'
      : timeout.aborted || e.code === 'ETIMEOUT'
        ? 'timeout'
        : ['ENODATA', 'ENOTFOUND', 'ENONAME'].includes(e.code)
          ? 'missing'
          : 'error'
    return { ptrState }
  } finally {
    bound.removeEventListener('abort', stop)
  }
}

function applyOnline(node, value, provider) {
  if (value.error) {
    node.onlineError = value.error
    node.attempted = names[provider]
    return
  }
  // A successful response replaces the offline fields as one unit.
  for (const key of [
    'addressLabel',
    'city',
    'country',
    'region',
    'countryEn',
    'regionEn',
    'cityEn',
    'code',
    'alternative',
    'citySource',
    'geoError',
    'regionError',
    'ipinfoError',
    'asnError',
    'asn',
    'org',
    'block',
    'asnSource',
    'orgSource',
    'lat',
    'lon',
    'coordinateSource',
  ])
    delete node[key]
  node.online = value
  if (value.asn) {
    node.asn = value.asn
    node.asnSource = value.source
  }
  if (value.org || value.isp) node.org = value.org || value.isp
  if (value.block) node.block = value.block
  if (!value.anycast && value.lat != null && value.lon != null) {
    node.lat = value.lat
    node.lon = value.lon
    node.coordinateSource = value.source
  }
}

class LookupService {
  constructor({ geo, next, vault, fetch, reverse = reverseIP, launch }) {
    Object.assign(this, { geo, next, vault, fetch, reverse, launch })
    this.recent = []
    this.batches = new Set()
  }
  batch(settings, mode, signal, notify) {
    const batch = new Batch(this, settings, mode, signal, notify)
    this.batches.add(batch)
    return batch
  }
  cancel(mode) {
    for (const batch of this.batches) if (!mode || mode === batch.mode) batch.stop()
  }
  // The public IP.SB service permits up to 5 requests/sec and 100/minute per IP.
  async takeSlot(signal) {
    while (!signal.aborted) {
      const now = Date.now()
      this.recent = this.recent.filter((t) => now - t < 60000)
      if (this.recent.length >= 100) return false
      const delay = (this.recent.at(-1) || 0) + 215 - now
      if (delay <= 0) {
        this.recent.push(now)
        return true
      }
      await wait(delay, undefined, { signal })
    }
    return false
  }
  async single(input, settings, notify) {
    const result = this.geo.query(input)
    if (result.type !== 'ip') return result
    const batch = this.batch(settings, 'query', undefined, () => notify?.(result))
    result.node = batch.lookup(result.node.ip, result.node)
    if (batch.pending.size) batch.notify()
    await batch.finish()
    return result
  }
  async recheck(run, settings) {
    const updated = this.geo.relocalize(run)
    // Refresh the location independently of DNS. Keep the PTR that was actually
    // observed, but let the current overlay supply any MMDB-based hostname.
    if (settings.ptr !== 'all') {
      const records = new Map()
      function record(n) {
        if (n?.hostname && ['ok', 'local'].includes(n.ptrState)) records.set(n.ip, n)
      }
      record(run.destination)
      for (const round of [...(run.previous || []), run])
        for (const hop of round.hops) for (const n of hop.nodes || []) record(n)
      const seen = new Set()
      function retain(n) {
        const old = records.get(n?.ip)
        if (!old || seen.has(n)) return
        seen.add(n)
        if (n.hostname) n.localHostname = n.hostname
        n.hostname = old.hostname
        n.ptrState = old.ptrState
        if (old.ptr) n.ptr = [...old.ptr]
        n.recordedPtr = true
      }
      retain(updated.destination)
      for (const round of [...(updated.previous || []), updated])
        for (const hop of round.hops) for (const n of hop.nodes) retain(n)
    }
    const batch = this.batch(settings, 'recheck')
    if (updated.destination)
      updated.destination = batch.lookup(updated.destination.ip, updated.destination)
    for (const round of [...(updated.previous || []), updated])
      for (const hop of round.hops) hop.nodes = hop.nodes.map((n) => batch.lookup(n.ip, n))
    updated.geoProvider = settings.provider
    await batch.finish(14000)
    return updated
  }
}

class Batch {
  constructor(service, settings, mode, signal, notify) {
    this.service = service
    this.settings = settings
    this.mode = mode
    this.notify = () => {
      if (this.signal.aborted) return
      // A closed view may disappear between checking the window and sending IPC.
      try {
        notify?.()
      } catch {
        this.stop()
      }
    }
    this.nodes = new Map()
    this.pending = new Set()
    this.controller = new AbortController()
    this.signal = signal ? AbortSignal.any([signal, this.controller.signal]) : this.controller.signal
    this.signal.addEventListener('abort', () => this.nali?.close(), { once: true })
    this.tasks = []
    this.running = 0
  }
  schedule(fn) {
    const task = new Promise((resolve) => {
      this.tasks.push(async () => {
        try {
          if (!this.signal.aborted) await fn()
        } finally {
          this.running--
          resolve()
          this.pump()
        }
      })
    })
    this.pending.add(task)
    task.finally(() => this.pending.delete(task))
    this.pump()
  }
  pump() {
    while (this.tasks.length && this.running < 6) {
      this.running++
      const task = this.tasks.shift()
      void Promise.resolve().then(task)
    }
  }
  lookup(ip, local) {
    const key = canonical(ip)
    if (this.nodes.has(key)) return this.nodes.get(key)
    const node = local || this.service.geo.lookup(key)
    this.nodes.set(key, node)
    const { provider, ptr } = this.settings
    const address = publicIP(key)
    if (provider && provider !== 'offline' && address) {
      node.onlinePending = true
      this.schedule(async () => {
        try {
          const value = await this.online(provider, address)
          if (!this.signal.aborted) {
            applyOnline(node, value, provider)
          }
        } catch {
          if (!this.signal.aborted) applyOnline(node, failure('network'), provider)
        } finally {
          delete node.onlinePending
          if (!this.signal.aborted) this.notify()
        }
      })
    }
    if (ptr === 'all' || (ptr === 'trace' && this.mode === 'trace')) {
      node.ptrState = 'pending'
      this.schedule(async () => {
        try {
          const result = await this.service.reverse(key, this.signal)
          if (!this.signal.aborted) {
            if (result.hostname && node.hostname) node.localHostname = node.hostname
            Object.assign(node, result)
          }
        } catch {
          if (!this.signal.aborted) node.ptrState = 'error'
        } finally {
          if (!this.signal.aborted) this.notify()
        }
      })
    }
    return node
  }
  async online(provider, ip) {
    if (this.failed) return failure(this.failed)
    if (provider === 'nexttrace') {
      this.nali ??= new NaliSession(this.service.next, this.settings, this.service.launch)
      return this.nali.query(ip)
    }
    let token
    if (provider === 'nextv4' || provider === 'ipip') {
      try {
        token = await (this.token ??= this.service.vault.read(provider))
      } catch {
        return failure('locked')
      }
      if (!token) return failure('token')
    } else if (provider === 'ipsb' && !(await this.service.takeSlot(this.signal)))
      return failure('quota')
    if (this.signal.aborted || this.failed) return failure(this.failed || 'cancelled')
    const result = await httpLookup({
      provider,
      ip,
      token,
      fetch: this.service.fetch,
      lang: this.settings.language,
      signal: this.signal,
    })
    if (['auth', 'quota', 'rejected'].includes(result.error)) this.failed = result.error
    return result
  }
  stop() {
    this.controller.abort()
    this.nali?.close()
  }
  async finish(ms = 10500) {
    let timer, onCancel
    const signal = this.signal
    if (this.pending.size && !signal.aborted) {
      await Promise.race([
        Promise.allSettled([...this.pending]),
        new Promise((resolve) => {
          onCancel = resolve
          signal.addEventListener('abort', resolve, { once: true })
          timer = setTimeout(resolve, ms)
        }),
      ])
      clearTimeout(timer)
      signal.removeEventListener('abort', onCancel)
    }
    const reason = signal.aborted ? 'cancelled' : 'timeout'
    this.stop()
    this.service.batches.delete(this)
    for (const node of this.nodes.values()) {
      if (node.onlinePending) {
        delete node.onlinePending
        applyOnline(node, failure(reason), this.settings.provider)
      }
      if (node.ptrState === 'pending') node.ptrState = reason
    }
  }
}
module.exports = {
  LookupService,
  bgpOrigins,
  publicIP,
  httpLookup,
  parseHttp,
  parseNali,
  reverseIP,
  applyOnline,
  NaliSession,
  providers,
  names,
}
