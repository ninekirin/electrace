import { geoMercator, geoPath } from 'd3-geo'
import { feature, mesh } from 'topojson-client'
import type { Topology, GeometryCollection } from 'topojson-specification'
import countries from 'world-atlas/countries-50m.json'
import L from 'leaflet'
import { nearestLongitude, geodesic } from './geodesic.mts'
import { type Hop, type NodeInfo } from './model'
import { mapPosition } from './mapPosition.mts'

const world = countries as unknown as Topology<{
  countries: GeometryCollection
  land: GeometryCollection
}>
const projection = geoMercator()
  .translate([128, 128])
  .scale(256 / (2 * Math.PI))
  .precision(0.01)
const path = geoPath(projection).digits(6)
const land = new Path2D(path(feature(world, world.objects.land)) || '')
const borders = new Path2D(path(mesh(world, world.objects.countries, (a, b) => a !== b)) || '')

export class OfflineTiles extends L.GridLayer {
  createTile({ x, y, z }: L.Coords) {
    const tile = document.createElement('canvas')
    const ratio = window.devicePixelRatio || 1
    tile.width = tile.height = 256 * ratio
    const ctx = tile.getContext('2d')!
    const css = getComputedStyle(document.documentElement)
    const color = (key: string) => css.getPropertyValue('--' + key).trim()
    const scale = 2 ** z
    ctx.scale(ratio, ratio)
    ctx.fillStyle = color('ocean')
    ctx.fillRect(0, 0, 256, 256)
    ctx.strokeStyle = color('grid')
    ctx.lineWidth = 0.65
    ctx.beginPath()
    for (let i = 0.5; i < 256; i += 32) {
      ctx.moveTo(i, 0)
      ctx.lineTo(i, 256)
      ctx.moveTo(0, i)
      ctx.lineTo(256, i)
    }
    ctx.stroke()
    ctx.translate(-x * 256, -y * 256)
    ctx.scale(scale, scale)
    ctx.fillStyle = color('land')
    ctx.fill(land)
    ctx.lineWidth = 0.75 / scale
    ctx.strokeStyle = color('coast')
    ctx.stroke(land)
    ctx.strokeStyle = color('border-map')
    ctx.lineWidth = 0.65 / scale
    ctx.stroke(borders)
    return tile
  }
}

export type Point = { hop: string; coord: L.LatLng; node: NodeInfo; primary: boolean }
// Keep consecutive points on the nearest copy of the world across the date line.
export function pointsFor(hops: Hop[]) {
  let previous: number | undefined
  const result: Point[] = []
  for (const hop of hops) {
    hop.nodes
      .map(mapPosition)
      .filter((n) => !!n)
      .forEach((node, i) => {
        const lon = previous === undefined ? node.lon : nearestLongitude(node.lon, previous)
        if (i === 0) previous = lon
        result.push({ hop: hop.hop, coord: L.latLng(node.lat, lon), node, primary: i === 0 })
      })
  }
  return result
}
export function arc(from: L.LatLng, to: L.LatLng) {
  return geodesic([from.lng, from.lat], [to.lng, to.lat]).map(([lon, lat]) => L.latLng(lat, lon))
}
