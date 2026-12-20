import { tr, describe } from '../desktop/locale.mjs'
import { visibleNode } from '../desktop/visible.mjs'
import {
  type MapProvider,
  type Settings,
  type GeoDisplay,
  ms,
  timeLabel,
  entryLocation,
  type Action,
  type Entry,
  type Hop,
  type Result,
} from './model'
import { providerName } from './providers'
import { useState, useMemo, type RefObject } from 'react'
import {
  ArrowRight,
  ArrowLeft,
  Database,
  History,
  Network,
  Play,
  RefreshCw,
  Search,
  Star,
  Trash2,
  X,
} from 'lucide-react'
import { Modal, Badge, Copy, NodeDetails, BgpLookup } from './Common'
import { RouteMap } from './RouteMap'

type HistoryProps = {
  history: Entry[]
  display: GeoDisplay
  change: (action: Action, id?: string) => Promise<void>
  open: (e: Entry) => void
  repeat: (e: Entry) => void
  busy: boolean
  go: () => void
}
export function HistoryPage({ history, change, open, repeat, busy, go, display }: HistoryProps) {
  const [filter, setFilter] = useState('')
  const [starred, setStarred] = useState(false)
  const [pending, setPending] = useState<Entry | 'clear'>()
  const matching = history.filter(
    (h) =>
      (!starred || h.starred) &&
      [h.host, h.hostname, h.address, h.asn ? 'AS' + h.asn : '', entryLocation(h, display)]
        .join(' ')
        .toLowerCase()
        .includes(filter.trim().toLowerCase()),
  )
  return (
    <section className="page history-page">
      <div className="page-title">
        <div>
          <h1>{tr('历史记录')}</h1>
          <p>{tr('仅保存在本机。点击记录即可查看当时的路径，不会重新发起追踪。')}</p>
        </div>
        <button
          className="secondary"
          disabled={!history.some((h) => !h.starred)}
          onClick={() => setPending('clear')}
        >
          <Trash2 size={15} />
          {tr('清理记录')}
        </button>
      </div>
      <div className="filters">
        <label className="field">
          <Search size={16} />
          <input
            aria-label={tr('搜索记录')}
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder={tr('搜索域名、主机名、IP、ASN 或地点')}
          />
          {filter && (
            <button title={tr('清空搜索')} onClick={() => setFilter('')}>
              <X size={14} />
            </button>
          )}
        </label>
        <button className="secondary" aria-pressed={starred} onClick={() => setStarred(!starred)}>
          <Star size={15} />
          {tr('仅收藏')}
        </button>
        <span className="muted">{tr('{count} 条记录', { count: matching.length })}</span>
      </div>
      {busy && <p className="muted">{tr('追踪正在进行，结束后可回放或重新追踪。')}</p>}
      <div className="table-card">
        <div className="table-scroll">
          <table className="archives">
            <thead>
              <tr>
                <th>{tr('收藏')}</th>
                <th>{tr('目标')}</th>
                <th>{tr('追踪时间')}</th>
                <th>{tr('结果')}</th>
                <th>{tr('跳数')}</th>
                <th>{tr('目标均值')}</th>
                <th>{tr('操作')}</th>
              </tr>
            </thead>
            <tbody>
              {matching.map((h) => (
                <tr key={h.id} onClick={() => !busy && open(h)}>
                  <td>
                    <button
                      className={'icon ' + (h.starred ? 'starred' : '')}
                      title={h.starred ? tr('取消收藏') : tr('收藏')}
                      onClick={(e) => {
                        e.stopPropagation()
                        change('star', h.id)
                      }}
                    >
                      <Star size={16} fill={h.starred ? 'currentColor' : 'none'} />
                    </button>
                  </td>
                  <td>
                    <button disabled={busy} className="mono archive-title" title={h.host}>
                      {h.host}
                    </button>
                    <small
                      title={[
                        h.hostname,
                        h.address,
                        entryLocation(h, display),
                        h.asn && 'AS' + h.asn,
                        h.geoProvider && providerName(h.geoProvider),
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    >
                      {[
                        h.address !== h.host ? h.address : '',
                        h.hostname !== h.host ? h.hostname : '',
                        entryLocation(h, display),
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </small>
                  </td>
                  <td>
                    {new Date(h.started).getFullYear()}/{timeLabel(h.started)}
                  </td>
                  <td>
                    <Badge state={h.state} />
                  </td>
                  <td>{h.count}</td>
                  <td className="mono">{h.state === 'reached' ? ms(h.times) + ' ms' : '—'}</td>
                  <td>
                    <div className="actions">
                      <button
                        disabled={busy}
                        title={tr('重新追踪')}
                        className="icon"
                        onClick={(e) => {
                          e.stopPropagation()
                          repeat(h)
                        }}
                      >
                        <RefreshCw size={15} />
                      </button>
                      <button
                        className="icon danger-hover"
                        title={tr('删除')}
                        onClick={(e) => {
                          e.stopPropagation()
                          setPending(h)
                        }}
                      >
                        <Trash2 size={15} />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {!matching.length && (
            <div className="empty">
              <History size={32} />
              <h3>{history.length ? tr('没有匹配的记录') : tr('还没有追踪记录')}</h3>
              {!history.length && (
                <button className="link" onClick={go}>
                  {tr('前往路由追踪')} <ArrowRight size={14} />
                </button>
              )}
            </div>
          )}
        </div>
      </div>
      {pending && (
        <Modal
          title={pending === 'clear' ? tr('清理未收藏的记录？') : tr('删除这条记录？')}
          close={() => setPending(undefined)}
        >
          <p>
            {pending === 'clear'
              ? tr('将删除本机所有未收藏的追踪记录。已收藏的记录会保留。')
              : tr('将删除 ') +
                pending.host +
                tr(' 在 ') +
                timeLabel(pending.started) +
                tr(' 的记录。')}{' '}
            {tr('操作无法撤销。')}
          </p>
          <footer>
            <button className="secondary" onClick={() => setPending(undefined)}>
              {tr('取消')}
            </button>
            <button
              className="primary danger"
              onClick={async () => {
                await (pending === 'clear' ? change('clear') : change('remove', pending.id))
                setPending(undefined)
              }}
            >
              {tr('确认删除')}
            </button>
          </footer>
        </Modal>
      )}
    </section>
  )
}

type LookupProps = {
  value: string
  setValue: (v: string) => void
  settings: Settings
  querying: boolean
  cancel: () => void
  services: () => void
  result?: Result
  search: (v: string) => void
  notify: (msg: string) => void
  trace: (ip: string) => void
  theme: string
  mapProvider: MapProvider
  setMapProvider: (v: MapProvider) => void
  busy: boolean
  back?: () => void
  input: RefObject<HTMLInputElement | null>
}
export function LookupPage({
  value,
  setValue,
  result: raw,
  settings,
  querying,
  cancel,
  services,
  search,
  notify,
  trace,
  theme,
  mapProvider,
  setMapProvider,
  busy,
  back,
  input,
}: LookupProps) {
  const local = settings.provider === 'offline' && settings.ptr !== 'all'
  const result = useMemo(
    () =>
      raw && 'type' in raw && raw.type === 'ip'
        ? { ...raw, node: visibleNode(raw.node, settings.geoDisplay) }
        : raw,
    [raw, settings.geoDisplay, settings.language],
  )
  const node = result && 'type' in result && result.type === 'ip' ? result.node : null
  const hops = useMemo<Hop[]>(
    () => (node ? [{ hop: '1', ips: [node.ip], nodes: [node], times: [] }] : []),
    [node],
  )
  return (
    <section className="page lookup-page">
      <div className="page-title">
        <div>
          <h1>{tr('IP / ASN 查询')}</h1>
          <p>
            {local
              ? tr('使用本地数据库查看 IP 归属地、所属网络或自治系统信息。')
              : tr('按数据源设置查询公网 IP。ASN 编号反查始终在本机完成。')}
          </p>
        </div>
        <div className="actions">
          <button className="secondary" title={tr('数据源与主机名')} onClick={() => services()}>
            <Database size={14} />
            {providerName(settings.provider)}
            {settings.ptr === 'all' ? ' + PTR' : ''}
          </button>
          {back && (
            <button className="secondary" onClick={back}>
              <ArrowLeft size={15} />
              {tr('返回追踪')}
            </button>
          )}
        </div>
      </div>
      <form
        className="search-form"
        onSubmit={(e) => {
          e.preventDefault()
          if (querying) cancel()
          else search(value)
        }}
      >
        <label className="field">
          <Search size={18} />
          <input
            ref={input}
            aria-label={tr('查询 IP 或 ASN')}
            spellCheck={false}
            autoFocus
            maxLength={70}
            value={value}
            placeholder={tr('输入 IP 地址或 ASN，例如 1.1.1.1、AS13335')}
            onChange={(e) => setValue(e.target.value)}
          />
          {value && (
            <button
              type="button"
              className="icon tiny"
              title={tr('清空')}
              onClick={() => {
                setValue('')
                input.current?.focus()
              }}
            >
              <X size={15} />
            </button>
          )}
        </label>
        <button disabled={!value.trim()} className="primary">
          {querying ? (
            <>
              {tr('取消')} <X size={16} />
            </>
          ) : (
            <>
              {tr('查询')} <ArrowRight size={16} />
            </>
          )}
        </button>
      </form>
      <div className="examples">
        {tr('试一试')}{' '}
        {['1.2.4.8', '1.1.1.1', '2606:4700:4700::1111', 'AS15169'].map((key) => (
          <button key={key} className="mono" onClick={() => search(key)}>
            {key}
          </button>
        ))}
      </div>
      {!result ? (
        <div className="empty">
          <Database size={34} />
          <h3 role="status">
            {querying ? tr('正在查询…') : local ? tr('离线查询') : providerName(settings.provider)}
          </h3>
          <span>{querying ? value : tr('输入地址或编号即可查询，无需向该地址发起探测。')}</span>
        </div>
      ) : 'error' in result ? (
        <div role="alert" className="empty">
          <Search size={30} />
          {describe(result.error)}
        </div>
      ) : result.type === 'ip' ? (
        <div className="lookup-grid">
          <section className="result-content">
            <small>
              {result.node.ip.includes(':') ? 'IPv6' : 'IPv4'} {tr('地址')}
            </small>
            <div className="node-title">
              <h2 className="mono">{result.node.ip}</h2>
              <Copy value={result.node.ip} notify={notify} />
            </div>
            <NodeDetails
              key={result.node.ip}
              node={result.node}
              lookup={search}
              notify={notify}
              allowPtr
              services={() => services()}
            />
            <div className="result-actions">
              <button className="secondary" disabled={busy} onClick={() => trace(result.node.ip)}>
                <Play size={14} />
                {tr('追踪此地址')}
              </button>
              {!result.node.scope && (
                <BgpLookup key={result.node.ip} ip={result.node.ip} lookup={search} />
              )}
            </div>
          </section>
          <RouteMap
            hops={hops}
            runId={result.node.ip}
            mapProvider={mapProvider}
            setMapProvider={setMapProvider}
            theme={theme}
          />
        </div>
      ) : (
        <section className="asn-result">
          <div className="result-content">
            <span className="eyebrow">
              <Network size={16} />
              {tr('自治系统编号')}
            </span>
            <div className="node-title">
              <h2 className="mono">AS{result.asn}</h2>
              <Copy value={'AS' + result.asn} notify={notify} />
            </div>
            <h3>{result.org}</h3>
            <div className="asn-counts">
              <div>
                <small>{tr('IPv4 地址段记录')}</small>
                <strong>{result.v4.toLocaleString()}</strong>
              </div>
              <div>
                <small>{tr('IPv6 地址段记录')}</small>
                <strong>{result.v6.toLocaleString()}</strong>
              </div>
            </div>
            <p>{tr('数量按 DB-IP Lite 快照中的连续地址范围统计，不能直接视为实时 BGP 宣告数量。')}</p>
          </div>
        </section>
      )}
    </section>
  )
}
