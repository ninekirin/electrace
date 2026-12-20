import { tr, describe } from '../desktop/locale.mjs'
import {
  type MapProvider,
  api,
  average,
  ms,
  place,
  timeLabel,
  entryLocation,
  visibleHops,
  type Entry,
  type Hop,
  type Run,
  type Settings,
} from './model'
import { visibleNode } from '../desktop/visible.mjs'
import { useMemo, useEffect, useRef, useState } from 'react'
import {
  Activity,
  ArrowRight,
  ArrowUpRight,
  ChevronRight,
  Download,
  EyeOff,
  GitCompareArrows,
  History,
  Network,
  Play,
  Route,
  Star,
  Table2,
  Terminal,
  X,
  PanelTopClose,
  PanelTopOpen,
} from 'lucide-react'
import { mapPosition } from './mapPosition.mts'
import { Badge, Copy, Location, NodeDetails } from './Common'
import { RouteMap } from './RouteMap'
import { Stability, PathChanges } from './Stability'
import { compareRounds, difference } from './routeStats.mts'
import { providerError, providerName } from './providers'
type Props = {
  settings: Settings
  rechecking: boolean
  run?: Run
  allRounds?: Run
  setView: (n: number) => void
  history: Entry[]
  mapProvider: MapProvider
  setMapProvider: (v: MapProvider) => void
  theme: string
  selected?: string
  select: (n?: string) => void
  busy: boolean
  notify: (message: string) => void
  lookup: (value: string) => void
  demo: () => void
  openHistory: (entry: Entry) => void
  historyPage: () => void
  exportRun: () => void
  star: (id: string) => void
  expanded: boolean
  expand: () => void
  archive: boolean
  clear: () => void
  relocalize: () => void
}

function Chart({
  hops,
  select,
  selected,
}: {
  hops: Hop[]
  select: (s: string) => void
  selected?: string
}) {
  const avgs = hops.map((h) => average(h.times))
  const max = Math.max(1, ...avgs.map((n) => n ?? 0))
  const [hover, setHover] = useState<number>()
  const h = hover === undefined ? null : hops[hover]
  return (
    <div className="chart">
      <div className="chart-head">
        <span>{tr('逐跳平均延迟')}</span>
        <span className="mono">{h ? '#' + h.hop + '  ' + ms(h.times) + ' ms' : 'ms'}</span>
      </div>
      <div className="columns" onMouseLeave={() => setHover(undefined)}>
        {hops.map((hop, i) => {
          const value = avgs[i]
          return (
            <button
              key={hop.hop}
              className={(value === null ? 'lost ' : '') + (selected === hop.hop ? 'chosen' : '')}
              aria-label={
                tr('第 {hop} 跳', { hop: hop.hop }) +
                ' ' +
                (value === null ? tr('无响应') : ms(hop.times) + tr(' 毫秒'))
              }
              title={
                tr('第 {hop} 跳', { hop: hop.hop }) +
                ' · ' +
                (value === null ? tr('无响应') : ms(hop.times) + ' ms')
              }
              onClick={() => select(hop.hop)}
              onMouseEnter={() => setHover(i)}
            >
              <span style={{ height: (value === null ? 4 : Math.max(7, (value / max) * 95)) + '%' }} />
            </button>
          )
        })}
      </div>
      <div className="axis mono">
        <span>01</span>
        <span>{hops.length > 1 ? hops.at(-1)?.hop.padStart(2, '0') : ''}</span>
      </div>
    </div>
  )
}

