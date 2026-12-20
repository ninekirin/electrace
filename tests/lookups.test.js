const test = require('node:test')
const assert = require('node:assert/strict')
const { PassThrough } = require('node:stream')
const { EventEmitter } = require('node:events')
const { setImmediate: tick } = require('node:timers/promises')
const {
  publicIP,
  httpLookup,
  bgpOrigins,
  parseNali,
  parseHttp,
  reverseIP,
  applyOnline,
  LookupService,
  NaliSession,
} = require('../desktop/lookups')
const { Geo } = require('../desktop/geo')
const { report } = require('../desktop/export')
const key = 'example-private-token-0007'
const address = '1.2.4.8'
const location = {
  country_name: '中国',
  city_name: '北京',
  region_name: '北京',
  district_name: '海淀区',
  country_code: 'CN',
  owner_domain: 'example.test',
  isp_domain: 'Example ISP',
  latitude: '39.9',
  longitude: '116.4',
}
const city = { ret: 'ok', data: { ip: address, location } }
const v4 = {
  ip: address,
  country: '中国',
  country_en: 'China',
  city: '北京',
  city_en: 'Beijing',
  asnumber: '24406',
  owner: 'Example',
  isp: 'ISP',
  lat: 39.9,
  lng: 116.4,
  prefix: '1.2.4.0/24',
}
const config = (provider = 'offline', ptr = 'off') => ({ provider, ptr, language: 'zh-CN' })
test('private, translated, documentation, loopback and non-IP inputs cannot leave the machine', async () => {
  const restricted = [
    '',
    'hello',
    '1.2.4.8/24',
    '1.1.1.1?x',
    '192.168.100.1',
    '10.0.0.1',
    '127.0.0.1',
    '::1',
    '::ffff:127.0.0.1',
    '::ffff:10.2.3.4',
    '100.64.10.1',
    '169.254.2.2',
    '203.0.113.8',
    '192.0.2.22',
    '198.18.0.2',
    '198.51.100.12',
    '224.0.0.1',
    'fc00::1',
    'fe80::1%en0',
    '2001:db8::1',
    'ff02::1',
  ]
  let sent = 0
  const deny = () => {
    sent++
    throw Error('Unexpected request')
  }
  for (const ip of restricted) {
    assert.equal(publicIP(ip), '')
    assert.equal((await httpLookup({ provider: 'ipip', ip, fetch: deny })).error, 'invalid')
    assert.equal((await bgpOrigins(ip, deny)).error, 'invalid')
    assert.ok(['local', 'private', 'missing'].includes((await reverseIP(ip, undefined, deny)).ptrState))
  }
  assert.equal(sent, 0)
  assert.equal(publicIP('::ffff:1.2.4.8'), address)
  assert.equal(publicIP('2606:4700:4700:0:0:0:0:1111'), '2606:4700:4700::1111')
})
test('IPIP.NET City and NextTrace v4 only receive their designated HTTPS headers', async () => {
  for (const [provider, response, endpoint, header] of [
    ['ipip', city, 'https://ipapi.ipip.net/query/1.2.4.8', 'Token'],
    ['nextv4', v4, 'https://api.nxtrace.org/v4/ipGeo?ip=1.2.4.8', 'X-NextTrace-Token'],
  ]) {
    let request
    const result = await httpLookup({
      provider,
      ip: address,
      token: key,
      lang: 'en',
      fetch: async (url, init) => {
        request = { url, init }
        return Response.json(response)
      },
    })
    assert.equal(request.url, endpoint)
    assert.deepEqual(request.init.headers, { Accept: 'application/json', [header]: key })
    assert.equal(request.init.credentials, 'omit')
    assert.equal(request.init.redirect, 'error')
    assert.equal(request.init.cache, 'no-store')
    assert.equal(result.label, provider === 'ipip' ? '中国 · 北京 · 海淀区' : 'China · Beijing')
    assert.equal(result.lat, 39.9)
    assert.equal(result.lon, 116.4)
    assert.equal(JSON.stringify(result).includes(key), false)
  }
})
test('HTTP adapters reject errors, oversized bodies, mismatched addresses and token reflections', async () => {
  const query = (fetch) => httpLookup({ provider: 'ipip', ip: address, token: key, fetch })
  for (const [status, error] of [
    [401, 'auth'],
    [403, 'auth'],
    [429, 'quota'],
    [500, 'network'],
  ]) {
    assert.deepEqual(await query(() => new Response(key, { status })), { error })
  }
  for (const [data, error] of [
    [{ ret: 'fail', msg: key }, 'rejected'],
    [{ ret: 'ok', data: {} }, 'empty'],
    [{ ...city, data: { ...city.data, ip: '8.8.8.8' } }, 'invalid'],
    [{ ...city, data: { location: { owner_domain: key } } }, 'invalid'],
  ]) {
    assert.deepEqual(await query(() => Response.json(data)), { error })
  }
  assert.deepEqual(await query(() => new Response('x'.repeat(262145))), { error: 'invalid' })
  assert.deepEqual(
    await query(() => {
      throw Error(key)
    }),
    { error: 'network' },
  )
  assert.deepEqual(await query(() => new Response('<html>Unavailable</html>')), { error: 'invalid' })
  const orphan = parseHttp('nextv4', { ...v4, prefix: '8.8.8.0/24', lat: 200, lng: 20 }, address)
  assert.equal(orphan.block, undefined)
  assert.equal(orphan.lat, undefined)
  assert.equal(orphan.asn, 24406)
  assert.equal(parseHttp('nextv4', { error: { message: key } }, address).error, 'rejected')
  assert.equal(
    parseHttp(
      'ipsb',
      {
        ip: address,
        asn: 24406,
        asn_organization: 'Org',
        city: 'Beijing',
        region: 'Beijing',
        country: 'China',
      },
      address,
    ).label,
    'China · Beijing',
  )
})
test('RIPEstat validates returned prefixes and preserves all distinct BGP origins', async () => {
  let sent
  const origins = await bgpOrigins(address, (url, opts) => {
    sent = { url, opts }
    return Response.json({
      status: 'ok',
      data: { prefix: '1.2.4.0/24', asns: ['24151', '24406', '24409', 24151] },
    })
  })
  assert.equal(
    sent.url,
    'https://stat.ripe.net/data/network-info/data.json?resource=1.2.4.8&sourceapp=electrace',
  )
  assert.deepEqual(sent.opts.headers, { Accept: 'application/json' })
  assert.equal(sent.opts.redirect, 'error')
  assert.equal(origins.prefix, '1.2.4.0/24')
  assert.deepEqual(origins.asns, [24151, 24406, 24409])
  for (const prefix of ['8.8.8.0/24', 'test', 'fe80::1/128']) {
    const result = await bgpOrigins(address, () =>
      Response.json({ status: 'ok', data: { prefix, asns: [24406] } }),
    )
    assert.equal(result.error, 'invalid')
  }
  assert.deepEqual(
    await bgpOrigins(address, () => Response.json({ status: 'ok', data: { prefix: null, asns: [] } })),
    { error: 'empty' },
  )
})
test('NextTrace nali annotations carry no invented city or network coordinates', () => {
  const line = '1.2.4.8 [AS24406, Anycast, 中国互联网络信息中心]'
  const result = parseNali(line, address)
  assert.deepEqual(result, {
    source: 'NextTrace API v3',
    asn: 24406,
    label: 'Anycast · 中国互联网络信息中心',
    anycast: true,
  })
  assert.equal(parseNali('8.8.8.8 [AS15169, United States]', address).error, 'empty')
  assert.equal(parseNali(address + ' [网络故障]', address).error, 'empty')
  assert.equal(parseNali(address, address).error, 'empty')
  const node = {
    ip: address,
    asn: 24151,
    asnSource: 'DB-IP',
    org: 'Existing',
    block: '1.2.4.0/24',
    lat: 39,
    lon: 116,
    coordinateSource: 'DB-IP',
  }
  applyOnline(node, result, 'nexttrace')
  assert.equal(node.asn, 24406)
  assert.equal(node.offlineAsn, undefined)
  for (const key of ['lat', 'lon', 'coordinateSource', 'org', 'block']) assert.ok(!(key in node))
  const another = { ip: address, asn: 24151 }
  applyOnline(another, parseHttp('ipip', city, address), 'ipip')
  assert.equal(another.asn, undefined)
  assert.equal(another.coordinateSource, 'IPIP.NET')
})
test('one verified NextTrace process receives only numeric public literals, once per address', async () => {
  let processArgs,
    child,
    calls = 0,
    kills = 0
  const lines = []
  const launch = (filename, args, options) => {
    calls++
    processArgs = { filename, args, options }
    child = new EventEmitter()
    child.stdin = new PassThrough()
    child.stdout = new PassThrough()
    child.kill = () => {
      kills++
      child.exitCode = 0
      child.emit('close')
    }
    child.stdin.on('data', (line) => {
      const ip = String(line).trim()
      lines.push(ip)
      if (ip !== address) child.stdout.write(ip + ' [AS13335, Cloudflare]\n')
    })
    return child
  }
  const next = { file: '/fake/verified/nexttrace', status: async () => ({ ready: true }) }
  const nali = new NaliSession(next, { proxy: true, nextRegion: 'cn', language: 'en' }, launch)
  assert.equal((await nali.query('192.168.0.1')).error, 'invalid')
  const pair = await Promise.all([nali.query('1.1.1.1'), nali.query('::ffff:1.1.1.1')])
  assert.equal(pair[0].asn, 13335)
  assert.deepEqual(pair[1], pair[0])
  assert.equal(calls, 1)
  assert.equal(processArgs.filename, next.file)
  assert.equal(processArgs.options.shell, false)
  assert.ok(processArgs.args.includes('--nali'))
  assert.ok(processArgs.args.includes('sakura'))
  assert.equal(processArgs.options.env.NEXTTRACE_PROXY, 'http://127.0.0.1:7890')
  const pending = nali.query(address)
  await tick()
  nali.close()
  assert.deepEqual(lines, ['1.1.1.1', address])
  assert.equal((await pending).error, 'cancelled')
  assert.equal(kills, 1)
  assert.deepEqual(await new NaliSession(null, {}, launch).query(address), { error: 'install' })
})
test('PTR handling deduplicates records and distinguishes timeout, absence and cancellation', async () => {
  const names = ['one.example.', 'one.example', 'two.example', 'bad symbol', 'invalid/path', '#evil']
  const ptr = await reverseIP(address, undefined, () => ({ reverse: async () => names }))
  assert.deepEqual(ptr, { ptrState: 'ok', ptr: ['one.example', 'two.example'], hostname: 'one.example' })
  assert.equal((await reverseIP('::1')).hostname, 'localhost')
  for (const [code, expected] of [
    ['ENODATA', 'missing'],
    ['ENOTFOUND', 'missing'],
    ['ETIMEOUT', 'timeout'],
    ['ESERVFAIL', 'error'],
  ]) {
    const resolver = () => ({
      reverse: async () => {
        throw Object.assign(Error(code), { code })
      },
    })
    assert.equal((await reverseIP(address, undefined, resolver)).ptrState, expected)
  }
  const stop = new AbortController()
  let fail
  const resolver = {
    reverse: () =>
      new Promise((_, reject) => {
        fail = reject
      }),
    cancel: () => fail(Error('cancel')),
  }
  const pending = reverseIP(address, stop.signal, () => resolver)
  stop.abort()
  assert.deepEqual(await pending, { ptrState: 'cancelled' })
})

