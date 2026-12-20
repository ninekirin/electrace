import { tr } from '../desktop/locale.mjs'
import type { NodeInfo, Provider, TokenProvider } from './model'
export function providerName(provider: Provider = 'offline') {
  return {
    offline: tr('离线数据库'),
    nexttrace: 'NextTrace API v3',
    nextv4: 'NextTrace API v4',
    ipip: 'IPIP.NET',
    ipsb: 'IP.SB',
  }[provider]
}
export function usesToken(provider: Provider): provider is TokenProvider {
  return provider === 'ipip' || provider === 'nextv4'
}
export function providerError(error: string) {
  const errors: Record<string, string> = {
    token: tr('请在数据源设置中填写 Token'),
    auth: tr('Token 无效或接口未授权'),
    rejected: tr('接口拒绝了请求，请检查授权和余额'),
    locked: tr('无法解锁已保存的 Token'),
    network: tr('服务不可用，请检查网络和代理'),
    invalid: tr('服务返回的数据无效'),
    empty: tr('此地址暂无结果'),
    timeout: tr('查询超时'),
    quota: tr('请求过于频繁或额度已用完'),
    install: tr('请在数据源设置中安装 NextTrace'),
    cancelled: tr('已取消查询'),
  }
  return errors[error] || tr('查询失败')
}
export function ptrLabel(state: NodeInfo['ptrState']) {
  return (
    state &&
    {
      local: tr('本机'),
      ok: tr('反向 DNS'),
      pending: tr('正在查询主机名…'),
      missing: tr('没有 PTR 记录'),
      private: tr('特殊地址不查询'),
      timeout: tr('DNS 查询超时'),
      error: tr('反向 DNS 查询失败'),
      cancelled: tr('已取消查询'),
    }[state]
  )
}
