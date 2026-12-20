import { tr, getLanguage } from '../desktop/locale.mjs'
import { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { AppleMap, AppleMapSupport } from './AppleMap'
import { Layers, Maximize2, Minimize2, Minus, Plus, Scan, WifiOff, Check } from 'lucide-react'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import { api, mapPlace, type Hop, type MapProvider } from './model'
import { OfflineTiles, pointsFor, arc, type Point } from './mapData'

type Props = {
  hops: Hop[]
  selected?: string
  onSelect?: (hop: string) => void
  mapProvider: MapProvider
  setMapProvider: (v: MapProvider) => void
  theme: string
  runId: string
  expanded?: boolean
  onExpand?: () => void
  finished?: boolean
}
function frame(map: L.Map, points: Point[]) {
  const size = map.getSize()
  if (!points.length) {
    map.setView([24, 12], Math.max(1, Math.log2(size.x / 256)), { animate: false })
  } else if (points.every((p) => p.coord.equals(points[0].coord))) {
    map.setView(points[0].coord, 4, { animate: false })
  } else {
    const bounds = L.latLngBounds(points.map((p) => p.coord))
    const main = points.filter((p) => p.primary)
    for (let i = 1; i < main.length; i++)
      for (const pt of arc(main[i - 1].coord, main[i].coord)) bounds.extend(pt)
    map.fitBounds(bounds, {
      animate: false,
      paddingTopLeft: [64, 72],
      paddingBottomRight: [74, 44],
      maxZoom: 7,
    })
  }
}

function plot(
  map: L.Map,
  points: Point[],
  selected: string | undefined,
  select: (hop: string) => void,
  online: boolean,
  finished: boolean,
) {
  const layers = L.layerGroup().addTo(map)
  const primary = points.filter((p) => p.primary)
  const accent = online
    ? '#0054bd'
    : getComputedStyle(document.documentElement).getPropertyValue('--route').trim()
  for (let i = 1; i < primary.length; i++) {
    const a = primary[i - 1],
      b = primary[i]
    if (a.coord.equals(b.coord)) continue
    const coords = arc(a.coord, b.coord)
    const dashArray = +b.hop - +a.hop > 1 ? '5 7' : undefined
    L.polyline(coords, {
      interactive: false,
      smoothFactor: 0,
      weight: 6,
      opacity: 0.21,
      color: online ? '#fff' : accent,
      dashArray,
    }).addTo(layers)
    L.polyline(coords, {
      interactive: false,
      smoothFactor: 0,
      weight: 2.5,
      opacity: 1,
      color: accent,
      dashArray,
    }).addTo(layers)
  }
  function markers() {
    const groups: { point: L.Point; items: Point[] }[] = []
    for (const item of points) {
      const xy = map.latLngToContainerPoint(item.coord)
      const group = groups.find((g) => g.point.distanceTo(xy) < 24)
      if (group) group.items.push(item)
      else groups.push({ point: xy, items: [item] })
    }
    const labels: L.Bounds[] = []
    const size = map.getSize()
    const labelsLayer = L.layerGroup().addTo(layers)
    for (const group of [...groups].reverse()) {
      const { items } = group
      const active = items.find((n) => n.hop === selected)
      const final = finished && primary.at(-1)?.hop !== '0' && items.includes(primary.at(-1)!)
      const item = active || items.find((n) => n.hop === '0') || (final ? items.at(-1)! : items[0])
      const xy = map.latLngToContainerPoint(item.coord)
      const steps = [...new Set(items.map((n) => n.hop))]
      const title = items
        .map(
          (n) =>
            (n.hop === '0' ? tr('起点') : '#' + n.hop) +
            '  ' +
            mapPlace(n.node) +
            '  ' +
            n.node.ip +
            (n.node.hostname ? ' · ' + n.node.hostname : '') +
            (n.node.coordinateSource ? ' · ' + tr(n.node.coordinateSource) : ''),
        )
        .join('\n')
      const pin = document.createElement('span')
      pin.className = 'pin' + (active ? ' active' : '') + (final ? ' end' : '') + (online ? ' osm' : '')
      pin.textContent = item.hop === '0' ? '●' : item.hop
      if (steps.length > 1) {
        const badge = document.createElement('b')
        badge.textContent = '+' + (steps.length - 1)
        pin.append(badge)
      }
      const marker = L.marker(item.coord, {
        title,
        keyboard: true,
        alt: title,
        riseOnHover: true,
        zIndexOffset: active || item.hop === '0' ? 500 : 0,
        icon: L.divIcon({
          className: 'pin-anchor',
          html: pin,
          iconSize: [24, 24],
          iconAnchor: [12, 12],
        }),
      }).addTo(labelsLayer)
      marker.getElement()?.setAttribute('aria-label', title)
      marker.on('click', () => {
        if (
          steps.length > 1 &&
          map.getZoom() < map.getMaxZoom() &&
          items.some((p) => !p.coord.equals(item.coord))
        ) {
          map.setView(item.coord, Math.min(map.getZoom() + 2, map.getMaxZoom()), { animate: false })
        }
        const next = steps[(steps.indexOf(selected || '') + 1) % steps.length]
        select(next)
      })
      const start = items.find((n) => n.hop === '0')
      const city =
        start && (!active || active === start)
          ? tr('起点') + ' · ' + mapPlace(start.node)
          : mapPlace(item.node)
      if (!city) continue
      const caption = document.createElement('span')
      caption.textContent = city
      const width = Math.min(118, city.length * 10 + 20)
      for (const direction of ['bottom', 'top'] as const) {
        const top = xy.y + (direction === 'top' ? -44 : 18)
        const box = L.bounds([xy.x - width / 2, top], [xy.x + width / 2, top + 23])
        if (
          top < 10 ||
          top > size.y - 33 ||
          labels.some((l) => l.intersects(box)) ||
          groups.some((g) => g !== group && box.contains(g.point))
        )
          continue
        labels.push(box)
        marker.bindTooltip(caption, {
          permanent: true,
          interactive: false,
          offset: [0, direction === 'top' ? -12 : 12],
          direction,
          className: 'city-tag',
        })
        break
      }
    }
    return labelsLayer
  }
  let pins = markers()
  const refresh = () => {
    layers.removeLayer(pins)
    pins = markers()
  }
  map.on('moveend', refresh)
  return () => {
    map.off('moveend', refresh)
    layers.remove()
  }
}

export function RouteMap(props: Props) {
  const { hops, selected, mapProvider, setMapProvider, theme, runId, onSelect, finished = false } = props
  const hasApple = useContext(AppleMapSupport)
  const apple = mapProvider === 'apple' && hasApple
  const online = mapProvider === 'osm'
  const nodes = hops.flatMap((h) => h.nodes).filter((n) => !n.scope)
  const emptyLabel = nodes.some((n) => n.onlinePending)
    ? tr('正在查询…')
    : !nodes.length
      ? tr('暂无可定位的公网节点')
      : nodes.every((n) => n.online?.anycast)
        ? tr('任播地址没有唯一可标注的位置')
        : tr('暂无可定位节点')
  const el = useRef<HTMLDivElement>(null)
  const mapRef = useRef<L.Map | null>(null)
  const [menu, setMenu] = useState(false)
  const [failed, setFailed] = useState(false)
  const [touched, setTouched] = useState(false)
  const points = useMemo(() => pointsFor(hops), [hops, getLanguage()])
  const latest = useRef({ onSelect, points, touched, setMapProvider })
  latest.current = { onSelect, points, touched, setMapProvider }
  useLayoutEffect(() => {
    const map = (mapRef.current = L.map(el.current!, {
      attributionControl: false,
      zoomControl: false,
      zoomSnap: 0.1,
      zoomDelta: 1,
      minZoom: 1,
      maxZoom: 10,
      zoomAnimation: false,
      fadeAnimation: false,
      markerZoomAnimation: false,
      scrollWheelZoom: true,
      keyboard: true,
      preferCanvas: true,
    }))
    const manual = () => setTouched(true)
    map.on('dragstart boxzoomstart', manual)
    el.current!.addEventListener('wheel', manual, { passive: true })
    el.current!.addEventListener('keydown', manual)
    el.current!.addEventListener('dblclick', manual)
    map.on('click', () => setMenu(false))
    frame(map, latest.current.points)
    const observer = new ResizeObserver(() => {
      map.invalidateSize({ animate: false })
      if (!latest.current.touched) frame(map, latest.current.points)
    })
    observer.observe(el.current!)
    return () => {
      observer.disconnect()
      map.getContainer().removeEventListener('wheel', manual)
      map.getContainer().removeEventListener('keydown', manual)
      map.getContainer().removeEventListener('dblclick', manual)
      map.remove()
      mapRef.current = null
    }
  }, [])
  useEffect(() => {
    const map = mapRef.current!
    const tiles = new OfflineTiles({ updateWhenIdle: true, keepBuffer: 1, zIndex: 1 }).addTo(map)
    return () => {
      tiles.remove()
    }
  }, [theme])
  useEffect(() => {
    if (!online) return
    const map = mapRef.current!
    const layer = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 15,
      keepBuffer: 1,
      updateWhenIdle: true,
      updateWhenZooming: false,
      zIndex: 2,
    })
    let timer: number | undefined
    const fallback = () => {
      setFailed(true)
      latest.current.setMapProvider('offline')
    }
    layer.on('tileerror', fallback)
    layer.on('loading', () => {
      window.clearTimeout(timer)
      timer = window.setTimeout(fallback, 15000)
    })
    layer.on('load', () => window.clearTimeout(timer))
    map.setMaxZoom(15)
    layer.addTo(map)
    return () => {
      window.clearTimeout(timer)
      // Leaflet listens for 'remove' to release listeners bound to the map.
      layer.remove()
      layer.off()
      if (mapRef.current === map) map.setMaxZoom(10)
    }
  }, [online])
  useEffect(() => {
    setTouched(false)
  }, [runId])
  useEffect(() => {
    if (!touched) frame(mapRef.current!, points)
  }, [points, touched])
  useEffect(() => {
    return plot(mapRef.current!, points, selected, (h) => latest.current.onSelect?.(h), online, finished)
  }, [points, selected, online, theme, finished])
  useEffect(() => {
    const point = points.find((p) => p.hop === selected)
    if (point) mapRef.current!.panInside(point.coord, { padding: [54, 48], animate: false })
  }, [selected, points])
  function zoom(n: number) {
    setTouched(true)
    mapRef.current!.zoomIn(n)
  }
  return (
    <section
      className={'map-shell' + (props.expanded ? ' expanded' : '') + (apple ? ' apple' : '')}
      aria-label={tr('路由地图')}
    >
      <div className="map" ref={el} aria-label={tr('可缩放路由地图')} />
      {apple && (
        <AppleMap
          {...{ points, theme, runId, selected, menu, emptyLabel }}
          select={onSelect}
          fallback={() => {
            setFailed(true)
            setMapProvider('offline')
          }}
        />
      )}
      <div className="layer-switch">
        <button className="map-button" onClick={() => setMenu(!menu)} aria-expanded={menu}>
          <Layers size={15} />
          {apple ? tr('Apple 地图') : online ? 'OpenStreetMap' : tr('离线地图')}
        </button>
        {menu && (
          <div className="layers pop">
            <button
              onClick={() => {
                setMapProvider('offline')
                setMenu(false)
                setFailed(false)
              }}
            >
              {tr('离线地图')} {mapProvider === 'offline' && <Check size={15} />}
            </button>
            <button
              onClick={() => {
                setMapProvider('osm')
                setMenu(false)
                setFailed(false)
              }}
            >
              OpenStreetMap {online && <Check size={15} />}
            </button>
            {hasApple && (
              <button
                onClick={() => {
                  setMapProvider('apple')
                  setMenu(false)
                  setFailed(false)
                }}
              >
                {tr('Apple 地图')} {apple && <Check size={15} />}
              </button>
            )}
          </div>
        )}
      </div>
      {props.onExpand && (
        <button
          className="map-button expand"
          title={props.expanded ? tr('收起地图 (Esc)') : tr('展开地图')}
          onClick={props.onExpand}
        >
          {props.expanded ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
        </button>
      )}
      {failed && (
        <button className="map-failed" onClick={() => setFailed(false)}>
          <WifiOff size={14} />
          {tr('在线底图加载失败，已切回离线地图 ×')}
        </button>
      )}
      {!apple && (
        <>
          <div className="map-tools">
            <button title={tr('放大')} onClick={() => zoom(1)}>
              <Plus size={16} />
            </button>
            <button title={tr('缩小')} onClick={() => zoom(-1)}>
              <Minus size={16} />
            </button>
            <button
              title={tr('适配路线')}
              onClick={() => {
                setTouched(false)
                frame(mapRef.current!, points)
              }}
            >
              <Scan size={16} />
            </button>
          </div>
          {!apple && hops.length > 0 && !points.length && <div className="no-map">{emptyLabel}</div>}
          <div className="map-credit">
            {online ? (
              <>
                <button onClick={() => api.link('issue')}>{tr('报告问题')}</button>
                <button onClick={() => api.link('osm')}>© OpenStreetMap contributors</button>
              </>
            ) : (
              <button onClick={() => api.link('natural')}>Natural Earth</button>
            )}
          </div>
        </>
      )}
    </section>
  )
}
