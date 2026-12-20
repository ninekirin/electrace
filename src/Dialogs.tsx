import { tr } from '../desktop/locale.mjs'
import { useEffect, useState } from 'react'
import {
  Copy,
  Database,
  Download,
  ExternalLink,
  Monitor,
  Moon,
  Sun,
  Upload,
  Check,
  RefreshCw,
} from 'lucide-react'
import { Modal } from './Common'
import { DatabaseUpdates } from './DatabaseUpdates'
import { ProviderSettings, type TokenDraft } from './ProviderSettings'
import { usesToken } from './providers'
import {
  type TokenProvider,
  api,
  errorMessage,
  type Config,
  type Settings,
  type Boot,
  type Run,
  type Format,
  type Diagnosis,
  type DatabaseKey,
  type Preview,
} from './model'

type Base = { close: () => void }
type Setup = Base & {
  settings: Settings
  boot: Boot
  save: (s: Settings) => Promise<void>
  update: (changes: Partial<Boot>) => void
  diagnosis?: Diagnosis
  busy: boolean
  startPanel: 'general' | 'engine' | 'services' | 'data'
}

const mappingFields = [
  ['address', '地理位置'],
  ['org', '组织'],
  ['asn', 'ASN'],
  ['hostname', '主机名'],
  ['lat', '纬度'],
  ['lon', '经度'],
] as const
function Mapping({
  value,
  change,
}: {
  value: Settings['templates']
  change: (v: Settings['templates']) => void
}) {
  const [ip, setIp] = useState('1.2.4.8')
  const [preview, setPreview] = useState<Preview>()
  const [error, setError] = useState('')
  useEffect(() => {
    let active = true
    const timer = window.setTimeout(() => {
      api.preview(ip, value).then(
        (result) => {
          if (active) {
            setPreview(result)
            setError('')
          }
        },
        (e) => {
          if (active) {
            setPreview(undefined)
            setError(errorMessage(e))
          }
        },
      )
    }, 180)
    return () => {
      active = false
      window.clearTimeout(timer)
    }
  }, [ip, value])
  return (
    <details className="mapping" open>
      <summary>{tr('字段映射')}</summary>
      <p>
        {tr('输入测试 IP 即可离线预览。留空或未匹配时使用其他库的数据。清空模板可从候选字段中选择。')}
      </p>
      <label>
        {tr('测试 IP')}
        <input
          value={ip}
          className="numeric mono"
          onChange={(e) => setIp(e.target.value)}
          maxLength={64}
          spellCheck={false}
        />
      </label>
      {error && <p className="error">{error}</p>}
      <datalist id="field-paths">
        {preview?.paths.map(({ path, sample }) => (
          <option key={path} value={path}>
            {sample}
          </option>
        ))}
      </datalist>
      {mappingFields.map(([key, title]) => (
        <div key={key}>
          <label>
            {tr(title)}
            <input
              value={value[key]}
              maxLength={300}
              list="field-paths"
              spellCheck={false}
              className="numeric mono"
              onChange={(e) => change({ ...value, [key]: e.target.value })}
            />
          </label>
          {preview && <div className="preview-value">{preview.values[key] || tr('未匹配')}</div>}
        </div>
      ))}
      {preview && (
        <details className="field-list">
          <summary>{tr('查看原始字段（{count}）', { count: preview.paths.length })}</summary>
          <dl>
            {preview.paths.map(({ path, sample }) => (
              <div key={path}>
                <dt className="mono">{path}</dt>
                <dd>{sample}</dd>
              </div>
            ))}
          </dl>
        </details>
      )}
    </details>
  )
}

