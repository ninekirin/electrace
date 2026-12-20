import { tr } from '../desktop/locale.mjs'
import { createContext, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Scan, Map as InteractiveMap, Image as MapImage } from 'lucide-react'
import { api, mapPlace, type AppleState, type ApplePreview } from './model'
import type { Point } from './mapData'

export const AppleMapSupport = createContext(false)
type Props = {
  points: Point[]
  theme: string
  runId: string
  selected?: string
  menu: boolean
  emptyLabel: string
  select?: (hop: string) => void
  fallback: () => void
}
function Preview({
  image,
  selected,
  select,
}: {
  image: ApplePreview
  selected?: string
  select?: Props['select']
}) {
  const { width, height, pins } = image
  const groups: ApplePreview['pins'][] = []
  for (const p of pins) {
    const group = groups.find((g) => Math.hypot(g[0].x - p.x, g[0].y - p.y) < 28)
    if (group) group.push(p)
    else groups.push([p])
  }
  return (
    <div className="apple-preview">
      <img src={'data:image/jpeg;base64,' + image.jpeg} alt={tr('Apple 地图预览')} draggable={false} />
      <svg viewBox={'0 0 ' + width + ' ' + height} preserveAspectRatio="none" aria-hidden>
        {image.paths.map((path, i) => (
          <polyline
            key={i}
            points={path.points.map(([x, y]) => x + ',' + y).join(' ')}
            fill="none"
            stroke="#1674ef"
            strokeLinejoin="round"
            strokeDasharray={path.gap ? '6 5' : undefined}
            strokeWidth={3}
            vectorEffect="non-scaling-stroke"
          />
        ))}
      </svg>
      {groups.map((group, i) => {
        const hops = [...new Set(group.map((p) => String(p.hop)))]
        const p = group.find((item) => String(item.hop) === selected) || group[0]
        const next = hops[(hops.indexOf(selected || '') + 1) % hops.length]
        const title = group
          .map((item) =>
            item.hop === 0 ? item.title : tr('第 {hop} 跳', { hop: item.hop }) + ' · ' + item.title,
          )
          .join('\n')
        return (
          <button
            key={i}
            data-points={group.length}
            title={title}
            aria-label={title}
            onClick={() => select?.(next)}
            disabled={!select}
            aria-pressed={selected === String(p.hop)}
            style={{ left: (p.x / width) * 100 + '%', top: (p.y / height) * 100 + '%' }}
          >
            {p.hop === 0 ? '●' : p.hop}
            {hops.length > 1 && <b>+{hops.length - 1}</b>}
          </button>
        )
      })}
      <button className="apple-credit" onClick={() => api.link('appleLegal')}>
        Apple Maps · {tr('法律信息')}
      </button>
    </div>
  )
}
export function AppleMap(props: Props) {
  const { points, theme, runId, selected, menu, emptyLabel } = props
  const container = useRef<HTMLDivElement>(null)
  const [fit, setFit] = useState(0)
  const [hybrid, setHybrid] = useState(false)
  const [state, setState] = useState<AppleState>()
  const [backup, setBackup] = useState(false)
  const [image, setImage] = useState<ApplePreview>()
  const auto = useRef(false)
  const wasCovered = useRef(false)
  function show(s: AppleState) {
    if (s.preview) setImage(s.preview)
    if (wasCovered.current && s.onscreen && auto.current) {
      setBackup(false)
      auto.current = false
    }
    wasCovered.current = !s.onscreen
    setState(s)
  }
  const current = useRef(props)
  current.current = props
  useLayoutEffect(() => {
    const unsubscribe = api.onAppleState((s) => {
      show(s)
      if (s.selected) current.current.select?.(String(s.selected))
    })
    return () => {
      unsubscribe()
      void api.appleMap(null).catch(() => {})
    }
  }, [])
  useLayoutEffect(() => {
    let active = true,
      raf = 0
    const el = container.current!
    const scroller = el.closest('.lookup-page')
    function update() {
      const rect = el.getBoundingClientRect()
      const clip = scroller?.getBoundingClientRect()
      const x = Math.max(0, rect.left, clip?.left ?? 0)
      const y = Math.max(0, rect.top, clip?.top ?? 0)
      const width = Math.min(rect.right, window.innerWidth, clip?.right ?? Infinity) - x
      const height = Math.min(rect.bottom, window.innerHeight, clip?.bottom ?? Infinity) - y
      const hidden =
        menu || !!document.querySelector('dialog[open]') || width < 100 || height < 85 || document.hidden
      const message = hidden
        ? { hide: true }
        : {
            x,
            y,
            width: backup ? rect.width : width,
            height: backup ? rect.height : height,
            fit,
            hybrid,
            preview: backup,
            route: runId,
            dark: theme === 'dark',
            selected: Number(selected || 0),
            points: points.map((p) => ({
              hop: Number(p.hop),
              origin: p.hop === '0',
              lat: p.node.lat,
              lon: p.node.lon,
              primary: p.primary,
              title: (p.hop === '0' ? tr('起点') + ' · ' : '') + mapPlace(p.node),
            })),
          }
      api.appleMap(message).then(
        (value) => {
          if (active && value) show(value)
        },
        () => {
          if (active) current.current.fallback()
        },
      )
    }
    const schedule = () => {
      cancelAnimationFrame(raf)
      raf = requestAnimationFrame(update)
    }
    const observer = new ResizeObserver(schedule)
    observer.observe(el)
    if (scroller) observer.observe(scroller)
    const dialogs = new MutationObserver((changes) => {
      if (
        changes.some(
          (change) =>
            change.target instanceof HTMLDialogElement ||
            [...change.addedNodes, ...change.removedNodes].some((n) => n instanceof HTMLDialogElement),
        )
      )
        schedule()
    })
    dialogs.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['open'],
    })
    document.addEventListener('scroll', schedule, true)
    document.addEventListener('visibilitychange', schedule)
    window.addEventListener('resize', schedule)
    update()
    return () => {
      active = false
      cancelAnimationFrame(raf)
      observer.disconnect()
      dialogs.disconnect()
      document.removeEventListener('scroll', schedule, true)
      document.removeEventListener('visibilitychange', schedule)
      window.removeEventListener('resize', schedule)
    }
  }, [points, theme, runId, selected, menu, fit, hybrid, backup])
  useEffect(() => {
    if (!state?.visible || menu) return
    if (backup) {
      if (state.previewStatus === 1) return
      const timer = window.setTimeout(
        () => current.current.fallback(),
        state.previewStatus < 0 ? 1200 : 12000,
      )
      return () => clearTimeout(timer)
    }
    if (state.rendered === 1 || (state.frames > 0 && state.loaded > 0 && state.rendered !== -1)) return
    const timer = window.setTimeout(
      () => {
        auto.current = true
        setBackup(true)
      },
      state.rendered < 0 ? 300 : state.onscreen ? 9000 : 3200,
    )
    return () => clearTimeout(timer)
  }, [
    state?.visible,
    state?.rendered,
    state?.loaded,
    state?.frames,
    state?.onscreen,
    state?.previewStatus,
    backup,
    menu,
  ])
  useLayoutEffect(() => setImage(undefined), [runId, hybrid, theme, backup])
  const toggleTitle = backup ? tr('切换到交互地图') : tr('切换到地图预览')
  return (
    <>
      <div className="apple-toolbar">
        <span className="apple-state">
          {!points.length
            ? emptyLabel
            : backup
              ? state?.previewStatus === -1
                ? tr('地图加载失败')
                : image
                  ? tr('预览')
                  : tr('正在加载…')
              : 'MapKit'}
        </span>
        <button
          className="map-button"
          title={toggleTitle}
          aria-label={toggleTitle}
          onClick={() => {
            auto.current = false
            setBackup(!backup)
          }}
        >
          {backup ? <InteractiveMap size={15} /> : <MapImage size={15} />}
        </button>
        <button className="map-button" aria-pressed={hybrid} onClick={() => setHybrid(!hybrid)}>
          {hybrid ? tr('标准地图') : tr('卫星地图')}
        </button>
        <button className="map-button" title={tr('适配路线')} onClick={() => setFit((v) => v + 1)}>
          <Scan size={15} />
        </button>
      </div>
      <div
        ref={container}
        className="apple-canvas"
        data-visible={!!state?.visible}
        data-markers={state?.points}
        data-segments={state?.lines}
        data-rendered={state?.rendered}
        data-frames={state?.frames}
        data-onscreen={state?.onscreen}
        data-loaded={state?.loaded}
        data-started={state?.started}
        aria-label={tr('Apple 地图')}
      >
        {backup && image && <Preview image={image} selected={selected} select={props.select} />}
      </div>
    </>
  )
}
