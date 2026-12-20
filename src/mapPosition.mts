import places from '../data/places.json' with { type: 'json' }
import type { NodeInfo } from './model'
const index: Record<string, number[]> = places
type Located = NodeInfo & { lat: number; lon: number }

// Resolve a city on the map using the chosen provider's place name alone.
// Coordinates derived here never appear as an IP database field or in exports.
export function mapPosition(n: NodeInfo): Located | undefined {
  if (n.scope || n.online?.anycast || n.onlinePending) return
  if (Number.isFinite(n.lat) && Number.isFinite(n.lon)) return n as Located
  if (n.citySource !== 'ip2region' || !n.code) return
  let code = n.code
  const region = n.region || ''
  if (code === 'CN') {
    if (/^(台湾|臺灣)/.test(region)) code = 'TW'
    if (/^澳门|^澳門/.test(region)) code = 'MO'
    if (/^香港/.test(region)) code = 'HK'
  }
  const city =
    n.city || (/^(香港|澳门|澳門)(特别行政区|特別行政區)?$/.test(region) ? region.slice(0, 2) : '')
  if (!city) return
  const key = code + '/' + city.trim().toLowerCase().replace(/市$/, '').replace(/臺/g, '台')
  const pair = index[key]
  if (!pair) return
  return { ...n, lat: pair[0], lon: pair[1], coordinateSource: '地图城市中心' }
}