function InterfaceField({
  config,
  set,
  diagnosis,
  windows,
}: {
  config: Config
  set: (c: Config) => void
  diagnosis?: Diagnosis
  windows: boolean
}) {
  const adapters = diagnosis?.adapters || []
  const iface = config.iface
  const unsupported = windows && config.engine === 'system' && config.family === '4'
  const route = diagnosis?.target || diagnosis?.base
  return (
    <section className="interface-field">
      <label htmlFor="interface">{tr('网络出口')}</label>
      <select
        id="interface"
        className="numeric"
        value={iface}
        onChange={(e) => set({ ...config, iface: e.target.value })}
      >
        <option value="">
          {tr('智能选择')}
          {route ? tr(' · 系统预计 ') + route.name : ''}
        </option>
        {iface && !adapters.some((a) => a.name === iface) && (
          <option value={iface}>
            {iface} {tr('· 不可用')}
          </option>
        )}
        {adapters.map((a) => (
          <option disabled={unsupported} key={a.name} value={a.name}>
            {a.name}
            {a.name === diagnosis?.base?.name ? tr(' · 默认网卡') : ''}
            {a.tunnel ? tr(' · 疑似隧道') : ''} ·{' '}
            {a.addresses.find((ip) => !ip.includes(':')) || a.addresses[0]}
          </option>
        ))}
      </select>
      <p>
        {diagnosis?.target
          ? tr('目标路由 ') +
            diagnosis.target.name +
            (diagnosis.target.gateway ? ' → ' + diagnosis.target.gateway : '') +
            tr('。')
          : ''}
        {windows && config.engine === 'system'
          ? tr('Windows tracert 只支持指定 IPv6 源地址。手动选择 IPv4 出口可使用 NextTrace。')
          : iface
            ? tr('按平台指定接口或源地址，实际出口仍受系统路由和 VPN 策略影响。')
            : tr('跟随目标路由，不自动绕开 VPN。可手动选择其他可用网卡。')}
      </p>
    </section>
  )
}