test('trace enrichment uses one credential and request per address across all rounds and the destination', async () => {
  let reads = 0,
    queries = 0,
    ptr = 0,
    updates = 0
  const geo = new Geo()
  const lookups = new LookupService({
    geo,
    vault: {
      async read() {
        reads++
        return key
      },
    },
    fetch: async () => {
      queries++
      return Response.json(v4)
    },
    reverse: async () => {
      ptr++
      return { ptrState: 'ok', hostname: 'node.example', ptr: ['node.example'] }
    },
  })
  const settings = config('nextv4', 'trace')
  const batch = lookups.batch(settings, 'trace', undefined, () => updates++)
  const destination = batch.lookup(address, { ip: address, hostname: 'local.example', asn: 24151 })
  for (let i = 0; i < 10; i++) assert.equal(batch.lookup(address), destination)
  await batch.finish()
  assert.deepEqual([reads, queries, ptr, updates], [1, 1, 1, 2])
  assert.equal(destination.hostname, 'node.example')
  assert.equal(destination.localHostname, 'local.example')
  assert.equal(destination.asn, 24406)
  assert.equal(destination.block, '1.2.4.0/24')
  assert.equal(lookups.batches.size, 0)
  const record = {
    host: address,
    started: 100,
    address,
    geoProvider: settings.provider,
    hops: [{ hop: '1', nodes: [destination], ips: [address], times: ['2.5'] }],
    previous: [],
  }
  const json = JSON.stringify(record)
  assert.equal(json.includes(key), false)
  for (const format of ['json', 'csv', 'txt']) {
    const output = report(record, format)
    assert.equal(output.includes(key), false)
    assert.ok(output.includes('node.example'))
    assert.ok(output.includes('NextTrace API v4'))
    const hidden = report(record, format, 1)
    for (const secret of ['node.example', 'local.example', address, '24406'])
      assert.ok(!hidden.includes(secret))
  }
  const checked = await lookups.recheck(
    { ...record, previous: [{ ...record, hops: record.hops }] },
    settings,
  )
  assert.equal(checked.destination, checked.hops[0].nodes[0])
  assert.equal(checked.previous[0].hops[0].nodes[0], checked.destination)
  assert.deepEqual([reads, queries, ptr], [2, 2, 1])
  assert.equal(JSON.stringify(record), json)
})
test('offline default, private hops and AS number searches skip online geolocation', async () => {
  const geo = new Geo()
  let contacts = 0
  const contact = async () => {
    contacts++
    throw Error('Unexpected remote call')
  }
  const lookups = new LookupService({ geo, vault: { read: contact }, fetch: contact, reverse: contact })
  const offline = await lookups.single(address, config('offline', 'trace'))
  assert.equal(offline.node.online, undefined)
  await lookups.single('AS24406', config('ipip', 'all'))
  for (const special of ['10.10.10.10', '::1', '198.18.0.1', '192.0.2.1'])
    await lookups.single(special, config('ipip'))
  assert.equal(contacts, 0)
})
test('failures leave offline data intact and return a sanitized reason', async () => {
  const geo = { query: () => ({ type: 'ip', node: { ip: address, asn: 24151, city: 'City' } }) }
  let requested = 0
  for (const [read, reason] of [
    [async () => undefined, 'token'],
    [
      async () => {
        throw Error(key)
      },
      'locked',
    ],
    [async () => key, 'auth'],
  ]) {
    const service = new LookupService({
      geo,
      vault: { read },
      fetch: async () => {
        requested++
        return new Response(key, { status: 401 })
      },
    })
    const result = await service.single(address, config('ipip'))
    assert.equal(result.node.asn, 24151)
    assert.equal(result.node.city, 'City')
    assert.equal(result.node.onlineError, reason)
    assert.ok(!JSON.stringify(result).includes(key))
  }
  assert.equal(requested, 1)
})
test('a single query cancellation and trace timeouts close unfinished work without late updates', async () => {
  const geo = new Geo()
  let aborted = 0,
    notify = 0
  const service = new LookupService({
    geo,
    fetch: (_, opts) =>
      new Promise((_, reject) =>
        opts.signal.addEventListener('abort', () => {
          aborted++
          reject(Error('aborted'))
        }),
      ),
    reverse: async (_, s) =>
      new Promise((resolve) => s.addEventListener('abort', () => resolve({ ptrState: 'cancelled' }))),
  })
  const opts = config('ipsb', 'all')
  const query = service.single(address, opts)
  await tick()
  service.cancel('query')
  const canceled = await query
  assert.equal(canceled.node.ptrState, 'cancelled')
  assert.equal(canceled.node.onlineError, 'cancelled')
  assert.equal(aborted, 1)
  service.recent = []
  const batch = service.batch(opts, 'trace', undefined, () => notify++)
  const node = batch.lookup(address)
  await batch.finish(12)
  await tick()
  assert.equal(node.ptrState, 'timeout')
  assert.equal(node.onlineError, 'timeout')
  assert.equal(node.onlinePending, undefined)
  assert.equal(notify, 0)
  assert.equal(aborted, 2)
  assert.equal(service.batches.size, 0)
})
test('IP.SB stops after the minute quota without scheduling more fetches', async () => {
  const service = new LookupService({ geo: new Geo(), fetch: () => assert.fail('Quota exceeded') })
  service.recent = Array(100).fill(Date.now())
  assert.equal((await service.single(address, config('ipsb'))).node.onlineError, 'quota')
})
test('IPinfo Lite and historical Country + ASN data supplement local City without displacing a custom ASN', () => {
  const geo = new Geo()
  geo.city = {
    metadata: { ipVersion: 6 },
    get: () => ({
      country: { iso_code: 'CN', names: { en: 'China', 'zh-CN': '中国' } },
      city: { names: { en: 'Beijing', 'zh-CN': '北京' } },
    }),
  }
  geo.asn = {
    metadata: { ipVersion: 6 },
    getWithPrefixLength: () => [
      { autonomous_system_number: 24151, autonomous_system_organization: 'DB-IP' },
      24,
    ],
  }
  for (const row of [
    { country: 'China', country_code: 'CN' },
    { country_name: 'China', country: 'CN' },
  ]) {
    geo.ipinfo = {
      metadata: { ipVersion: 6 },
      get: () => ({ ...row, asn: 'AS24406', as_name: 'Sample' }),
    }
    const result = geo.lookup(address)
    assert.equal(result.asnSource, 'IPinfo Lite')
    assert.equal(result.dbAsn, undefined)
    geo.asnDisplay = 'asn'
    assert.equal(geo.lookup(address).asn, 24151)
    geo.asnDisplay = 'auto'
    assert.equal(result.asn, 24406)
    assert.equal(result.org, 'Sample')
    assert.equal(result.block, undefined)
    assert.equal(result.cityEn, 'Beijing')
    assert.equal(result.city, '北京')
    assert.equal(result.ipinfo, undefined)
    geo.custom.asn = true
    assert.equal(geo.lookup(address).asn, 24151)
    geo.custom.asn = false
  }
})