function Summary(p: Props) {
  const { run, select, selected, notify } = p
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    if (!p.busy) return
    setNow(Date.now())
    const t = setInterval(() => setNow(Date.now()), 500)
    return () => clearInterval(t)
  }, [p.busy])
  if (!run)
    return (
      <aside className="intro">
        <svg viewBox="0 0 160 56" width="154" height="54" aria-hidden="true">
          <path
            d="M12 43 H48 Q59 43 65 33 L71 23 Q77 13 89 13 H143"
            stroke="currentColor"
            fill="none"
            strokeWidth="2"
            strokeDasharray="4 4"
          />
          <circle cx="12" cy="43" r="6" stroke="currentColor" fill="var(--panel)" strokeWidth="2" />
          <circle cx="68" cy="28" r="4" fill="currentColor" />
          <circle cx="143" cy="13" r="12" fill="currentColor" opacity=".14" />
          <circle cx="143" cy="13" r="6" fill="currentColor" />
        </svg>
        <h2>{tr('查看数据经过的每一跳')}</h2>
        <p>{tr('输入域名或 IP 地址，查看沿途节点、地理位置、自治系统和往返延迟。')}</p>
        <button className="link" onClick={p.demo}>
          <Play size={14} />
          {tr('查看示例路线')}
          <ArrowRight size={14} />
        </button>
      </aside>
    )
  const hop = run.hops.find((h) => h.hop === selected)
  if (hop)
    return (
      <aside className="detail">
        <div className="detail-title">
          <span>{tr('第 {hop} 跳', { hop: hop.hop })}</span>
          <span className="mono">{ms(hop.times)} ms</span>
          <button className="icon tiny" title={tr('返回追踪概览')} onClick={() => select()}>
            <X size={16} />
          </button>
        </div>
        {hop.nodes.length ? (
          hop.nodes.map((node) => (
            <div key={node.ip} className="single-node">
              <div className="node-title">
                <button className="mono link" onClick={() => p.lookup(node.ip)}>
                  {node.ip}
                  <ArrowUpRight size={14} />
                </button>
                <Copy value={node.ip} notify={notify} />
              </div>
              <NodeDetails
                node={node}
                lookup={p.lookup}
                allowPtr={run.state !== 'demo'}
                notify={notify}
              />
            </div>
          ))
        ) : (
          <p>{tr('本跳未收到探测响应。部分设备会限制回复，后续节点仍可能正常到达。')}</p>
        )}
        {hop.annotations && (
          <p>
            {tr('系统标记')} {hop.annotations.join(' ')}
          </p>
        )}
      </aside>
    )
  const end = run.hops.at(-1)
  const elapsed = Math.max(0, ((run.ended ?? now) - run.started) / 1000)
  const locatedCount = run.hops.filter((h) => h.nodes.some(mapPosition)).length
  const isEnd =
    run.state === 'reached' ||
    run.state === 'demo' ||
    !!(
      run.config.duration &&
      end?.ips.includes(run.address || '') &&
      !end.annotations?.some((a) => a.length > 1)
    )
  return (
    <aside className="summary">
      <div className="summary-head">
        <Badge state={run.state} />
        {run.config.duration ? (
          <span className="muted">MTR · {tr('第 {n} 轮', { n: run.round })}</span>
        ) : (
          run.config.rounds > 1 && (
            <span className="muted">{tr('第 {n} 轮', { n: run.round + '/' + run.config.rounds })}</span>
          )
        )}
        <span className="muted">
          {run.state === 'demo'
            ? tr('模拟数据 · 未发起请求')
            : p.busy && run.deadline
              ? tr('剩余 ') + Math.max(0, Math.ceil((run.deadline - now) / 1000)) + tr(' 秒')
              : p.archive
                ? timeLabel(run.started)
                : elapsed.toFixed(1) + tr(' 秒')}
        </span>
      </div>
      <h2 title={run.host} className="mono">
        {run.host}
      </h2>
      <div className="summary-sub">
        {run.address && run.address !== run.host && <span className="mono">{run.address}</span>}
        {run.destination?.hostname && run.destination.hostname !== run.host && (
          <span className="mono" title={run.destination.hostname}>
            {run.destination.hostname}
          </span>
        )}
        {run.destination && <span title={place(run.destination, true)}>{place(run.destination)}</span>}
        {run.destination?.asn && (
          <button className="link" onClick={() => p.lookup('AS' + run.destination!.asn)}>
            AS{run.destination.asn}
          </button>
        )}
      </div>
      {run.error && <p className="error">{describe(run.error)}</p>}
      {run.hops.length > 0 ? (
        <>
          <div className="metrics">
            <div>
              <small>{tr('总跳数')}</small>
              <strong>{run.hops.length}</strong>
            </div>
            <div>
              <small>{tr('已定位')}</small>
              <strong>{locatedCount}</strong>
            </div>
            <div>
              <small>{isEnd ? tr('目标均值') : tr('末跳均值')}</small>
              <strong>
                {ms(end!.times)} <small>ms</small>
              </strong>
            </div>
          </div>
          <Chart hops={run.hops} select={select} selected={selected} />
        </>
      ) : (
        p.busy && <p className="waiting">{tr('等待首跳响应…')}</p>
      )}
    </aside>
  )
}

