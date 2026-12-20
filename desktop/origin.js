const https = require('node:https')
const dgram = require('node:dgram')
const { isIP } = require('node:net')
const { interfaces } = require('./diagnostics')
const { publicIP } = require('./lookups')
const { visibleNode } = require('./visible.mjs')

// UDP connect only selects a local address. No datagram is sent.
function routeSource(target, signal) {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted()
    const socket = dgram.createSocket(isIP(target) === 6 ? 'udp6' : 'udp4')
    function stop() {
      finish(Error('cancelled'))
    }
    function finish(error, address) {
      signal.removeEventListener('abort', stop)
      try {
        socket.close()
      } catch {}
      if (error) reject(error)
      else resolve(address)
    }
    signal.addEventListener('abort', stop, { once: true })
    socket.once('error', finish)
    socket.connect(443, target, () => {
      if (!signal.aborted) finish(null, socket.address().address)
    })
  })
}

function reflect(url, localAddress, family, signal) {
  return new Promise((resolve, reject) => {
    const request = https.get(
      url,
      {
        agent: false,
        localAddress,
        family,
        signal,
        headers: { 'User-Agent': 'Electrace Desktop', Accept: 'text/plain' },
      },
      (response) => {
        if (response.statusCode !== 200) {
          response.destroy()
          reject(Error('status'))
          return
        }
        let body = ''
        response.on('error', reject)
        response.setEncoding('utf8')
        response.on('data', (part) => {
          body += part
          if (body.length > 80) response.destroy(Error('size'))
        })
        response.on('end', () => resolve(body.trim()))
      },
    )
    request.on('error', reject)
  })
}

// Give the primary endpoint a head start, but keep it alive when the
// fallback starts. Short-lived DNS or TLS delays should not lose the pin.
async function publicAddress(local, family, signal, read, delay) {
  const done = new AbortController()
  const bound = AbortSignal.any([signal, done.signal, AbortSignal.timeout(4600)])
  const first = family === 6 ? 'https://api6.ipify.org/' : 'https://api.ipify.org/'
  const second = 'https://api-ipv' + family + '.ip.sb/ip'
  const query = async (url) => {
    bound.throwIfAborted()
    const value = await read(url, local, family, bound)
    if (isIP(value) !== family || !publicIP(value)) throw Error('invalid address')
    return value
  }
  let timer
  try {
    const primary = query(first)
    const fallback = new Promise((resolve) => {
      const start = () => resolve(query(second))
      timer = setTimeout(start, delay)
      primary.catch(() => {
        if (timer) {
          clearTimeout(timer)
          timer = null
          start()
        }
      })
    })
    const aborted = new Promise((_, reject) => {
      if (bound.aborted) reject(bound.reason)
      else bound.addEventListener('abort', () => reject(bound.reason), { once: true })
    })
    return await Promise.race([Promise.any([primary, fallback]), aborted])
  } finally {
    clearTimeout(timer)
    timer = null
    done.abort()
  }
}

function createOriginLocator(deps = {}) {
  const recent = {}
  return (...args) => locateOrigin(...args, { ...deps, recent })
}

async function locateOrigin(
  target,
  config,
  settings,
  geo,
  signal,
  {
    source = routeSource,
    read = reflect,
    adapters = interfaces,
    recent,
    now = Date.now,
    delay = 900,
  } = {},
) {
  if (!publicIP(target) || signal.aborted) return
  const family = isIP(target)
  const bound = AbortSignal.any([signal, AbortSignal.timeout(1000)])
  try {
    const network = adapters()
    const local = config.iface
      ? network.find((a) => a.name === config.iface)?.addresses.find((a) => isIP(a) === family)
      : await source(target, bound)
    if (!local || isIP(local) !== family) return
    const key = JSON.stringify([
      target,
      config.iface,
      local,
      network,
      settings.geoDisplay,
      settings.language,
    ])
    if (recent && recent.key !== key) {
      recent.key = key
      delete recent.origin
    }
    const previous = () =>
      !signal.aborted && recent?.origin && now() - recent.at >= 0 && now() - recent.at < 90000
        ? { ...recent.origin }
        : undefined
    const address =
      publicIP(local) || (await publicAddress(local, family, signal, read, delay).catch(() => undefined))
    if (!address || signal.aborted) return previous()
    const n = visibleNode(geo.lookup(address), settings.geoDisplay, settings.language)
    // Only keep geographic fields. Never persist the detected IP or its network metadata.
    const origin = { ip: '' }
    for (const k of [
      'country',
      'code',
      'region',
      'city',
      'lat',
      'lon',
      'citySource',
      'coordinateSource',
    ]) {
      if (n[k] !== undefined) origin[k] = n[k]
    }
    if (origin.city || Number.isFinite(origin.lat) || /^(香港|澳门|澳門)/.test(origin.region || '')) {
      if (recent) Object.assign(recent, { origin: { ...origin }, at: now() })
      return origin
    }
    return previous()
  } catch {}
}
module.exports = { createOriginLocator, locateOrigin, routeSource }
