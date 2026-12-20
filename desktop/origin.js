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

async function locateOrigin(
  target,
  config,
  settings,
  geo,
  signal,
  { source = routeSource, read = reflect, adapters = interfaces, ask } = {},
) {
  if (!settings.locateOrigin || settings.locateOrigin === 'off' || !publicIP(target) || signal.aborted)
    return
  const family = isIP(target)
  let bound = AbortSignal.any([signal, AbortSignal.timeout(1000)])
  try {
    const local = config.iface
      ? adapters()
          .find((a) => a.name === config.iface)
          ?.addresses.find((a) => isIP(a) === family)
      : await source(target, bound)
    if (!local || isIP(local) !== family) return
    let address = publicIP(local)
    if (!address) {
      if (settings.locateOrigin !== 'on' && !(settings.locateOrigin === 'ask' && (await ask?.(signal))))
        return
      bound = AbortSignal.any([signal, AbortSignal.timeout(2600)])
      for (const url of [
        family === 6 ? 'https://api6.ipify.org/' : 'https://api.ipify.org/',
        'https://api-ipv' + family + '.ip.sb/ip',
      ]) {
        bound.throwIfAborted()
        try {
          const value = await read(
            url,
            local,
            family,
            AbortSignal.any([bound, AbortSignal.timeout(1250)]),
          )
          if (isIP(value) === family && publicIP(value)) {
            address = value
            break
          }
        } catch {}
      }
    }
    if (!address || bound.aborted) return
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
    if (origin.city || origin.region || Number.isFinite(origin.lat)) return origin
  } catch {}
}
module.exports = { locateOrigin, routeSource }
