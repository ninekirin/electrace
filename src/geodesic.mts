import { geoDistance, geoInterpolate } from 'd3-geo'
type Pair = [longitude: number, latitude: number]

// Keep each segment on the same copy of the world as the preceding hop.
// Longitudes outside [-180, 180] are valid in a wrapped Leaflet layer.
export function nearestLongitude(longitude: number, anchor: number) {
  return longitude + 360 * Math.round((anchor - longitude) / 360)
}
export function geodesic(start: Pair, end: Pair): Pair[] {
  const finish: Pair = [nearestLongitude(end[0], start[0]), end[1]]
  const distance = geoDistance(start, finish)
  if (distance < 1e-7 || Math.PI - distance < 1e-7) return [start, finish]
  const interpolate = geoInterpolate(start, finish)
  const steps = Math.ceil((distance * 90) / Math.PI)
  const points: Pair[] = [start]
  for (let i = 1; i < steps; i++) {
    const [lon, lat] = interpolate(i / steps)
    const x = nearestLongitude(lon, points.at(-1)![0])
    if (Number.isFinite(x) && Number.isFinite(lat)) points.push([x, lat])
  }
  points.push(finish)
  return points
}