export function SettingsDialog({
  settings,
  boot,
  save,
  close,
  update,
  diagnosis,
  busy,
  startPanel,
}: Setup) {
  const [next, set] = useState(settings)
  const [panel, setPanel] = useState(startPanel)
  const [working, work] = useState(false)
  const [error, setError] = useState('')
  const [percent, progress] = useState(0)
  const [mappingId, resetMapping] = useState(0)
  const [databaseId, resetCatalog] = useState(0)
  const [drafts, setDrafts] = useState<Record<TokenProvider, TokenDraft>>({
    ipip: { value: '', save: boot.credentials.ipip === 'saved' },
    nextv4: { value: '', save: boot.credentials.nextv4 === 'saved' },
  })
  const { provider } = next
  const needsSetup =
    (provider === 'nexttrace' && !boot.next.ready) ||
    (usesToken(provider) && boot.credentials[provider] === 'empty' && !drafts[provider].value.trim())
  const cfg = next.config
  const nt = boot.next
  const windows = boot.platform === 'win32'
  const chosen = cfg.engine === 'nexttrace'
  useEffect(() => api.onDownload(progress), [])
  const switchEngine = (engine: Config['engine']) =>
    set({
      ...next,
      config: {
        ...cfg,
        engine,
        protocol: windows || engine === 'nexttrace' ? 'icmp' : 'default',
        probes: windows && engine === 'system' ? 3 : cfg.probes,
      },
    })
  async function action(fn: () => Promise<void>) {
    work(true)
    setError('')
    progress(0)
    try {
      await fn()
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      work(false)
    }
  }
  async function install(mode: 'import' | 'download') {
    await action(async () => {
      const result = await api.engine(mode)
      if (result) {
        update({ next: result })
        if (result.ready) {
          if (panel === 'engine') switchEngine('nexttrace')
        } else setError(tr('安装后无法执行，请检查文件权限和系统安全策略。'))
      }
    })
  }
  async function database(key: DatabaseKey, restore = false) {
    await action(async () => {
      const result = await api.database(key, restore)
      if (result) {
        update(result)
        if (key === 'overlay') resetMapping((n) => n + 1)
        else resetCatalog((n) => n + 1)
      }
    })
  }
  return (
    <Modal
      title={tr('偏好设置')}
      close={() => {
        if (!working) close()
      }}
    >
      <div className="segments pref-tabs">
        {(
          [
            ['general', tr('通用')],
            ['engine', tr('追踪引擎')],
            ['services', tr('数据源')],
            ['data', tr('离线数据库')],
          ] as const
        ).map(([v, name]) => (
          <button
            key={v}
            disabled={working}
            aria-pressed={panel === v}
            onClick={() => {
              setPanel(v)
              setError('')
            }}
          >
            {name}
          </button>
        ))}
      </div>
      {panel === 'general' ? (
        <>
          <div className="setting">
            <label htmlFor="language">{tr('界面语言')}</label>
            <select
              id="language"
              className="numeric"
              value={next.language}
              onChange={(e) => set({ ...next, language: e.target.value as Settings['language'] })}
            >
              <option value="zh-CN">简体中文</option>
              <option value="zh-TW">繁體中文</option>
              <option value="en">English</option>
            </select>
          </div>
          <div className="setting">
            <label>{tr('外观')}</label>
            <div className="segments">
              {(
                [
                  ['dark', tr('深色'), Moon],
                  ['light', tr('浅色'), Sun],
                  ['system', tr('系统'), Monitor],
                ] as const
              ).map(([v, name, Icon]) => (
                <button
                  key={v}
                  aria-pressed={next.theme === v}
                  onClick={() => set({ ...next, theme: v })}
                >
                  <Icon size={14} />
                  {name}
                </button>
              ))}
            </div>
          </div>
          <div className="setting">
            <div>
              <label htmlFor="save-history">{tr('保存追踪历史')}</label>
              <p>{tr('保留最近 100 条普通记录和所有收藏。关闭后，已有记录仍保留。')}</p>
            </div>
            <input
              className="switch"
              type="checkbox"
              id="save-history"
              checked={next.saveHistory}
              onChange={(e) => set({ ...next, saveHistory: e.target.checked })}
            />
          </div>
          <div className="setting">
            <div>
              <label htmlFor="map-proxy">{tr('在线查询、OSM 和引擎下载使用本机代理')}</label>
              <p>
                {tr(
                  'HTTP 127.0.0.1:7890。保存后生效，不改变系统追踪或 DNS 路由。Apple 地图使用系统网络。',
                )}
              </p>
            </div>
            <input
              className="switch"
              type="checkbox"
              id="map-proxy"
              checked={next.proxy}
              onChange={(e) => set({ ...next, proxy: e.target.checked })}
            />
          </div>
          <p className="explain">
            {boot.appleMaps
              ? tr('每次启动使用离线地图，可在地图左上角切换至 Apple 地图或 OpenStreetMap。')
              : tr('每次启动使用 Natural Earth 离线地图，可在地图左上角切换至 OpenStreetMap。')}
          </p>
        </>
      ) : panel === 'engine' ? (
        <>
          <div className="setting">
            <label>{tr('追踪引擎')}</label>
            <div className="segments">
              <button aria-pressed={!chosen} onClick={() => switchEngine('system')}>
                {tr('系统默认')}
              </button>
              <button aria-pressed={chosen} onClick={() => switchEngine('nexttrace')}>
                NextTrace
              </button>
            </div>
          </div>
          <div className="data-info">
            <h3>
              {chosen ? 'NextTrace ' + nt.version : windows ? 'Windows tracert' : tr('系统 traceroute')}{' '}
              {chosen && nt.ready && (
                <span className="ready">
                  <Check size={14} />
                  {tr('已校验')}
                </span>
              )}
            </h3>
            {chosen ? (
              <>
                <p>
                  {tr('使用并行 ICMP 探测。定位和反向 DNS 由数据源设置控制。')}
                  {windows
                    ? tr(
                        '强制 Socket 模式，不安装或调用 WinDivert。第三方程序仍可能被安全软件提示，建议优先使用系统工具。',
                      )
                    : tr('部分系统会限制 ICMP 权限。')}
                </p>
                {!nt.ready && (
                  <>
                    <p>
                      {tr(
                        '从 GitHub 下载并校验官方版本，安装在当前用户的应用数据目录。也可选择本机的同版本官方文件。',
                      )}
                    </p>
                    <p className="mono">{nt.asset || tr('暂不支持当前平台')}</p>
                    <div className="install-actions">
                      <button
                        className="secondary"
                        disabled={!nt.asset || busy || working}
                        onClick={() => install('download')}
                      >
                        <Download size={14} />
                        {working ? tr('处理中 ') + percent + '%' : tr('安装 NextTrace')}
                      </button>
                      <button
                        className="link"
                        disabled={!nt.asset || busy || working}
                        onClick={() => install('import')}
                      >
                        <Upload size={13} />
                        {tr('本地导入')}
                      </button>
                    </div>
                  </>
                )}
                <button className="link release" onClick={() => api.link('next')}>
                  {tr('官方发布页')} <ExternalLink size={12} />
                </button>
              </>
            ) : (
              <p>
                {windows
                  ? tr('系统自带 ICMP 追踪。无需额外驱动。')
                  : tr('使用系统工具，可在追踪参数中选择 UDP 或 ICMP。')}
              </p>
            )}
          </div>
          <InterfaceField
            config={cfg}
            set={(config) => set({ ...next, config })}
            diagnosis={diagnosis}
            windows={windows}
          />
          {busy && <p>{tr('追踪中不能更换引擎。请先停止当前追踪。')}</p>}
        </>
      ) : panel === 'services' ? (
        <ProviderSettings
          boot={boot}
          settings={next}
          set={set}
          working={working}
          busy={busy}
          percent={percent}
          install={install}
          action={action}
          update={update}
          drafts={drafts}
          change={(provider, draft) => setDrafts((prev) => ({ ...prev, [provider]: draft }))}
        />
      ) : (
        <>
          <div className="setting">
            <div>
              <label htmlFor="geo-display">{tr('归属地显示优先级')}</label>
              <p>{tr('自动模式优先显示国内中文地名。自定义模板优先。')}</p>
            </div>
            <select
              id="geo-display"
              className="numeric"
              value={next.geoDisplay}
              onChange={(e) => set({ ...next, geoDisplay: e.target.value as Settings['geoDisplay'] })}
            >
              <option value="auto">{tr('自动')}</option>
              <option value="city">City MMDB</option>
              <option value="ip2region">ip2region</option>
            </select>
          </div>
          <div className="setting">
            <div>
              <label htmlFor="asn-source">{tr('离线 ASN 优先级')}</label>
              <p>{tr('自动模式依次使用自定义 ASN、IPinfo Lite 和 DB-IP。')}</p>
            </div>
            <select
              id="asn-source"
              className="numeric"
              disabled={busy}
              value={next.asnDisplay}
              onChange={(e) => set({ ...next, asnDisplay: e.target.value as Settings['asnDisplay'] })}
            >
              <option value="auto">{tr('自动')}</option>
              <option value="ipinfo">IPinfo</option>
              <option value="asn">{boot.custom.asn ? tr('自定义 ASN') : 'DB-IP'}</option>
            </select>
          </div>
          <DatabaseUpdates key={databaseId} {...{ working, busy, action, update }} />
          {(['city', 'asn', 'ipinfo', 'v4', 'v6', 'overlay'] as const).map((key) => {
            const type = key === 'v4' || key === 'v6' ? 'XDB' : 'MMDB'
            const date =
              key === 'v4' || key === 'v6'
                ? boot.regions[Number(key[1])]
                : key === 'overlay'
                  ? null
                  : key === 'ipinfo'
                    ? boot.ipinfoDate
                    : boot.databases[key]
            return (
              <div key={key} className="setting database-row">
                <div>
                  <h3>
                    <Database size={15} />
                    {
                      {
                        city: tr('城市定位'),
                        asn: 'IP → ASN',
                        ipinfo: boot.custom.ipinfo ? 'IPinfo Local · MMDB' : 'IPinfo Lite · MMDB',
                        v4: 'ip2region · IPv4',
                        v6: 'ip2region · IPv6',
                        overlay: tr('OpenTrace 风格字段模板'),
                      }[key]
                    }
                  </h3>
                  <p>
                    {key === 'overlay'
                      ? boot.custom.overlay
                        ? tr('已启用 · 优先使用')
                        : tr('可选 · 兼容其他 MMDB 结构')
                      : (boot.custom[key]
                          ? tr('自定义')
                          : boot.updated?.[key]
                            ? tr('下载版')
                            : tr('内置')) +
                        ' · ' +
                        (date || tr('不可用'))}
                  </p>
                  {key === 'ipinfo' && (
                    <button className="link" onClick={() => api.link('ipinfo')}>
                      {tr('获取 IPinfo Lite')} <ExternalLink size={11} />
                    </button>
                  )}
                  {boot.fallbacks[key] && <p className="error">{tr('自定义库读取失败，已跳过')}</p>}
                </div>
                <div className="actions">
                  {(boot.custom[key] ||
                    boot.fallbacks[key] ||
                    (key !== 'overlay' && boot.updated?.[key])) && (
                    <button
                      className="link"
                      disabled={busy || working}
                      onClick={() => database(key, true)}
                    >
                      <RefreshCw size={13} />
                      {key === 'overlay' ? tr('移除模板库') : tr('恢复内置')}
                    </button>
                  )}
                  <button
                    className="secondary"
                    disabled={busy || working}
                    aria-label={tr('导入 ') + key + ' ' + type}
                    onClick={() => database(key)}
                  >
                    <Upload size={14} />
                    {tr('导入')} {type}
                  </button>
                </div>
              </div>
            )
          })}
          {boot.custom.overlay && (
            <Mapping
              key={mappingId}
              value={next.templates}
              change={(templates) => set({ ...next, templates })}
            />
          )}
          <p className="explain">
            {tr(
              '选择可信来源的 MMDB（≤ 512 MB）或 ip2region v3 XDB（≤ 128 MB）。导入立即生效，恢复内置仅删除应用内副本。保存后应用模板和显示偏好，历史快照保持不变。',
            )}
          </p>
          <div className="data-info">
            <p>
              {tr('AS 编号反查始终使用内置索引')} {boot.databases.networks || tr('（不可用）')}
              {tr('。')}
            </p>
            <p>
              {tr('中文归属地及运营商来自')}{' '}
              <button className="link" onClick={() => api.link('ip2region')}>
                ip2region
              </button>
              {tr('，不含坐标。')}
            </p>
            <p>
              <button className="link" onClick={() => api.link('ipinfoHome')}>
                IPinfo Lite
              </button>
              {' · '}
              <button className="link" onClick={() => api.link('sharealike')}>
                CC BY-SA 4.0 <ExternalLink size={11} />
              </button>
            </p>
            <p>
              IP Geolocation by{' '}
              <button className="link" onClick={() => api.link('db')}>
                DB-IP
              </button>{' '}
              {tr('· Lite 数据库与派生索引 ·')}{' '}
              <button className="link" onClick={() => api.link('cc')}>
                CC BY 4.0 <ExternalLink size={11} />
              </button>
            </p>
          </div>
        </>
      )}
      {needsSetup && panel !== 'services' && provider !== settings.provider && (
        <button className="link" onClick={() => setPanel('services')}>
          {tr('请先完成数据源设置')}
        </button>
      )}
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      <footer>
        <span className="muted">Electrace {boot.version}</span>
        <button className="secondary" disabled={working} onClick={close}>
          {tr('取消')}
        </button>
        <button
          className="primary"
          disabled={
            working ||
            (chosen && !nt.ready) ||
            (needsSetup && (provider !== settings.provider || panel === 'services')) ||
            (busy &&
              (panel === 'engine' ||
                next.config !== settings.config ||
                next.templates !== settings.templates))
          }
          onClick={() =>
            action(async () => {
              if (usesToken(provider) && drafts[provider].value.trim()) {
                const credentials = await api.credential(
                  provider,
                  drafts[provider].save ? 'save' : 'session',
                  drafts[provider].value,
                )
                update({ credentials })
                setDrafts((prev) => ({ ...prev, [provider]: { ...prev[provider], value: '' } }))
              }
              await save(next)
              close()
            })
          }
        >
          {tr('保存')}
        </button>
      </footer>
    </Modal>
  )
}

