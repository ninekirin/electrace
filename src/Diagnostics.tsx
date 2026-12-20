import { tr } from '../desktop/locale.mjs'
import { useEffect, useRef, useState } from 'react'
import {
  CheckCircle2,
  AlertTriangle,
  Info,
  CircleAlert,
  Network,
  RefreshCw,
  Settings2,
  Stethoscope,
  ArrowRight,
} from 'lucide-react'
import { Modal } from './Common'
import { api, errorMessage, type Config, type Run, type Diagnosis, type Check } from './model'

// While typing, never send partial DNS names to a resolver. Numeric route lookups are local.
export function useDiagnostics(
  config: Config,
  draft: string,
  run: Run | undefined,
  archive: boolean,
  revision: number,
) {
  const [data, setData] = useState<Diagnosis>()
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const seq = useRef(0)
  const debounce = useRef<number>(0)
  const requested = useRef('')
  const input = draft.trim()
  const current = !archive && run?.state !== 'demo' && run?.host.toLowerCase() === input.toLowerCase()
  const address = current ? run?.address : undefined
  const running = run?.state === 'running' && current
  const dnsFailed = !!(current && !address && run?.error?.includes('解析'))
  const hint = /^([\da-f:]*:[\da-f:.]+|\d+\.\d+\.\d+\.\d+)$/i.test(input) ? input : ''
  const refresh = async (manual = false) => {
    window.clearTimeout(debounce.current)
    requested.current = manual ? input : ''
    const id = ++seq.current
    setLoading(true)
    setError('')
    try {
      const payload = await api.diagnose({
        config,
        host: manual ? input : current && address ? run!.host : hint,
        resolveDNS: manual,
        address: manual ? undefined : address,
        dnsFailed: manual ? false : dnsFailed,
      })
      if (id === seq.current) setData(payload)
    } catch (err) {
      if (id === seq.current) setError(errorMessage(err))
    } finally {
      if (id === seq.current) setLoading(false)
    }
  }
  useEffect(() => {
    if (requested.current && requested.current !== input) void refresh()
  }, [input])
  useEffect(() => {
    seq.current++
    const update = () => void refresh()
    debounce.current = window.setTimeout(update, hint && !address ? 300 : 0)
    const periodic = running ? window.setInterval(update, 12000) : undefined
    window.addEventListener('online', update)
    window.addEventListener('offline', update)
    window.addEventListener('focus', update)
    return () => {
      window.clearTimeout(debounce.current)
      window.clearInterval(periodic)
      window.removeEventListener('online', update)
      window.removeEventListener('offline', update)
      window.removeEventListener('focus', update)
    }
  }, [hint, address, dnsFailed, config.family, config.iface, config.engine, revision, run?.id, running])
  return { data, loading, error, refresh }
}

type Props = {
  report?: Diagnosis
  check?: Check
  loading: boolean
  error: string
  close: () => void
  refresh: () => void
  options: () => void
  settings: () => void
  busy: boolean
}
export function DiagnosticsDialog(p: Props) {
  const checks = [...(p.check ? [p.check] : []), ...(p.report?.checks || [])]
  return (
    <Modal title={tr('网络诊断')} close={p.close}>
      <div className="diag-header">
        <span>
          {tr('本机状态 · IPv')}
          {p.report?.version || 4}
        </span>
        <button className="link" disabled={p.loading} onClick={p.refresh}>
          <RefreshCw size={13} />
          {p.loading ? tr('检测中…') : tr('重新检测')}
        </button>
      </div>
      {p.error && <p className="error">{p.error}</p>}
      <div className="checks">
        {checks.map((c) => {
          const Icon = { ok: CheckCircle2, warn: AlertTriangle, error: CircleAlert, info: Info }[c.level]
          return (
            <div key={(c === p.check ? 'symptom-' : '') + c.id} className={'check ' + c.level}>
              <Icon size={16} />
              <div>
                <h3>{c.title}</h3>
                <p>{c.detail}</p>
              </div>
            </div>
          )
        })}
      </div>
      <p className="explain">
        {tr('路由按当前系统路由表估计。重新检测域名时会使用系统 DNS，不会发送追踪探测。')}
      </p>
      <footer>
        <button className="secondary" onClick={p.settings}>
          <Settings2 size={15} />
          {tr('引擎设置')}
        </button>
        <button className="primary" disabled={p.busy} onClick={p.options}>
          <Network size={15} />
          {tr('选择出口')}
        </button>
      </footer>
    </Modal>
  )
}

export function NetworkNotice({
  issue,
  open,
  options,
  tool,
  retry,
  busy,
}: {
  issue: Check
  open: () => void
  options: () => void
  tool: () => void
  retry?: { title: string; label: string; start: () => void }
  busy: boolean
}) {
  const engine =
    issue.id === 'tool' || /权限|權限|permission|traceroute|NextTrace|tracert/i.test(issue.title)
  const adapter = [
    'tunnel',
    'all',
    'stars',
    'intermittent',
    'binding',
    'interface',
    'address',
    'default',
    'route',
  ].includes(issue.id)
  return (
    <div role="status" className={'network-notice ' + issue.level}>
      <Stethoscope size={16} />
      <strong title={issue.title}>{issue.title}</strong>
      <span title={issue.detail}>{issue.detail}</span>
      {!busy && (engine || adapter) && (
        <button onClick={engine ? tool : options}>{engine ? tr('引擎设置') : tr('查看出口')}</button>
      )}
      {!busy && retry && (
        <button className="retry" onClick={retry.start} title={retry.title}>
          {retry.label}
        </button>
      )}
      <button onClick={open}>
        {tr('查看诊断')}
        <ArrowRight size={13} />
      </button>
    </div>
  )
}