function DetailsTable(
  p: Props & { all?: Run; compact: boolean; toggle: () => void; choose: (index: number) => void },
) {
  const { run, history, selected, select, busy } = p
  const [tab, setTab] = useState<'hops' | 'raw' | 'stats'>(run?.config.duration ? 'stats' : 'hops')
  const raw = tab === 'raw',
    list = tab === 'hops'
  const multi = !!run && (run.config.rounds > 1 || !!run.config.duration)
  const outgoing = p.settings.provider !== 'offline' || p.settings.ptr === 'all'
  const failure = run?.destination?.onlineError
    ? run.destination
    : run?.hops.flatMap((h) => h.nodes).find((n) => n.onlineError)
  const [skip, setSkip] = useState(false)
  const [compareId, setCompareId] = useState('')
  const [historical, setHistorical] = useState<Run>()
  const body = useRef<HTMLDivElement>(null)
  const previous = run?.address
    ? history.filter(
        (item) => item.address === run.address && item.started < run.started && item.count > 0,
      )
    : []
  const previousRound =
    multi && run.round && run.round > 1 ? p.all?.previous?.[run.round - 2] : undefined
  useEffect(() => {
    if (!compareId || multi) return
    let active = true
    api.load(compareId).then(
      (value) => {
        if (!active) return
        if (value) setHistorical(value)
        else {
          setCompareId('')
          p.notify(tr('找不到这条记录'))
        }
      },
      () => {
        if (active) {
          setCompareId('')
          p.notify(tr('找不到这条记录'))
        }
      },
    )
    return () => {
      active = false
    }
  }, [compareId, multi])
  const prior = !compareId
    ? undefined
    : multi
      ? previousRound
      : historical?.id === compareId
        ? historical
        : undefined
  const comparison = prior && run && compareRounds(prior.hops, run.hops)
  function protocol(c: Run['config']) {
    return c.engine === 'nexttrace' ? 'NextTrace' : c.protocol === 'icmp' ? 'ICMP' : 'UDP'
  }
  const changeLabel = {
    unsampled: tr('未采样'),
    silent: '—',
    resumed: tr('恢复应答'),
    timeout: tr('转为超时'),
    disjoint: tr('地址变化'),
    overlap: tr('部分变化'),
    same: '—',
  }
  const saved = history.find((h) => h.id === run?.id)
  const rows = run?.hops.filter((row) => !skip || row.ips.length) || []
  const max = Math.max(1, ...rows.map((row) => average(row.times) ?? 0))
  useEffect(() => {
    if (selected) {
      const row = body.current?.querySelector('[data-hop="' + selected + '"]')
      if (row) row.scrollIntoView({ block: 'nearest' })
    }
  }, [selected, tab, skip])
  useEffect(() => {
    const box = body.current
    if (box && busy && !selected && tab !== 'stats') box.scrollTop = box.scrollHeight
  }, [busy, run?.hops.length, selected, tab])
  const demo = run?.state === 'demo'
  return (
    <section className="table-card">
      <header className="table-head">
        <div className="tabs">
          <button aria-pressed={list} onClick={() => setTab('hops')}>
            <Table2 size={15} />
            {tr('节点列表')} {run && <small>{rows.length}</small>}
          </button>
          {multi && (
            <button
              aria-pressed={tab === 'stats'}
              onClick={() => {
                p.choose(0)
                setTab('stats')
              }}
            >
              <Activity size={15} />
              {tr('稳定性')}
            </button>
          )}
          <button aria-pressed={raw} onClick={() => setTab('raw')}>
            <Terminal size={15} />
            {tr('原始输出')}
          </button>
        </div>
        <div className="tools">
          {p.archive && (
            <span className="archive">
              <History size={14} />
              {tr('历史回放')}
            </span>
          )}
          {multi && tab !== 'stats' && (
            <select
              className="cycle"
              aria-label={tr('查看轮次')}
              disabled={busy}
              value={run.round}
              onChange={(e) => p.choose(Number(e.target.value))}
            >
              {Array.from({ length: p.all?.round || 1 }, (_, i) => (
                <option value={i + 1} key={i}>
                  {tr('第 {n} 轮', { n: i + 1 })}
                </option>
              ))}
            </select>
          )}
          {!busy && list && (multi ? !!previousRound : !!previous.length) && (
            <button
              className="compare-toggle"
              title={
                multi
                  ? tr('对比前一轮')
                  : tr('与 {time} 的相同目标对比', { time: timeLabel(previous[0].started) })
              }
              aria-label={multi ? tr('对比前一轮') : tr('对比上次')}
              aria-pressed={!!prior}
              onClick={() => setCompareId(prior ? '' : multi ? 'round' : previous[0].id)}
            >
              <GitCompareArrows size={15} />
              <span>{multi ? tr('对比前一轮') : tr('对比上次')}</span>
            </button>
          )}
          {list && (
            <button aria-pressed={skip} onClick={() => setSkip(!skip)}>
              <EyeOff size={15} />
              {skip ? tr('显示全部') : tr('隐藏无响应')}
            </button>
          )}
          {saved && (
            <button
              title={saved.starred ? tr('取消收藏') : tr('收藏')}
              onClick={() => p.star(saved.id)}
              className={saved.starred ? 'starred' : ''}
            >
              <Star size={16} fill={saved.starred ? 'currentColor' : 'none'} />
            </button>
          )}
          {!demo && (
            <button disabled={busy || !run?.hops.length} onClick={p.exportRun}>
              <Download size={15} />
              {tr('导出')}
            </button>
          )}
          {run && (
            <button title={p.compact ? tr('显示地图') : tr('收起地图')} onClick={p.toggle}>
              {p.compact ? <PanelTopOpen size={16} /> : <PanelTopClose size={16} />}
            </button>
          )}
          {!busy && run && (
            <button title={demo ? tr('退出示例') : tr('关闭当前结果')} onClick={p.clear}>
              <X size={16} />
            </button>
          )}
        </div>
      </header>
      {prior && comparison && run && list && (
        <div
          className="compare-note"
          title={tr('按跳数对齐。仅当应答地址集合相同且延迟可精确计算时才显示均值差。')}
        >
          {multi ? (
            <strong>
              {tr('第 {n} 轮', { n: run.round! - 1 })} → {tr('第 {n} 轮', { n: run.round })}
            </strong>
          ) : (
            <>
              <select
                aria-label={tr('选择对比记录')}
                value={compareId}
                disabled={previous.length === 1}
                onChange={(e) => setCompareId(e.target.value)}
              >
                {previous.map((item) => (
                  <option key={item.id} value={item.id}>
                    {timeLabel(item.started)} · {item.host}
                  </option>
                ))}
              </select>
              {historical && (
                <span>
                  {protocol(historical.config)} → {protocol(run.config)}
                </span>
              )}
            </>
          )}
          <strong>
            {tr('应答跳数')} {comparison.was} → {comparison.now}
          </strong>
          {!!comparison.resumed && (
            <span className="ready">
              {tr('恢复应答')} {comparison.resumed}
            </span>
          )}
          {!!comparison.timeout && (
            <span className="warn">
              {tr('转为超时')} {comparison.timeout}
            </span>
          )}
          {!!(comparison.disjoint + comparison.overlap) && (
            <span>
              {tr('地址变化')} {comparison.disjoint + comparison.overlap}
            </span>
          )}
          <button className="link" onClick={() => setCompareId('')}>
            {tr('结束对比')}
          </button>
        </div>
      )}
      {tab === 'stats' && p.all && (
        <PathChanges
          run={p.all}
          choose={(n) => {
            p.choose(n)
            setTab('hops')
          }}
        />
      )}
      <div ref={body} className="table-scroll">
        {tab === 'stats' && p.all ? (
          <Stability run={p.all} />
        ) : raw ? (
          <pre>{run?.lines.join('\n') || tr('等待系统输出…')}</pre>
        ) : (
          <>
            <table className="hops">
              <thead>
                <tr>
                  <th>{tr('跳数')}</th>
                  <th>{tr('节点地址')}</th>
                  <th>{tr('地理位置')}</th>
                  <th>{tr('ASN / 组织')}</th>
                  <th>{run?.config.probes === 1 ? tr('单次探测 (ms)') : tr('三次探测 (ms)')}</th>
                  <th>{tr('平均延迟 (ms)')}</th>
                  {prior && <th>{tr('变化 (ms)')}</th>}
                </tr>
              </thead>
              <tbody>
                {rows.map((h) => {
                  const mean = average(h.times)
                  const old = comparison?.earlier.get(h.hop)
                  const { status, delta } = difference(old, h)
                  return (
                    <tr
                      key={h.hop}
                      data-hop={h.hop}
                      aria-selected={selected === h.hop}
                      className={h.ips.length ? '' : 'timeout'}
                      onClick={() => {
                        if (p.compact) p.toggle()
                        select(!p.compact && selected === h.hop ? undefined : h.hop)
                      }}
                    >
                      <td>
                        <button
                          className="hop-index mono"
                          aria-label={tr('查看第 {hop} 跳', { hop: h.hop })}
                        >
                          {h.hop.padStart(2, '0')}
                        </button>
                      </td>
                      <td>
                        {h.nodes.length
                          ? h.nodes.map((n) => (
                              <div className="row-ip" key={n.ip}>
                                <div className="hop-names">
                                  <span title={n.ip} className="mono">
                                    {n.ip}
                                  </span>
                                  {n.hostname && (
                                    <small title={n.hostname} className="mono">
                                      {n.hostname}
                                    </small>
                                  )}
                                </div>
                                <Copy value={n.ip} notify={p.notify} />
                              </div>
                            ))
                          : tr('无响应')}
                        {h.annotations?.join(' ')}
                      </td>
                      <td>
                        {h.nodes.length ? h.nodes.map((n) => <Location key={n.ip} node={n} />) : '—'}
                      </td>
                      <td>
                        {h.nodes.length
                          ? h.nodes.map((n) => (
                              <div className="row-asn" key={n.ip}>
                                {n.asn ? (
                                  <>
                                    <button
                                      className="link mono"
                                      onClick={(e) => {
                                        e.stopPropagation()
                                        p.lookup('AS' + n.asn)
                                      }}
                                    >
                                      AS{n.asn}
                                    </button>
                                    <span title={n.org}>{n.org}</span>
                                  </>
                                ) : (
                                  '—'
                                )}
                              </div>
                            ))
                          : '—'}
                      </td>
                      <td>
                        <div className="probes mono">
                          {h.times.map((time, i) => (
                            <span key={i} className={time === '*' ? 'miss' : ''}>
                              {time}
                            </span>
                          ))}
                        </div>
                      </td>
                      <td>
                        <div className="latency mono">
                          <div>
                            <i
                              style={{
                                width: mean !== null ? Math.max(3, (mean / max) * 100) + '%' : '0',
                              }}
                            />
                          </div>
                          {ms(h.times)}
                        </div>
                      </td>
                      {prior && (
                        <td
                          className={'mono change-cell ' + status}
                          title={
                            old
                              ? tr('上次 ') + old.ips.join(', ') + ' · ' + ms(old.times) + ' ms'
                              : tr('上次无此跳')
                          }
                        >
                          {delta === null
                            ? changeLabel[status]
                            : (delta > 0 ? '+' : '') + delta.toFixed(1)}
                        </td>
                      )}
                    </tr>
                  )
                })}
              </tbody>
            </table>
            {!rows.length && (
              <div className="empty small">
                {busy ? (
                  <>
                    <Activity size={21} />
                    {tr('正在等待节点响应…')}
                  </>
                ) : run ? (
                  <>
                    <Route size={21} />
                    {skip && run.hops.length ? tr('无响应节点已隐藏') : tr('暂无节点记录')}
                  </>
                ) : (
                  <>
                    <Network size={24} />
                    {tr('开始追踪后，节点会逐跳显示在这里')}
                  </>
                )}
              </div>
            )}
          </>
        )}
      </div>
      {run && (
        <div className="table-note">
          <span>
            {prior && list ? (
              tr('按跳数对齐。仅当应答地址集合相同且延迟可精确计算时才显示均值差。')
            ) : run.enriching ? (
              tr('正在补全 IP 信息与主机名…')
            ) : failure ? (
              <span className="warn">
                {failure.attempted} · {providerError(failure.onlineError!)}
                {tr('。部分节点已使用离线数据。')}
              </span>
            ) : tab === 'stats' ? (
              tr('汇总各轮相同跳数的实际探测。节点可能变化，超时率不等于业务丢包率。')
            ) : (
              (demo ? tr('演示使用虚构节点与延迟，不写入历史。') : tr('* 表示探测超时。')) +
              tr(' 位置由 IP 估算，连线为示意，虚线跨过未定位的跳。')
            )}
          </span>
          {!busy && !demo && !!run.hops.length && (
            <button
              className="link"
              title={
                run.checkedAt
                  ? tr('还原追踪时的定位快照')
                  : outgoing
                    ? providerName(p.settings.provider) +
                      (p.settings.ptr === 'all' ? ' + PTR' : '') +
                      tr(' · 将联网查询公网地址，保留原始记录')
                    : tr('仅在本机更新位置与 ASN，保留原始追踪结果')
              }
              onClick={p.relocalize}
              disabled={p.rechecking}
            >
              {p.rechecking
                ? tr('重查中…')
                : run.checkedAt
                  ? tr('已重查 · 还原快照')
                  : outgoing
                    ? tr('联网重查')
                    : tr('按当前库重查')}
            </button>
          )}
        </div>
      )}
    </section>
  )
}

