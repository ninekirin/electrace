import { extractTarget } from '../desktop/target.mjs'
import { tr, setLanguage, describe } from '../desktop/locale.mjs'
import { AppleMapSupport } from './AppleMap'
import {
  type MapProvider,
  api,
  errorMessage,
  type Action,
  type Boot,
  type Config,
  type Entry,
  type Page,
  type Result,
  type Run,
  type Settings as Preferences,
} from './model'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import {
  ChevronDown,
  Globe2,
  History,
  Moon,
  Play,
  Route,
  Search,
  Settings,
  SlidersHorizontal,
  Square,
  Sun,
  X,
  Stethoscope,
  Activity,
  ScanLine,
} from 'lucide-react'
import { example } from './demo'
import { DbCredit } from './Common'
import { TraceView } from './TraceView'
import { useDiagnostics, DiagnosticsDialog, NetworkNotice } from './Diagnostics'
import { roundView } from './routeStats.mts'
import { evidence, nextAttempt } from './symptoms.mts'
import { HistoryPage, LookupPage } from './Pages'
import { ExportDialog, OptionsDialog, SettingsDialog } from './Dialogs'
import './app.css'
import logo from './mark.svg'
import { providerName, usesToken } from './providers'

function App({ boot: initial }: { boot: Boot }) {
  const [boot, setBoot] = useState(initial)
  const [revision, revise] = useState(0)
  const [settings, setSettings] = useState(boot.settings)
  useLayoutEffect(() => {
    document.documentElement.lang = settings.language
  }, [settings.language])
  const [config, setConfig] = useState(settings.config)
  const [light, setLight] = useState(matchMedia('(prefers-color-scheme:light)').matches)
  const theme = settings.theme === 'system' ? (light ? 'light' : 'dark') : settings.theme
  const [page, setPage] = useState<Page>('trace')
  const [dialog, setDialog] = useState<
    'options' | 'settings' | 'export' | 'diagnosis' | 'engine' | 'data' | 'services'
  >()
  useEffect(() => api.onSettings(() => setDialog((current) => current || 'settings')), [])
  const [message, setMessage] = useState('')
  const [history, setHistory] = useState(boot.history)
  const [run, setRun] = useState<Run>()
  const [view, setView] = useState(0)
  const visibleRun = roundView(run, view)
  const [archive, setArchive] = useState(false)
  const [selected, select] = useState<string>()
  const [draft, setDraft] = useState('')
  const [busy, setBusy] = useState(false)
  const [stopping, setStopping] = useState(false)
  const [mapProvider, setMapProvider] = useState<MapProvider>('offline')
  const [expanded, setExpanded] = useState(false)
  const [query, setQuery] = useState('')
  const [result, setResult] = useState<Result>()
  const [querying, setQuerying] = useState(false)
  const [rechecking, setRechecking] = useState(false)
  const recheckId = useRef(0)
  const searchId = useRef(0)
  const missing =
    (usesToken(settings.provider) && boot.credentials[settings.provider] === 'empty') ||
    (settings.provider === 'nexttrace' && !boot.next.ready)
  const sequence = useRef(0)
  const target = useRef<HTMLInputElement>(null)
  const lookupInput = useRef<HTMLInputElement>(null)
  const delay = useRef<number>(0)
  const windows = boot.platform === 'win32'
  const ready =
    Object.values(boot.databases).every(Boolean) && boot.ipinfoDate && boot.regions[4] && boot.regions[6]
  const network = useDiagnostics(config, draft, run, archive, revision)
  const symptom = evidence(
    visibleRun,
    !archive && run?.host.toLowerCase() === draft.trim().toLowerCase(),
    network.data,
  )
  const issue =
    network.data?.checks.find((c) => c.level === 'error') ||
    symptom ||
    network.data?.checks.find((c) => c.level === 'warn')
  const alternative =
    visibleRun === run && nextAttempt(run, issue, windows, boot.next.ready, network.data)
  const notice = page === 'trace' && !archive && run?.state !== 'demo' && issue
  const update = (changes: Partial<Boot>) => {
    setBoot((old) => ({ ...old, ...changes }))
    revise((n) => n + 1)
    if (changes.databases || changes.credentials) resetQuery()
  }
  const notify = (s: string) => {
    window.clearTimeout(delay.current)
    setMessage(s)
    delay.current = window.setTimeout(() => setMessage(''), 3600)
  }
  useLayoutEffect(() => {
    document.documentElement.dataset.theme = theme
  }, [theme])
  useEffect(() => {
    const media = matchMedia('(prefers-color-scheme:light)')
    const update = () => setLight(media.matches)
    media.addEventListener('change', update)
    // Electron's invoke reply may arrive before the last progress event on fast routes.
    const unsubscribeQuery = api.onQueryProgress((id, next) => {
      if (searchId.current === id) setResult(next)
    })
    const unsubscribe = api.onProgress((id, progress) => {
      if (id === sequence.current)
        setRun((last) => ({
          ...progress,
          previous: progress.previous ?? (last?.id === progress.id ? last.previous : []),
        }))
    })
    const rejection = (e: PromiseRejectionEvent) => notify(errorMessage(e.reason))
    window.addEventListener('unhandledrejection', rejection)
    return () => {
      unsubscribe()
      unsubscribeQuery()
      media.removeEventListener('change', update)
      window.removeEventListener('unhandledrejection', rejection)
    }
  }, [])
  useEffect(() => {
    const shortcut = (e: KeyboardEvent) => {
      if (dialog || document.querySelector('dialog[open]')) return
      const mod = e.metaKey || e.ctrlKey
      if (e.key === 'Escape') {
        if (expanded) setExpanded(false)
        else if (selected) select(undefined)
        else if (busy) stop()
      }
      if (!mod) return
      if (e.key === 'l' || e.key === 'L') {
        e.preventDefault()
        if (page === 'lookup') lookupInput.current?.select()
        else {
          setPage('trace')
          requestAnimationFrame(() => target.current?.select())
        }
      }
      if (e.key === ',') {
        e.preventDefault()
        setDialog('settings')
      }
      if (['1', '2', '3'].includes(e.key)) {
        e.preventDefault()
        go((['trace', 'lookup', 'history'] as const)[+e.key - 1])
      }
    }
    window.addEventListener('keydown', shortcut)
    return () => window.removeEventListener('keydown', shortcut)
  })
  function resetQuery() {
    searchId.current++
    if (querying) void api.cancelQuery()
    setQuerying(false)
    setResult(undefined)
  }
  function stopQuery() {
    // A canceled enrichment still has a useful local result.
    void api.cancelQuery()
  }
  function cancelRecheck() {
    recheckId.current++
    if (rechecking) void api.cancelRecheck()
    setRechecking(false)
  }
  function go(p: Page) {
    if (p !== 'lookup' && querying) resetQuery()
    if (p !== 'trace' && rechecking) cancelRecheck()
    setPage(p)
    setExpanded(false)
  }
  async function save(s: Preferences) {
    const stored = await api.settings(s)
    if (stored.language !== settings.language) {
      setLanguage(stored.language)
      setMessage('')
      revise((n) => n + 1)
      setRun((old) => (old?.state === 'demo' ? example() : old))
    }
    setSettings(stored)
    if (
      s.templates !== settings.templates ||
      s.asnDisplay !== settings.asnDisplay ||
      s.provider !== settings.provider ||
      s.ptr !== settings.ptr ||
      s.nextRegion !== settings.nextRegion ||
      s.proxy !== settings.proxy ||
      s.language !== settings.language
    ) {
      resetQuery()
      cancelRecheck()
    }
    if (s.config !== settings.config) setConfig(stored.config)
  }
  async function change(action: Action, id?: string) {
    const entries = await api.change(action, id)
    setHistory(entries)
    if (run && history.some((h) => h.id === run.id) && !entries.some((h) => h.id === run.id)) clear()
  }
  function clear() {
    cancelRecheck()
    setRun(undefined)
    setArchive(false)
    setDraft('')
    select(undefined)
    setConfig(settings.config)
    setExpanded(false)
    target.current?.focus()
  }
  async function show(entry: Entry, again = false) {
    if (busy) return
    const saved = await api.load(entry.id)
    if (!saved) {
      notify(tr('找不到这条记录'))
      setHistory(await api.list())
      return
    }
    if (again) {
      start(saved.host, saved.config)
      return
    }
    setView(0)
    setArchive(true)
    setDraft(saved.host)
    setConfig({ ...settings.config, ...saved.config })
    setRun(saved)
    select(undefined)
    go('trace')
  }
  async function lookup(value: string) {
    const id = ++searchId.current
    go('lookup')
    setQuery(value)
    setQuerying(true)
    setResult(undefined)
    try {
      const next = await api.query(value, id)
      if (searchId.current === id) setResult(next)
    } catch (e) {
      if (searchId.current === id) setResult({ error: errorMessage(e) })
    } finally {
      if (searchId.current === id) {
        searchId.current++
        setQuerying(false)
      }
    }
  }
  async function start(host: string, params = config) {
    if (busy || !host.trim()) return
    host = extractTarget(host)
    if (!host) {
      notify(tr('目标格式无效'))
      return
    }
    cancelRecheck()
    setView(0)
    const active = { ...settings.config, ...params }
    go('trace')
    setDraft(host.trim())
    setConfig(active)
    setArchive(false)
    setRun(undefined)
    setBusy(true)
    setStopping(false)
    select(undefined)
    try {
      const trace = await api.start({ host, config: active }, ++sequence.current)
      sequence.current++
      setRun(trace)
      if (trace.warning) notify(describe(trace.warning))
      setHistory(await api.list())
    } catch (error) {
      notify(errorMessage(error))
    } finally {
      sequence.current++
      setBusy(false)
      setStopping(false)
    }
  }
  function stop() {
    if (!stopping) {
      setStopping(true)
      api.stop()
    }
  }
  async function relocalize() {
    if (!run || busy || rechecking) return
    const id = ++recheckId.current
    setRechecking(true)
    try {
      const updated = await api.relocalize(run.id, !!run.checkedAt)
      if (id !== recheckId.current) return
      setRun((last) => (last?.id === updated.id ? updated : last))
      notify(
        updated.checkedAt ? tr('已用当前数据源重查全部节点，未发送探测') : tr('已还原追踪时的定位快照'),
      )
    } finally {
      if (id === recheckId.current) setRechecking(false)
    }
  }
  function demo() {
    setDraft('')
    setView(0)
    setRun(example())
    select(undefined)
    setArchive(false)
  }
  const close = () => setDialog(undefined)
  function openDiagnosis() {
    setDialog('diagnosis')
    void network.refresh(page === 'trace' && !busy && !archive)
  }
  return (
    <AppleMapSupport.Provider value={boot.appleMaps}>
      <header className={'topbar ' + boot.platform}>
        <div className="brand">
          <img src={logo} alt="" />
          Electrace
        </div>
        <nav>
          {(
            [
              ['trace', tr('路由追踪'), Route],
              ['lookup', tr('IP / ASN 查询'), Search],
              ['history', tr('历史记录'), History],
            ] as const
          ).map(([v, label, Icon], i) => (
            <button
              key={v}
              title={label + ' (' + (boot.platform === 'darwin' ? '⌘' : 'Ctrl+') + (i + 1) + ')'}
              aria-current={page === v ? 'page' : undefined}
              onClick={() => go(v)}
            >
              <Icon size={16} />
              {label}
              {v === 'trace' && busy && <i className="pulse" />}
            </button>
          ))}
        </nav>
        <div className="tools top-tools">
          <button className={'health ' + (issue?.level || '')} onClick={openDiagnosis}>
            <Stethoscope size={16} />
            {tr('网络诊断')}
          </button>
          <button
            className="icon"
            title={theme === 'dark' ? tr('切换浅色') : tr('切换深色')}
            onClick={() => save({ ...settings, theme: theme === 'dark' ? 'light' : 'dark' })}
          >
            {theme === 'dark' ? <Sun size={18} /> : <Moon size={18} />}
          </button>
          <button className="icon" title={tr('偏好设置')} onClick={() => setDialog('settings')}>
            <Settings size={18} />
          </button>
        </div>
      </header>
      {boot.storeError && <div className="error">{describe(boot.storeError)}</div>}
      <main className={notice ? 'with-notice' : ''}>
        {page === 'trace' ? (
          <>
            <form
              className="command"
              onSubmit={(e) => {
                e.preventDefault()
                if (busy) stop()
                else start(draft)
              }}
            >
              <div className="field command-input">
                <Globe2 size={18} />
                <input
                  ref={target}
                  autoFocus
                  disabled={busy}
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  onPaste={(e) => {
                    const text = e.clipboardData.getData('text/plain')
                    const host = extractTarget(text)
                    if (host && host !== text.trim()) {
                      e.preventDefault()
                      setDraft(host)
                    }
                  }}
                  aria-label={tr('追踪目标')}
                  placeholder={tr('输入域名、IP 或链接')}
                  spellCheck="false"
                  maxLength={32768}
                />
                {draft && !busy && (
                  <button
                    type="button"
                    className="icon tiny"
                    title={tr('清空目标')}
                    onClick={() => {
                      setDraft('')
                      target.current?.focus()
                    }}
                  >
                    <X size={15} />
                  </button>
                )}
                <div className="family">
                  <select
                    aria-label={tr('IP 版本')}
                    disabled={busy}
                    value={config.family}
                    onChange={(e) =>
                      setConfig({ ...config, family: e.target.value as Config['family'] })
                    }
                  >
                    <option value="auto">{tr('自动')}</option>
                    <option value="4">IPv4</option>
                    <option value="6">IPv6</option>
                  </select>
                  <ChevronDown size={14} />
                </div>
              </div>
              <div className="segments modes">
                <button
                  type="button"
                  disabled={busy}
                  aria-pressed={!config.duration}
                  onClick={() =>
                    setConfig({
                      ...config,
                      duration: 0,
                      probes: settings.config.probes,
                      timeout: settings.config.timeout,
                    })
                  }
                >
                  <ScanLine size={15} />
                  {tr('追踪')}
                </button>
                <button
                  type="button"
                  title={tr('限时持续采样，可在追踪参数中调整时长')}
                  disabled={busy}
                  aria-pressed={!!config.duration}
                  onClick={() =>
                    setConfig({
                      ...config,
                      duration: config.duration || 60,
                      probes: windows && config.engine === 'system' ? 3 : 1,
                      timeout: 1,
                    })
                  }
                >
                  <Activity size={15} />
                  MTR
                </button>
              </div>
              <button
                type="button"
                disabled={busy}
                className="secondary options"
                onClick={() => setDialog('options')}
              >
                <SlidersHorizontal size={16} />
                {tr('追踪参数')}
              </button>
              <button
                type="submit"
                className={'primary start' + (busy ? ' danger' : '')}
                disabled={busy ? stopping : !draft.trim()}
              >
                {busy ? (
                  <Square size={13} fill="currentColor" />
                ) : (
                  <Play size={14} fill="currentColor" />
                )}
                {busy
                  ? stopping
                    ? tr('正在停止')
                    : tr('停止追踪')
                  : config.duration
                    ? tr('开始监测')
                    : tr('开始追踪')}
              </button>
            </form>
            {notice && (
              <NetworkNotice
                issue={notice}
                retry={
                  alternative
                    ? { ...alternative, start: () => start(alternative.address, alternative.config) }
                    : undefined
                }
                busy={busy}
                open={openDiagnosis}
                options={() => setDialog('options')}
                tool={() => setDialog('engine')}
              />
            )}
            <TraceView
              allRounds={run}
              run={visibleRun}
              setView={setView}
              {...{
                history,
                mapProvider,
                setMapProvider,
                theme,
                selected,
                select,
                busy,
                notify,
                lookup,
                demo,
                expanded,
                archive,
                clear,
                relocalize,
                rechecking,
                settings,
              }}
              openHistory={show}
              historyPage={() => go('history')}
              exportRun={() => setDialog('export')}
              star={(id) => change('star', id)}
              expand={() => setExpanded(!expanded)}
            />
          </>
        ) : page === 'lookup' ? (
          <LookupPage
            value={query}
            setValue={(value) => {
              setQuery(value)
              resetQuery()
            }}
            result={result}
            settings={settings}
            querying={querying}
            cancel={stopQuery}
            services={() => setDialog('services')}
            search={lookup}
            trace={(ip) => start(ip, { ...settings.config, family: 'auto' })}
            back={run ? () => go('trace') : undefined}
            input={lookupInput}
            {...{ theme, busy, mapProvider, setMapProvider, notify }}
          />
        ) : (
          <HistoryPage
            {...{ history, change, busy }}
            display={settings.geoDisplay}
            open={show}
            repeat={(e) => show(e, true)}
            go={() => go('trace')}
          />
        )}
      </main>
      <footer className="status">
        <button
          onClick={() => setDialog('data')}
          className={ready && !Object.keys(boot.fallbacks).length ? '' : 'warn'}
        >
          <i />
          {Object.keys(boot.fallbacks).length
            ? tr('自定义库加载失败')
            : ready
              ? tr('离线数据库已就绪')
              : tr('离线数据库不完整')}
        </button>
        <button
          className={missing ? 'warn' : ''}
          title={tr('数据源与主机名')}
          onClick={() => setDialog('services')}
        >
          {settings.provider === 'offline' ? tr('数据源') : providerName(settings.provider)}
          {missing ? tr(' · 未配置') : ''}
        </button>
        <button onClick={() => setDialog('engine')}>
          {config.engine === 'nexttrace' ? 'NextTrace' : tr('系统')} ·{' '}
          {config.protocol === 'icmp' || windows ? 'ICMP' : 'UDP'} ·{' '}
          {config.iface || network.data?.selected || tr('智能选择')}
        </button>
        <span>
          {tr('最多 {hops} 跳 · 每跳 {probes} 次 · 超时 {seconds} 秒', {
            hops: config.maxHops,
            probes: config.probes,
            seconds: config.timeout,
          })}
          {config.duration
            ? ' · MTR ' + config.duration + tr(' 秒')
            : config.rounds > 1
              ? ' · ' + tr('{rounds} 轮', { rounds: config.rounds })
              : null}
        </span>
        {!settings.saveHistory && <span>{tr('不保存历史')}</span>}
        <DbCredit />
      </footer>
      {(dialog === 'settings' || dialog === 'engine' || dialog === 'data' || dialog === 'services') && (
        <SettingsDialog
          {...{ boot, settings, save, close, update, busy }}
          startPanel={dialog === 'settings' ? 'general' : dialog}
          diagnosis={network.data}
        />
      )}
      {dialog === 'diagnosis' && (
        <DiagnosticsDialog
          {...{ busy, close }}
          report={network.data}
          error={network.error}
          check={symptom}
          loading={network.loading}
          refresh={() => network.refresh(true)}
          options={() => setDialog('options')}
          settings={() => setDialog('engine')}
        />
      )}
      {dialog === 'options' && (
        <OptionsDialog
          {...{ config, windows, close }}
          diagnosis={network.data}
          save={async (c) => {
            await save({ ...settings, config: c })
          }}
        />
      )}
      {dialog === 'export' && run && <ExportDialog {...{ run, close, notify }} />}
      {message && (
        <div role="status" className="toast">
          {message}
        </div>
      )}
    </AppleMapSupport.Provider>
  )
}
const root = createRoot(document.getElementById('root')!)
api
  .boot()
  .then((boot) => {
    setLanguage(boot.settings.language)
    root.render(<App boot={boot} />)
  })
  .catch((error) =>
    root.render(
      <div className="empty">
        {tr('无法启动 Electrace')}　{errorMessage(error)}
      </div>,
    ),
  )
