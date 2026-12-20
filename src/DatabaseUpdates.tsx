import { useEffect, useState } from 'react'
import { Check, Download, ExternalLink, RefreshCw } from 'lucide-react'
import { tr } from '../desktop/locale.mjs'
import {
  api,
  errorMessage,
  type Catalog,
  type ManagedKey,
  type DataStatus,
  type DownloadStatus,
} from './model'

type Props = {
  working: boolean
  busy: boolean
  action: (fn: () => Promise<void>) => Promise<void>
  update: (data: DataStatus) => void
}
const providers = {
  city: ['DB-IP City', 'dbipCity'],
  asn: ['DB-IP ASN', 'dbipAsn'],
  ipinfo: ['IPinfo Lite', 'mirror'],
  v4: ['ip2region IPv4', 'ip2region'],
  v6: ['ip2region IPv6', 'ip2region'],
} as const
const mb = (bytes: number) => (bytes / 1048576).toFixed(1) + ' MiB'
export function DatabaseUpdates({ working, busy, action, update }: Props) {
  const [catalog, setCatalog] = useState<Catalog>()
  const [active, setActive] = useState<ManagedKey | 'check'>()
  const [progress, setProgress] = useState<DownloadStatus>()
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  useEffect(() => api.onDataProgress(setProgress), [])
  const states = {
    current: tr('已是最新版'),
    manual: tr('跳过自定义库'),
    unavailable: tr('检查失败'),
    changed: tr('上游文件有变化'),
    available: tr('有新版本'),
  }
  async function run(key: ManagedKey | 'check') {
    setError('')
    setMessage('')
    setActive(key)
    setProgress(undefined)
    try {
      if (key === 'check') {
        const results = await api.checkDatabases()
        if (results) setCatalog(results)
        else setMessage(tr('已取消更新'))
      } else {
        const data = await api.updateDatabase(key)
        if (data) {
          update(data)
          setCatalog(
            (prev) =>
              prev && {
                ...prev,
                [key]: { state: 'current', version: prev[key].version || data.regions[Number(key[1])] },
              },
          )
          setMessage(providers[key][0] + tr(' 已启用，历史快照保持不变。'))
        } else setMessage(tr('已取消更新'))
      }
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setActive(undefined)
      setProgress(undefined)
    }
  }
  return (
    <section className="db-updates">
      <div className="update-heading">
        <h3>{tr('离线库更新')}</h3>
        {active ? (
          <button className="link" onClick={() => api.cancelUpdate()}>
            {tr('取消更新')}
          </button>
        ) : (
          <button className="link" disabled={working || busy} onClick={() => action(() => run('check'))}>
            <RefreshCw size={13} />
            {tr('检查更新')}
          </button>
        )}
      </div>
      <p>
        {tr('点击检查会连接 DB-IP 和 GitHub，不提交查询地址。下载通过校验后立即启用，可恢复内置版本。')}
      </p>
      {active === 'check' && <p role="status">{tr('正在检查版本…')}</p>}
      {catalog && (
        <>
          {(Object.keys(providers) as ManagedKey[]).map((key) => {
            const item = catalog[key]
            const [title, url] = providers[key]
            const available = item.state === 'changed' || item.state === 'available'
            return (
              <div className="update-item" key={key} data-database={key} data-state={item.state}>
                <button className="link" onClick={() => api.link(url)}>
                  {title} <ExternalLink size={11} />
                </button>
                <span>{item.version}</span>
                {available ? (
                  <button
                    className="secondary"
                    title={states[item.state]}
                    disabled={busy || working}
                    aria-label={tr('下载更新') + ' ' + title}
                    onClick={() => action(() => run(key))}
                  >
                    <Download size={12} />
                    {tr('下载')}
                    {item.size ? ' ' + mb(item.size) : ''}
                  </button>
                ) : (
                  <span className={item.state === 'unavailable' ? 'warn' : ''}>
                    {item.state === 'current' && <Check size={12} />} {states[item.state]}
                  </span>
                )}
              </div>
            )
          })}
          <p>
            {tr(
              'IPinfo Lite 来自公开镜像。ip2region 内容有变化时，下载后检查生成日期。AS 编号反查索引保留内置版本。',
            )}
          </p>
          {Object.values(catalog).some((v) => v.state === 'unavailable') && (
            <p className="warn">{tr('部分版本不可用，请检查代理设置或稍后再试。')}</p>
          )}
        </>
      )}
      {active && active !== 'check' && (
        <div className="download-info" role="status">
          <span>
            {providers[active][0]} · {progress ? mb(progress.received) : tr('连接中…')}
            {progress?.total ? ' / ' + mb(progress.total) : ''}
          </span>
          <progress max={progress?.total || 1} value={progress?.total ? progress.received : undefined} />
        </div>
      )}
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {message && (
        <p className="ready" role="status">
          {message}
        </p>
      )}
    </section>
  )
}