function Recent(p: Props) {
  return (
    <section className="table-card">
      <header className="table-head">
        <h3>
          <History size={17} />
          {tr('最近追踪')}
        </h3>
        <button className="link" onClick={p.historyPage}>
          {tr('全部记录')}
          <ChevronRight size={15} />
        </button>
      </header>
      <div className="table-scroll">
        {p.history.slice(0, 8).map((entry) => (
          <button key={entry.id} className="recent-item" onClick={() => p.openHistory(entry)}>
            <span className="mono">{entry.host}</span>
            <span title={entryLocation(entry, p.settings.geoDisplay)}>
              {entryLocation(entry, p.settings.geoDisplay) || entry.hostname || '—'}
            </span>
            <Badge state={entry.state} />
            <span>{tr('{count} 跳', { count: entry.count })}</span>
            <span>{timeLabel(entry.started)}</span>
            <ChevronRight size={15} />
          </button>
        ))}
      </div>
    </section>
  )
}

const empty: Hop[] = []
export function TraceView(props: Props) {
  const [compact, setCompact] = useState(false)
  const all = props.allRounds
  const source = props.run,
    display = props.settings.geoDisplay
  const shown = useMemo(
    () =>
      source && {
        ...source,
        hops: visibleHops(source.hops, display),
        destination: source.destination && visibleNode(source.destination, display),
      },
    [source, display, props.settings.language],
  )
  const p = { ...props, run: shown }
  // Show the last complete route while a later sample is still arriving.
  const lastComplete =
    props.busy && !all?.waiting && all?.config.duration && !props.selected
      ? all.previous?.at(-1)
      : undefined
  const mapHops = lastComplete ? visibleHops(lastComplete.hops, display) : p.run?.hops || empty
  useEffect(() => {
    setCompact(false)
  }, [all?.id])
  const choose = (index: number) => {
    props.select()
    props.setView(index)
  }
  return (
    <div className={'trace-view' + (p.expanded ? ' map-full' : compact ? ' table-full' : '')}>
      {compact && p.run ? (
        <div className="mini-summary">
          <Badge state={p.run.state} />
          <span className="mono">{p.run.host}</span>
          <span>{tr('{count} 跳', { count: p.run.hops.length })}</span>
          {p.run.config.duration ? (
            <span>MTR · {tr('第 {n} 轮', { n: p.run.round })}</span>
          ) : (
            p.run.config.rounds > 1 && (
              <span>{tr('第 {n} 轮', { n: p.run.round + '/' + p.run.config.rounds })}</span>
            )
          )}
        </div>
      ) : (
        <div className="visual">
          <RouteMap
            hops={mapHops}
            runId={p.run?.id || ''}
            selected={p.selected}
            onSelect={p.select}
            theme={p.theme}
            mapProvider={p.mapProvider}
            setMapProvider={p.setMapProvider}
            expanded={p.expanded}
            onExpand={p.expand}
            finished={(lastComplete?.state || p.run?.state) === 'reached' || p.run?.state === 'demo'}
          />
          {!p.expanded && <Summary {...p} />}
        </div>
      )}
      {!p.expanded &&
        (!p.run && p.history.length ? (
          <Recent {...p} />
        ) : (
          <DetailsTable
            {...p}
            all={all}
            choose={choose}
            compact={compact}
            toggle={() => setCompact(!compact)}
            key={p.run?.id}
          />
        ))}
    </div>
  )
}
