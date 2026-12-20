import { tr, describe } from '../desktop/locale.mjs'
import type { Check, Run, Config, Diagnosis } from './model'

export function nextAttempt(
  run: Run | undefined,
  issue: Check | undefined,
  windows: boolean,
  nextReady: boolean,
  report?: Diagnosis,
) {
  if (!run?.address || !run.ended || !issue || !['all', 'stars', 'intermittent'].includes(issue.id))
    return
  if (
    !['stopped', 'incomplete', 'finished'].includes(run.state) ||
    report?.checks.some((c) => c.level === 'error')
  )
    return
  const last = run.config
  const engine = windows && last.engine === 'system' ? 'nexttrace' : 'system'
  if (engine === 'nexttrace' && !nextReady) return
  // Never silently clear a binding to make Windows tracert work on IPv4.
  if (windows && engine === 'system' && last.iface && !run.address.includes(':')) return
  const protocol = windows || last.protocol === 'default' ? 'icmp' : 'default'
  const config: Config = {
    ...last,
    engine,
    protocol,
    probes: windows && engine === 'system' ? 3 : 1,
    duration: 0,
    rounds: 1,
  }
  const method = windows
    ? engine === 'nexttrace'
      ? 'NextTrace'
      : 'tracert'
    : protocol === 'icmp'
      ? 'ICMP'
      : 'UDP'
  return {
    config,
    address: run.address,
    label: tr('换用 {method} 重试', { method }),
    title: tr('对 {ip} 追踪一轮，沿用上次出口设置，不修改默认参数。', { ip: run.address }),
  }
}

export function evidence(run: Run | undefined, active: boolean, report?: Diagnosis): Check | undefined {
  if (!run || !active || run.state === 'demo') return
  const noReply = (h: Run['hops'][number]) =>
    !h.ips.length && h.times.length > 0 && h.times.every((t) => t === '*')
  const muted = run.hops.filter(noReply).length
  const tunnel = report?.checks.find((c) => c.id === 'tunnel' && c.level === 'warn')
  if (run.error)
    return {
      id: 'failure',
      level: 'error',
      title: describe(run.error),
      detail: tr('请核对下方的网络和工具状态。'),
    }
  if (
    tunnel &&
    run.hops.length === 1 &&
    run.hops[0].hop === '1' &&
    run.hops[0].ips.includes(run.address || '')
  )
    return {
      id: 'tunnel',
      level: 'warn',
      title: tr('隧道内第 1 跳即显示目标'),
      detail: tr('当前路由经过虚拟接口，可能隐藏了中间路径。此结果不能代表真实物理跳数。'),
    }
  if (!muted) return
  if (muted === run.hops.length && (muted >= 3 || run.ended)) {
    const previous = run.previous || []
    const replying = previous.filter((r) => r.hops.some((h) => h.ips.length > 0)).length
    if (replying)
      return {
        id: 'intermittent',
        level: 'warn',
        title: tr('本轮 {n} 跳均未响应', { n: muted }),
        detail: tr('此前 {total} 轮中有 {reply} 轮收到响应。查看稳定性，区分偶发超时和持续中断。', {
          total: previous.length,
          reply: replying,
        }),
      }
    return {
      id: 'all',
      level: 'warn',
      title: tr('{n} 跳均未响应', { n: muted }) + (tunnel ? ' · ' + tunnel.title : ''),
      detail: tunnel
        ? tr('隧道可能不回传 TTL 超时报文。请检查所选出口和 VPN 配置。')
        : tr('可能是 ICMP 限速、路由器不响应或网络策略限制。请检查出口、探测协议和网关。'),
    }
  }
  const last = run.hops.at(-1)
  const reached =
    last?.ips.includes(run.address || '') &&
    last.times.some((t) => t !== '*') &&
    !last.annotations?.some((a) => a.length > 1)
  if (run.state === 'reached' || (run.state === 'finished' && reached))
    return {
      id: 'partial',
      level: 'info',
      title: tr('已到达目标，途中有 {n} 跳未响应', { n: muted }),
      detail: tr('中间路由器可能限制回复。星号不能直接证明链路断开。'),
    }
  if (run.hops.length >= 3 && run.hops.slice(-3).every(noReply))
    return {
      id: 'stars',
      level: 'warn',
      title: tr('连续 3 跳以上未响应'),
      detail: run.ended
        ? tr('末段未收到回复，尚未确认目标可达。请核对出口、协议和最大跳数。')
        : tr('部分路由器会限制 ICMP 响应。可继续等待，或查看网络诊断和当前出口。'),
    }
}
