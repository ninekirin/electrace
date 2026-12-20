import { tr } from '../desktop/locale.mjs'
import { providerError, ptrLabel } from './providers'
import { useState, useEffect, useRef, type ReactNode } from 'react'
import { Copy as CopySymbol, ExternalLink, MapPin, X, TriangleAlert } from 'lucide-react'
import { api, place, stateLabels, timeLabel, type NodeInfo, type Origins, type State } from './model'

export function Modal({
  title,
  close,
  children,
}: {
  title: string
  close: () => void
  children: ReactNode
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const el = dialog.current!
    el.showModal()
    return () => el.close()
  }, [])
  return (
    <dialog
      ref={dialog}
      onCancel={(e) => {
        e.preventDefault()
        close()
      }}
      onClick={(e) => {
        if (e.target === dialog.current) close()
      }}
    >
      <div className="dialog-content">
        <header>
          <h2>{title}</h2>
          <button className="icon" aria-label={tr('关闭')} onClick={close}>
            <X size={18} />
          </button>
        </header>
        {children}
      </div>
    </dialog>
  )
}
export function Badge({ state }: { state: State }) {
  return (
    <span className={'badge ' + state}>
      <i />
      {tr(stateLabels[state])}
    </span>
  )
}
export function DbCredit() {
  return (
    <div className="credits">
      <button className="subtle" onClick={() => api.link('ipinfoHome')}>
        IPinfo
      </button>{' '}
      ·
      <button className="subtle" onClick={() => api.link('db')}>
        IP Geolocation by DB-IP <ExternalLink size={11} />
      </button>
    </div>
  )
}
export function Copy({
  value,
  notify,
  label,
}: {
  value: string
  notify: (message: string) => void
  label?: string
}) {
  return (
    <button
      className="icon tiny"
      title={label || tr('复制地址')}
      onClick={(e) => {
        e.stopPropagation()
        api.copy(value).then(
          () => notify(tr('已复制 ') + value),
          () => notify(tr('复制失败')),
        )
      }}
    >
      <CopySymbol size={14} />
    </button>
  )
}
export function Location({ node }: { node: NodeInfo }) {
  const code = node.code
  const title = [
    tr(node.citySource),
    place(node, true),
    node.onlineError && providerError(node.onlineError),
  ]
    .filter(Boolean)
    .join(' · ')
  return (
    <span className="location" title={title}>
      {node.onlineError ? (
        <TriangleAlert className="warn" size={14} aria-label={tr('在线查询失败')} />
      ) : code ? (
        <span className="country">{code}</span>
      ) : (
        <MapPin size={13} />
      )}
      <span>{place(node)}</span>
    </span>
  )
}
export function BgpLookup({ ip, lookup }: { ip: string; lookup: (s: string) => void }) {
  const [info, setInfo] = useState<Origins>()
  const [open, setOpen] = useState(false)
  const [waiting, setWaiting] = useState(false)
  async function verify() {
    setWaiting(true)
    try {
      setInfo(await api.bgp(ip))
    } catch {
      setInfo({ error: 'network' })
    } finally {
      setWaiting(false)
    }
  }
  return (
    <>
      <button className="link" onClick={() => setOpen(true)}>
        {tr('查询 BGP 起源')}
      </button>
      {open && (
        <Modal title={tr('BGP 起源')} close={() => setOpen(false)}>
          <h3 className="mono">{ip}</h3>
          {!info ? (
            <p className="explain">{tr('向 RIPEstat 提交此公网 IP，查询对应的路由前缀与起源 ASN')}</p>
          ) : 'error' in info ? (
            <p className="error">{providerError(info.error)}</p>
          ) : (
            <dl className="node-details">
              <dt>{tr('路由前缀')}</dt>
              <dd className="mono">{info.prefix}</dd>
              <dt>{tr('起源 ASN')}</dt>
              <dd className="origin-list">
                {info.asns.map((n) => (
                  <button key={n} className="link" onClick={() => lookup('AS' + n)}>
                    AS{n}
                  </button>
                ))}
              </dd>
              <dt>RIPEstat</dt>
              <dd>{timeLabel(info.at)}</dd>
            </dl>
          )}
          <footer>
            <button className="secondary" onClick={() => setOpen(false)}>
              {tr('关闭')}
            </button>
            <button className="primary" disabled={waiting} onClick={verify}>
              {waiting ? tr('正在查询…') : tr('联网查询')}
            </button>
          </footer>
        </Modal>
      )}
    </>
  )
}
export function NodeDetails({
  node,
  lookup,
  allowPtr,
  services,
  notify,
}: {
  node: NodeInfo
  lookup: (v: string) => void
  allowPtr?: boolean
  services?: () => void
  notify?: (s: string) => void
}) {
  const [manual, setManual] = useState<Pick<NodeInfo, 'ptr' | 'ptrState' | 'hostname'>>()
  const current = manual || node
  const online = node.online
  const localName =
    node.localHostname ||
    (node.hostname && !['ok', 'local'].includes(node.ptrState || '') ? node.hostname : undefined)
  async function queryPtr() {
    setManual({ ptrState: 'pending' })
    try {
      setManual(await api.ptr(node.ip))
    } catch {
      setManual({ ptrState: 'error' })
    }
  }
  return (
    <>
      {node.onlineError && (
        <p role="status" className="provider-fallback">
          {node.attempted} · {providerError(node.onlineError)}
          {tr('。已回退到离线数据。')}
          {services && (
            <button className="link" onClick={services}>
              {tr('数据源设置')}
            </button>
          )}
        </p>
      )}
      <dl className="node-details">
        <dt>{tr('主机名')}</dt>
        <dd className="host-details">
          {current.ptrState && (
            <span>
              {(current.ptr || []).join(' · ') ||
                (current.hostname && current.ptrState === 'local' && current.hostname) ||
                ptrLabel(current.ptrState)}
            </span>
          )}
          {current.ptrState === 'ok' && (
            <small> · PTR{!manual && node.recordedPtr ? ' · ' + tr('追踪时') : ''}</small>
          )}
          {notify && current.hostname && ['ok', 'local'].includes(current.ptrState || '') && (
            <Copy label={tr('复制主机名')} value={current.hostname} notify={notify} />
          )}
          {current.ptrState === 'local' && <small> {tr('· 本机')}</small>}
          {localName && (
            <span>
              {current.ptrState && <br />}
              {localName}
              <small> · MMDB</small>
              {notify && <Copy label={tr('复制主机名')} value={localName} notify={notify} />}
            </span>
          )}
          {!current.ptrState && !localName && !allowPtr && '—'}
          {allowPtr &&
            (!node.scope || node.ip === '127.0.0.1' || node.ip === '::1') &&
            !['local', 'pending', 'ok', 'private'].includes(current.ptrState || '') && (
              <button className="link" title={tr('通过反向 DNS 查询此地址')} onClick={queryPtr}>
                {current.ptrState ? tr('重试') : tr('查询主机名')}
              </button>
            )}
          {allowPtr &&
            node.scope &&
            node.ip !== '127.0.0.1' &&
            node.ip !== '::1' &&
            !localName &&
            !current.ptrState &&
            ptrLabel('private')}
        </dd>
        {node.onlinePending && (
          <>
            <dt>{tr('在线查询')}</dt>
            <dd>{tr('正在查询…')}</dd>
          </>
        )}
        {!node.onlinePending && (
          <>
            <dt className={online ? 'online-source' : ''}>{tr(node.citySource) || tr('地理位置')}</dt>
            <dd>
              <span>{place(node, true)}</span>
              {online?.isp && online.isp !== node.org && <div>{online.isp}</div>}
            </dd>
          </>
        )}
        <dt>{tr('自治系统')}</dt>
        <dd>
          {node.asn ? (
            <>
              <button className="link" onClick={() => lookup('AS' + node.asn)}>
                AS{node.asn}
              </button>
              {node.asnSource && <small> · {tr(node.asnSource)}</small>}
            </>
          ) : node.asnError ? (
            tr('查询失败')
          ) : (
            '—'
          )}
        </dd>
        <dt>{tr('所属组织')}</dt>
        <dd>{node.org || '—'}</dd>
        <dt title={tr('对应 ASN 数据库中的匹配块，不代表实时 BGP 宣告')}>{tr('匹配网段')}</dt>
        <dd className="mono">{node.block || '—'}</dd>
        {node.lat != null && node.lon != null && (
          <>
            <dt>{tr('估算坐标')}</dt>
            <dd className="mono">
              {node.lat != null && node.lon != null
                ? node.lat.toFixed(4) + ', ' + node.lon.toFixed(4)
                : '—'}
              {node.coordinateSource && <small> · {tr(node.coordinateSource)}</small>}
            </dd>
          </>
        )}
      </dl>
      {node.ipinfoError && <p className="error">{tr('无法读取 IPinfo 数据。')}</p>}
      {node.regionError && <p className="error">{tr('ip2region 数据不可读。')}</p>}
      {node.overlayError && (
        <p className="error">{tr('自定义模板库无法读取此地址，已使用其他可用数据。')}</p>
      )}
    </>
  )
}
