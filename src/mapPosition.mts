import places from '../data/places.json' with { type: 'json' }
import type { NodeInfo } from './model'
const index: Record<string, number[]> = places
type Located = NodeInfo & { lat: number; lon: number }

const keyOf = (name: string) => name.trim().toLowerCase().replace(/市$/, '').replace(/臺/g, '台')
const countries = new Map<string, string>()
const codes = new Set(Object.keys(index).map((k) => k.slice(0, 2)))
for (const lang of ['zh-CN', 'zh-TW', 'en']) {
  const names = new Intl.DisplayNames([lang], { type: 'region', fallback: 'none' })
  for (const code of codes) {
    const name = names.of(code)
    if (name) countries.set(keyOf(name), code)
  }
}
for (const [name, code] of Object.entries({
  中国香港: 'HK',
  香港: 'HK',
  澳门: 'MO',
  中国台湾: 'TW',
  中国大陆: 'CN',
  usa: 'US',
  uk: 'GB',
  'united states of america': 'US',
}))
  countries.set(name, code)

// Nali omits duplicate and missing fields. Match whole place names within
// the reported country, never interpreting the ISP as a free-form address.
function naliCity(label: string) {
  if (!label) return
  const [country, ...parts] = label.split(/\s+·\s+/)
  const code = countries.get(keyOf(country))
  if (!code) return
  if (['SG', 'HK', 'MO'].includes(code)) return { code, city: country.replace(/^中国/, '') }
  const region = parts[0] || ''
  if (code === 'CN' && /^(香港|澳门|澳門)/.test(region))
    return { code: region.startsWith('香港') ? 'HK' : 'MO', city: region.slice(0, 2) }
  if (code === 'DE' && parts.slice(0, 2).includes('法兰克福')) return { code, city: '美因河畔法兰克福' }
  const area = code === 'CN' && /^(台湾|臺灣)/.test(region) ? 'TW' : code
  // A municipality can appear only once, in place of the province.
  for (const city of [parts[1], region]) {
    if (city && index[area + '/' + keyOf(city)]) return { code: area, city }
  }
}

// Resolve a city on the map using the chosen provider's place name alone.
// Coordinates derived here never appear as an IP database field or in exports.
export function mapPosition(n: NodeInfo): Located | undefined {
  if (n.scope || n.online?.anycast || n.onlinePending) return
  if (Number.isFinite(n.lat) && Number.isFinite(n.lon)) return n as Located
  const matched = n.online?.source === 'NextTrace API v3' ? naliCity(n.online.label) : undefined
  if (!matched && !n.online && n.citySource !== 'ip2region') return
  let code = matched?.code || n.code || (n.country && countries.get(keyOf(n.country)))
  if (!code) return
  const region = n.region || ''
  if (code === 'CN') {
    if (/^(台湾|臺灣)/.test(region)) code = 'TW'
    if (/^澳门|^澳門/.test(region)) code = 'MO'
    if (/^香港/.test(region)) code = 'HK'
  }
  const city =
    matched?.city ||
    n.city ||
    (/^(香港|澳门|澳門)(特别行政区|特別行政區)?$/.test(region) ? region.slice(0, 2) : '')
  if (!city) return
  const key = code + '/' + keyOf(city)
  const pair = index[key]
  if (!pair) return
  return { ...n, city, lat: pair[0], lon: pair[1], coordinateSource: '地图城市中心' }
}
