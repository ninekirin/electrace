import { tr } from '../desktop/locale.mjs'
import { useState } from 'react'
import { Check, Download, ExternalLink, KeyRound, Upload } from 'lucide-react'
import { api, type Boot, type Settings, type Provider, type TokenProvider } from './model'
import { providerName, providerError, usesToken } from './providers'

export type TokenDraft = { value: string; save: boolean }
type Props = {
  boot: Boot
  settings: Settings
  set: (s: Settings) => void
  working: boolean
  busy: boolean
  percent: number
  install: (mode: 'import' | 'download') => void
  action: (run: () => Promise<void>) => void
  update: (changes: Partial<Boot>) => void
  drafts: Record<TokenProvider, TokenDraft>
  change: (provider: TokenProvider, draft: TokenDraft) => void
}
function TokenField({
  provider,
  boot,
  drafts,
  change,
  working,
  busy,
  action,
  update,
}: Props & { provider: TokenProvider }) {
  const state = boot.credentials[provider]
  const draft = drafts[provider]
  const [test, setTest] = useState('')
  const empty = state === 'empty'
  const canTest = draft.value.trim() || !empty
  const title = providerName(provider) + ' Token'
  return (
    <div className="token-field">
      <div className="token-heading">
        <label htmlFor="provider-token">
          <KeyRound size={14} />
          {title}
        </label>
        <small>{empty ? tr('未配置') : state === 'saved' ? tr('已加密保存') : tr('仅本次运行')}</small>
      </div>
      <input
        type="password"
        id="provider-token"
        className="numeric"
        autoComplete="off"
        spellCheck={false}
        placeholder={empty ? tr('粘贴 API Token') : tr('留空沿用现有 Token')}
        value={draft.value}
        disabled={working || busy}
        maxLength={1024}
        onChange={(e) => {
          setTest('')
          change(provider, { ...draft, value: e.target.value })
        }}
      />
      <div className="token-actions">
        <label className="checkbox-label">
          <input
            type="checkbox"
            disabled={working || busy}
            checked={draft.save}
            onChange={(e) => change(provider, { ...draft, save: e.target.checked })}
          />
          {tr('加密保存新 Token')}
        </label>
        {!empty && (
          <button
            className="link"
            disabled={working || busy}
            onClick={() =>
              action(async () => {
                const credentials = await api.credential(provider, 'forget')
                change(provider, { value: '', save: false })
                setTest('')
                update({ credentials })
              })
            }
          >
            {tr('立即移除')}
          </button>
        )}
        <button
          className="secondary"
          disabled={working || !canTest}
          onClick={() =>
            action(async () => {
              setTest('pending')
              try {
                setTest(await api.testCredential(provider, draft.value.trim() || undefined))
              } catch (e) {
                setTest('')
                throw e
              }
            })
          }
        >
          {test === 'pending' ? tr('验证中…') : tr('验证 Token')}
        </button>
      </div>
      {test && test !== 'pending' && (
        <p className={test === 'ok' ? 'ready' : 'error'} role="status">
          {test === 'ok' ? tr('验证通过') : providerError(test)}
        </p>
      )}
      <p>{tr('验证会查询 1.2.4.8，可能消耗额度。')}</p>
      <p>
        {draft.save
          ? tr('使用系统安全存储')
          : state === 'saved'
            ? tr('填入新值将替换并删除已保存的 Token，本次退出后失效。')
            : tr('退出后清除')}
      </p>
    </div>
  )
}

export function ProviderSettings(props: Props) {
  const { boot, settings, set, busy, working, install, percent } = props
  const { provider, ptr } = settings
  const nt = boot.next
  const descriptions = {
    offline: tr('IPinfo Lite、DB-IP、ip2region'),
    nexttrace: tr('使用 NextTrace CLI，无需 Token'),
    nextv4: tr('需要个人 API Token'),
    ipip: tr('需要 IPIP.NET 城市 API Token'),
    ipsb: tr('无需 Token'),
  }
  return (
    <section className="services">
      <div className="setting">
        <label htmlFor="location-provider">{tr('IP 数据源')}</label>
        <select
          id="location-provider"
          className="numeric"
          value={provider}
          disabled={working || busy}
          onChange={(e) => set({ ...settings, provider: e.target.value as Provider })}
        >
          <option value="offline">{tr('仅离线数据库')}</option>
          <option value="nexttrace">NextTrace API v3</option>
          <option value="nextv4">NextTrace API v4 · Token</option>
          <option value="ipip">IPIP.NET · Token</option>
          <option value="ipsb">IP.SB</option>
        </select>
      </div>
      <div className="data-info">
        <p>{descriptions[provider]}</p>
        {provider !== 'offline' && (
          <button
            className="link release"
            onClick={() => api.link(provider === 'nexttrace' ? 'nextdata' : provider)}
          >
            {provider === 'nextv4' ? tr('申请 Token') : tr('接口说明')} <ExternalLink size={12} />
          </button>
        )}
        {provider === 'nexttrace' && (
          <>
            <div className="install-actions">
              {nt.ready ? (
                <span className="ready">
                  <Check size={14} />
                  NextTrace {nt.version} {tr('· 已校验')}
                </span>
              ) : (
                <>
                  <button
                    className="secondary"
                    disabled={working || busy || !nt.asset}
                    onClick={() => install('download')}
                  >
                    <Download size={14} />
                    {working ? tr('处理中 ') + percent + '%' : tr('安装 NextTrace')}
                  </button>
                  <button
                    className="link"
                    disabled={working || busy || !nt.asset}
                    onClick={() => install('import')}
                  >
                    <Upload size={13} />
                    {tr('本地导入')}
                  </button>
                </>
              )}
            </div>
            {!nt.asset && <p className="error">{tr('暂不支持当前平台')}</p>}
            <div className="setting">
              <label htmlFor="api-route">{tr('服务线路')}</label>
              <select
                id="api-route"
                className="numeric"
                value={settings.nextRegion}
                disabled={working || busy}
                onChange={(e) =>
                  set({ ...settings, nextRegion: e.target.value as Settings['nextRegion'] })
                }
              >
                <option value="auto">{tr('自动')}</option>
                <option value="cn">{tr('中国大陆 · Sakura')}</option>
              </select>
            </div>
          </>
        )}
        {usesToken(provider) && <TokenField key={provider} {...props} provider={provider} />}
      </div>
      {provider !== 'offline' && <p className="explain">{tr('公网 IP 将发送给所选服务。')}</p>}
      <div className="setting">
        <div>
          <label htmlFor="ptr-mode">{tr('主机名 · PTR')}</label>
        </div>
        <select
          id="ptr-mode"
          className="numeric"
          value={ptr}
          disabled={working || busy}
          onChange={(e) => set({ ...settings, ptr: e.target.value as Settings['ptr'] })}
        >
          <option value="trace">{tr('仅追踪时自动')}</option>
          <option value="all">{tr('追踪、查询和重查')}</option>
          <option value="off">{tr('仅手动')}</option>
        </select>
      </div>
      {busy && <p>{tr('追踪结束后可以更改数据源。')}</p>}
    </section>
  )
}
