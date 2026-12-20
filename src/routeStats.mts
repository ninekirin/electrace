import type { Hop, Run } from './model'

// Use the same sample for the map, header, table and diagnostics.
export function roundView(run: Run | undefined, index: number) {
  const sample = run?.previous?.[index - 1]
  if (!run || !sample) return run
  return {
    ...run,
    ...sample,
    round: index,
    roundStart: sample.at,
    previous: run.previous?.slice(0, index - 1),
    error: undefined,
    started: sample.at || run.started,
    ended: sample.ended ?? run.ended,
  }
}

export function average(times: string[]) {
  const values = times
    .filter((t) => t !== '*')
    .map((t) => Number(t.replace('<', '')))
    .filter(Number.isFinite)
  if (!values.length) return null
  return values.reduce((a, b) => a + b, 0) / values.length
}
export function ms(times: string[]) {
  const value = average(times)
  if (value === null) return '—'
  const upper = times.some((t) => t.startsWith('<'))
  return (upper ? '<' : '') + value.toFixed(value < 1 ? 2 : 1)
}

// Only compare measured values. A Windows "<1" reply gives no exact time.
// An absent hop means the round never sampled it. It isn't a timeout.
export function spread(times: string[]) {
  const replies = times.filter((t) => t !== '*').map(Number)
  if (replies.length < 2 || !replies.every(Number.isFinite)) return null
  const mean = replies.reduce((sum, n) => sum + n, 0) / replies.length
  const variance = replies.reduce((sum, n) => sum + (n - mean) ** 2, 0) / replies.length
  return Math.sqrt(variance)
}

export function hopChange(before: Hop | undefined, after: Hop | undefined) {
  if (!before || !after) return 'unsampled'
  if (!before.ips.length && !after.ips.length) return 'silent'
  if (!before.ips.length) return 'resumed'
  if (!after.ips.length) return 'timeout'
  const common = before.ips.filter((ip) => after.ips.includes(ip))
  if (!common.length) return 'disjoint'
  if (common.length !== before.ips.length || common.length !== after.ips.length) return 'overlap'
  return 'same'
}
export function difference(before: Hop | undefined, after: Hop) {
  const status = hopChange(before, after)
  if (status !== 'same' || !before || [...before.times, ...after.times].some((t) => t.startsWith('<')))
    return { status, delta: null } as const
  const old = average(before.times)
  const current = average(after.times)
  return { status, delta: old === null || current === null ? null : current - old } as const
}
export function compareRounds(before: Hop[], after: Hop[]) {
  const earlier = new Map(before.map((h) => [h.hop, h]))
  const later = new Map(after.map((h) => [h.hop, h]))
  const changes = { resumed: 0, timeout: 0, disjoint: 0, overlap: 0 }
  for (const h of after) {
    const key = hopChange(earlier.get(h.hop), h)
    if (key === 'resumed' || key === 'timeout' || key === 'disjoint' || key === 'overlap') changes[key]++
  }
  const answered = (m: Map<string, Hop>) => [...m.values()].filter((h) => h.ips.length).length
  return { ...changes, earlier, was: answered(earlier), now: answered(later) }
}