test('single lookup streams local data first and keeps PTR progress when the online result arrives later', async () => {
  const geo = { query: () => ({ type: 'ip', node: { ip: address, asn: 24151, city: 'Local' } }) }
  const request = Promise.withResolvers()
  const service = new LookupService({
    geo,
    fetch: () => request.promise,
    reverse: async () => ({ ptrState: 'ok', ptr: ['ptr.example'], hostname: 'ptr.example' }),
  })
  const progress = []
  const task = service.single(address, config('ipsb', 'all'), (value) =>
    progress.push(structuredClone(value.node)),
  )
  assert.deepEqual(progress, [
    { ip: address, asn: 24151, city: 'Local', onlinePending: true, ptrState: 'pending' },
  ])
  await tick()
  assert.equal(progress[1].hostname, 'ptr.example')
  assert.equal(progress[1].onlinePending, true)
  request.resolve(Response.json({ ip: address, asn: 24406, city: 'Online' }))
  const result = await task
  assert.equal(progress.length, 3)
  assert.equal(progress[2].asn, 24406)
  assert.equal(progress[2].offlineAsn, undefined)
  assert.equal(progress[2].city, undefined)
  assert.equal(progress[2].onlinePending, undefined)
  assert.deepEqual(progress[2], result.node)
  assert.equal(service.batches.size, 0)
})

