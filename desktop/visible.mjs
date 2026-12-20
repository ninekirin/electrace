import { getLanguage, tr } from './locale.mjs'

const text = (...parts) => [...new Set(parts.filter(Boolean))].join(' · ')

// A PTR response belongs to the probe, independently of the location provider.
export function visibleHostname(node) {
  if ((node.online || node.onlinePending) && !['ok', 'local'].includes(node.ptrState)) return
  return node.hostname
}

// Pick one location for the table, details, map, history and exports. Project
// fields explicitly so unrelated annotations in older histories stay private.
export function visibleNode(n, display = 'auto', lang = getLanguage()) {
  const out = { ip: n.ip }
  function copy(...keys) {
    for (const key of keys) if (n[key] !== undefined) out[key] = n[key]
  }
  copy('scope', 'ptr', 'ptrState', 'recordedPtr')
  const hostname = visibleHostname(n)
  if (hostname) out.hostname = hostname
  if (!n.onlinePending && !n.online) copy('localHostname')
  if (n.scope) return out
  if (n.onlinePending) {
    out.onlinePending = true
    return out
  }
  if (n.online) {
    const remote = {}
    for (const key of [
      'source',
      'label',
      'country',
      'region',
      'city',
      'code',
      'org',
      'isp',
      'block',
      'asn',
      'anycast',
      'lat',
      'lon',
    ]) {
      if (n.online[key] !== undefined) remote[key] = n.online[key]
    }
    if (!remote.asn && remote.source && n.asnSource === remote.source && n.asn) remote.asn = n.asn
    out.online = remote
    out.citySource = remote.source
    for (const key of ['country', 'city', 'region', 'code', 'isp', 'block', 'asn'])
      if (remote[key]) out[key] = remote[key]
    if (remote.asn) out.asnSource = remote.source
    if (remote.org || remote.isp) out.org = remote.org || remote.isp
    if (!remote.anycast && Number.isFinite(remote.lat) && Number.isFinite(remote.lon)) {
      out.lat = remote.lat
      out.lon = remote.lon
      out.coordinateSource = remote.source
    }
    return out
  }
  // Offline ASN is controlled by its own preference. It has one winner.
  copy('asn', 'org', 'asnSource', 'block', 'asnError', 'onlineError', 'attempted', 'overlayError')
  if (!n.asn) copy('ipinfoError')
  const alt = n.alternative
  const preferRegion =
    alt &&
    alt.country &&
    (display === 'ip2region' ||
      (!n.country && !n.city && !n.region) ||
      (display === 'auto' &&
        lang !== 'en' &&
        n.citySource !== '自定义 City' &&
        (alt.city || alt.region) &&
        ['CN', 'TW', 'MO', 'HK'].includes(alt.code)))
  if (n.addressLabel) {
    out.addressLabel = n.addressLabel
    out.citySource = '自定义模板'
  } else if (preferRegion) {
    out.citySource = 'ip2region'
    for (const key of ['country', 'region', 'city', 'code', 'isp']) if (alt[key]) out[key] = alt[key]
  } else {
    copy('citySource', 'code', 'geoError', 'isp')
    for (const key of ['country', 'region', 'city']) {
      const value = (lang === 'en' && n[key + 'En']) || n[key]
      if (value) out[key] = value
    }
    if (!out.citySource) copy('regionError')
  }
  const sameSource = !n.coordinateSource || !out.citySource || n.coordinateSource === out.citySource
  if (n.coordinateSource === '自定义模板' || (!preferRegion && !n.addressLabel && sameSource))
    copy('lat', 'lon', 'coordinateSource')
  return out
}
export function nodePlace(n, full = false) {
  if (n.scope) return tr(n.scope)
  if (n.onlinePending) return tr('正在查询…')
  return (
    n.online?.label ||
    n.addressLabel ||
    text(n.country, full ? n.region : '', n.city || n.region, n.isp) ||
    (n.geoError ? tr('定位失败') : tr('暂无定位'))
  )
}
