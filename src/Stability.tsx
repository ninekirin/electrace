import { tr } from '../desktop/locale.mjs'
import { visibleHostname } from '../desktop/visible.mjs'
import { compareRounds, spread } from './routeStats.mts'
import { average, ms, type Hop, type Run } from './model'
function Trend({ samples }: { samples: (Hop | undefined)[] }) {
  const means = samples.map((h) => (h ? average(h.times) : null))
  const max = Math.max(0.01, ...means.map((n) => n ?? 0))
  const step = 120 / Math.max(10, samples.length)
  return (
    <svg
      className="trend"
      viewBox="0 0 120 24"
      preserveAspectRatio="none"
      role="img"
      aria-label={tr('各轮平均延迟')}
    >
      {samples.map((h, i) => {
        const height = h && means[i] != null ? Math.max(3, (means[i]! / max) * 22) : 3
        const label = !h ? tr('未采样') : means[i] == null ? tr('超时') : ms(h.times) + ' ms'
        return (
          <rect
            key={i}
            x={i * step}
            width={Math.max(1, step * 0.82)}
            y={23 - height}
            height={height}
            rx={Math.min(1, step / 5)}
            fill={!h ? 'var(--line)' : means[i] == null ? 'var(--warn)' : 'var(--accent)'}
          >
            <title>
              {tr('第 {n} 轮', { n: i + 1 })} · {label}
            </title>
          </rect>
        )
      })}
    </svg>
  )
}
export function Stability({ run }: { run: Run }) {
  const rounds = [...(run.previous || []), run]
  const byHop = new Map<number, Map<number, Hop>>()
  for (const [index, round] of rounds.entries())
    for (const h of round.hops) {
      const number = Number(h.hop)
      const group = byHop.get(number) || new Map<number, Hop>()
      group.set(index, h)
      byHop.set(number, group)
    }
  return (
    <table className="stability">
      <thead>
        <tr>
          <th>{tr('跳数')}</th>
          <th>{tr('应答地址')}</th>
          <th>{tr('应答 / 探测')}</th>
          <th>{tr('超时率')}</th>
          <th>{tr('最近 (ms)')}</th>
          <th>{tr('平均 (ms)')}</th>
          <th>{tr('最快 (ms)')}</th>
          <th>{tr('最慢 (ms)')}</th>
          <th title={tr('按成功应答计算的总体标准差。少于两次或含小于号时不计算。')}>
            {tr('标准差 (ms)')}
          </th>
          <th title={tr('每跳独立缩放，黄色表示该轮超时，灰色表示该轮未采样')}>{tr('逐轮趋势')}</th>
        </tr>
      </thead>
      <tbody>
        {[...byHop]
          .sort(([a], [b]) => a - b)
          .map(([number, map]) => {
            const samples = rounds.map((_, i) => map.get(i))
            const group = [...map.values()]
            const ips = [...new Set(group.flatMap((h) => h.ips))]
            const hostnames = [
              ...new Set(group.flatMap((h) => h.nodes.map(visibleHostname).filter(Boolean))),
            ]
            const times = group.flatMap((h) => h.times)
            const good = times.filter((t) => t !== '*').sort((a, b) => average([a])! - average([b])!)
            const timeouts = times.length - good.length
            const last = samples.at(-1)?.times.at(-1)
            const deviation = spread(times)
            return (
              <tr key={number}>
                <td className="mono">{number.toString().padStart(2, '0')}</td>
                <td title={[...ips, ...hostnames].join('\n')} className="mono">
                  <div className="hop-names">
                    <span>{ips.join(' / ') || tr('无响应')}</span>
                    {!!hostnames.length && <small>{hostnames.join(' / ')}</small>}
                  </div>
                </td>
                <td>
                  {good.length} / {times.length}
                </td>
                <td className={timeouts ? 'miss' : ''}>
                  {times.length ? ((100 * timeouts) / times.length).toFixed(1) + '%' : '—'}
                </td>
                <td>{last === '*' ? tr('超时') : last || '—'}</td>
                <td>{ms(times)}</td>
                <td>{good[0] || '—'}</td>
                <td>{good.at(-1) || '—'}</td>
                <td>{deviation === null ? '—' : deviation.toFixed(2)}</td>
                <td>
                  <Trend samples={samples} />
                </td>
              </tr>
            )
          })}
      </tbody>
    </table>
  )
}

export function PathChanges({ run, choose }: { run: Run; choose: (n: number) => void }) {
  const rounds = [...(run.previous || []), run]
  const changes: number[] = []
  for (let i = 1; i < rounds.length; i++) {
    if (compareRounds(rounds[i - 1].hops, rounds[i].hops).disjoint) changes.push(i + 1)
  }
  const successful = rounds.filter((r) =>
    r.hops.some(
      (h) =>
        h.ips.includes(run.address || '') &&
        h.times.some((t) => t !== '*') &&
        !h.annotations?.some((a) => a.length > 1),
    ),
  ).length
  return (
    <div className="mtr-report">
      <span>
        {tr('采样')} <strong>{rounds.length}</strong> {tr('轮')}
      </span>
      <span>
        {tr('目标有响应')} <strong>{successful}</strong> {tr('轮')}
      </span>
      <span title={tr('相邻两轮同一跳均有应答且 IP 集合没有交集。负载均衡也可能造成变化。')}>
        {tr('应答地址变化')} <strong>{changes.length}</strong> {tr('轮')}
      </span>
      {run.waiting && <span>{tr('等待下一轮')}</span>}
      {changes.length > 0 && !['running', 'resolving'].includes(run.state) && (
        <button className="link" onClick={() => choose(changes.at(-1)!)}>
          {tr('查看最近变化 · 第 {n} 轮', { n: changes.at(-1) })}
        </button>
      )}
    </div>
  )
}