test('a canceled enrichment returns the local result and a late fetch cannot publish stale data', async () => {
  const request = Promise.withResolvers()
  const service = new LookupService({ geo: new Geo(), fetch: () => request.promise })
  let updates = 0
  const task = service.single(address, config('ipsb'), () => updates++)
  await tick()
  service.cancel('query')
  const result = await task
  assert.equal(result.node.ip, address)
  assert.equal(result.node.onlineError, 'cancelled')
  assert.equal(result.node.onlinePending, undefined)
  request.resolve(Response.json({ ip: address, asn: 24406 }))
  await tick()
  assert.equal(updates, 1)
  assert.equal(result.node.online, undefined)
  assert.equal(service.batches.size, 0)
})

test('local recheck keeps recorded PTR and replaces only the MMDB hostname, unless explicitly refreshing DNS', async () => {
  const geo = new Geo()
  geo.lookup = (ip) => ({ ip, hostname: 'new.mmdb.example' })
  const old = {
    ip: address,
    ptrState: 'ok',
    hostname: 'observed.example',
    ptr: ['observed.example', 'other.example'],
    localHostname: 'old.mmdb.example',
  }
  const hop = { hop: '1', ips: [address], nodes: [old], times: ['4.7'] }
  const run = { address, hops: [hop], previous: [{ hops: [hop] }] }
  let calls = 0
  const service = new LookupService({
    geo,
    reverse: async () => {
      calls++
      return { ptrState: 'ok', hostname: 'today.example', ptr: ['today.example'] }
    },
  })
  const stored = JSON.stringify(run)
  for (const mode of ['trace', 'off']) {
    const updated = await service.recheck(run, config('offline', mode))
    const n = updated.destination
    assert.equal(n, updated.previous[0].hops[0].nodes[0])
    assert.equal(n.recordedPtr, true)
    assert.equal(n.hostname, 'observed.example')
    assert.deepEqual(n.ptr, old.ptr)
    assert.notEqual(n.ptr, old.ptr)
    assert.equal(n.localHostname, 'new.mmdb.example')
    assert.equal(calls, 0)
  }
  const refreshed = await service.recheck(run, config('offline', 'all'))
  assert.equal(calls, 1)
  assert.equal(refreshed.destination.hostname, 'today.example')
  assert.equal(refreshed.destination.localHostname, 'new.mmdb.example')
  assert.equal(refreshed.destination.recordedPtr, undefined)
  assert.equal(JSON.stringify(run), stored)
})