export function OptionsDialog({
  config,
  windows,
  close,
  save,
  diagnosis,
}: Base & {
  config: Config
  windows: boolean
  save: (c: Config) => Promise<void>
  diagnosis?: Diagnosis
}) {
  const [v, set] = useState(config)
  const valid = Number.isInteger(v.maxHops) && v.maxHops >= 1 && v.maxHops <= 64
  const nativeWindows = windows && v.engine === 'system'
  const icmp = windows || v.engine === 'nexttrace'
  return (
    <Modal title={tr('追踪参数')} close={close}>
      <div className="setting">
        <div>
          <label>{tr('探测协议')}</label>
          <p>
            {nativeWindows
              ? tr('系统 tracert 固定使用 ICMP。')
              : icmp
                ? tr('NextTrace 使用 ICMP Socket。')
                : tr('ICMP 模式是否可用取决于系统权限。')}
          </p>
        </div>
        <div className="segments">
          {!icmp && (
            <button
              aria-pressed={v.protocol === 'default'}
              onClick={() => set({ ...v, protocol: 'default' })}
            >
              UDP
            </button>
          )}
          <button
            aria-pressed={icmp || v.protocol === 'icmp'}
            onClick={() => set({ ...v, protocol: 'icmp' })}
          >
            ICMP
          </button>
        </div>
      </div>
      <InterfaceField config={v} set={set} diagnosis={diagnosis} windows={windows} />
      <div className="setting">
        <div>
          <label htmlFor="max-hops">{tr('最大跳数')}</label>
          <p>{tr('1 至 64 跳')}</p>
        </div>
        <input
          id="max-hops"
          aria-invalid={!valid}
          className="numeric"
          min={1}
          max={64}
          type="number"
          value={v.maxHops || ''}
          onChange={(e) => set({ ...v, maxHops: Number(e.target.value) })}
        />
      </div>
      <div className="setting">
        <label htmlFor="timeout">{tr('单次等待时间')}</label>
        <select
          className="numeric"
          id="timeout"
          value={v.timeout}
          onChange={(e) => set({ ...v, timeout: Number(e.target.value) })}
        >
          {[1, 2, 3, 4, 5].map((n) => (
            <option key={n} value={n}>
              {n} {tr('秒')}
            </option>
          ))}
        </select>
      </div>
      <div className="setting">
        <div>
          <label>{tr('每跳探测')}</label>
          <p>
            {nativeWindows ? tr('Windows tracert 固定为 3 次。') : tr('减少探测次数可以缩短等待时间。')}
          </p>
        </div>
        <div className="segments">
          {(nativeWindows ? [3] : [1, 3]).map((probes) => (
            <button
              key={probes}
              aria-pressed={v.probes === probes}
              onClick={() => set({ ...v, probes })}
            >
              {tr('{count} 次', { count: probes })}
            </button>
          ))}
        </div>
      </div>
      <div className="setting">
        <div>
          <label>{v.duration ? tr('MTR 监测时长') : tr('追踪轮数')}</label>
          <p>{v.duration ? tr('每轮完成后间隔 3 秒再测。') : tr('多轮使用同一 IP，间隔 1 秒。')}</p>
        </div>
        {v.duration ? (
          <select
            className="numeric"
            value={v.duration}
            aria-label={tr('监测时长')}
            onChange={(e) => set({ ...v, duration: +e.target.value })}
          >
            {[30, 60, 180, 300].map((n) => (
              <option key={n} value={n}>
                {n < 60 ? tr('30 秒') : n / 60 + tr(' 分钟')}
              </option>
            ))}
          </select>
        ) : (
          <div className="segments">
            {[1, 3, 5].map((rounds) => (
              <button
                key={rounds}
                aria-pressed={rounds === v.rounds}
                onClick={() => set({ ...v, rounds })}
              >
                {tr('{rounds} 轮', { rounds })}
              </button>
            ))}
          </div>
        )}
      </div>
      <footer>
        <button
          className="link"
          onClick={() =>
            set({
              ...v,
              family: 'auto',
              maxHops: 30,
              timeout: 2,
              rounds: 1,
              protocol: icmp ? 'icmp' : 'default',
              iface: '',
              duration: 0,
              probes: 3,
            })
          }
        >
          {tr('恢复默认')}
        </button>
        <button
          className="secondary"
          onClick={() => set({ ...v, timeout: 1, probes: nativeWindows ? 3 : 1 })}
        >
          {tr('快速参数')}
        </button>
        <button
          className="primary"
          disabled={!valid}
          onClick={async () => {
            await save(v)
            close()
          }}
        >
          {tr('应用')}
        </button>
      </footer>
    </Modal>
  )
}
export function ExportDialog({ run, close, notify }: Base & { run: Run; notify: (s: string) => void }) {
  const [format, setFormat] = useState<Format>('txt')
  const [hide, setHide] = useState(0)
  const [pending, setPending] = useState(false)
  const max = Math.max(
    ...[...(run.previous || []), run].flatMap((r) => r.hops.map((h) => Number(h.hop))),
  )
  const valid = Number.isInteger(hide) && hide >= 0 && hide <= max
  async function send(copy: boolean) {
    setPending(true)
    try {
      if (await api.export(run.id, format, hide, copy, run.checkedAt)) {
        notify(copy ? tr('追踪结果已复制') : tr('已保存追踪结果'))
        close()
      }
    } catch (error) {
      notify(errorMessage(error))
    } finally {
      setPending(false)
    }
  }
  return (
    <Modal title={tr('导出追踪结果')} close={close}>
      <div className="setting">
        <label>{tr('格式')}</label>
        <div className="segments">
          {(['txt', 'csv', 'json'] as const).map((f) => (
            <button key={f} aria-pressed={f === format} onClick={() => setFormat(f)}>
              {f.toUpperCase()}
            </button>
          ))}
        </div>
      </div>
      <div className="setting">
        <div>
          <label htmlFor="hide-count">{tr('隐藏前几跳')}</label>
          <p>
            {hide > 0
              ? tr('同时隐藏目标名称和地址栏信息。后续节点的地址仍可见，请分享前复核。')
              : tr('完整导出会包含追踪目标和节点地址。')}
          </p>
        </div>
        <input
          className="numeric"
          aria-invalid={!valid}
          type="number"
          min={0}
          max={max}
          id="hide-count"
          value={hide}
          onChange={(e) => setHide(Number(e.target.value))}
        />
      </div>
      {!!run.previous?.length && <p>{tr('导出包含全部轮次。')}</p>}
      {!!run.checkedAt && <p>{tr('使用本次重查的定位结果，历史快照保持不变。')}</p>}
      <footer>
        <button disabled={pending || !valid} className="secondary" onClick={() => send(true)}>
          <Copy size={15} />
          {tr('复制结果')}
        </button>
        <button disabled={pending || !valid} className="primary" onClick={() => send(false)}>
          <Download size={15} />
          {tr('保存文件')}
        </button>
      </footer>
    </Modal>
  )
}
