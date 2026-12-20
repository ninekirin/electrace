const { test } = require('node:test')
const assert = require('node:assert/strict')
const {
  hopChange,
  compareRounds,
  difference,
  spread,
  average,
  ms,
  roundView,
} = require('../src/routeStats.mts')
const h = (hop, ips = [], times = ['*']) => ({ hop: String(hop), ips, times })
const a = '192.0.2.1',
  b = '192.0.2.2',
  c = '192.0.2.3'
test('hop comparison treats missing samples and timeouts separately from address changes', () => {
  const before = [h(1), h(2, [a]), h(3, [a, b]), h(4, [b]), h(5)]
  const after = [h(1, [a]), h(2), h(3, [a, c]), h(4, [c]), h(6, [a])]
  const { earlier, ...counts } = compareRounds(before, after)
  assert.equal(earlier.size, 5)
  assert.deepEqual(counts, { resumed: 1, timeout: 1, disjoint: 1, overlap: 1, now: 4, was: 3 })
  assert.equal(hopChange(h(1), h(1)), 'silent')
  assert.equal(hopChange(h(1), undefined), 'unsampled')
  assert.equal(hopChange(undefined, h(1)), 'unsampled')
})
test('only identical IP sets with exact timings produce mean latency differences', () => {
  const first = h(1, [a, b], ['2', '*', '8'])
  const second = h(1, [b, a], ['4', '6', '11'])
  assert.deepEqual(difference(first, second), { status: 'same', delta: 2 })
  for (const other of [
    h(1, [b, a], ['<1']),
    h(1, [c], ['9']),
    h(1, [a], ['9']),
    h(1),
    h(1, [b, a], ['*']),
  ]) {
    assert.equal(difference(first, other).delta, null)
  }
})
test('RTT statistics ignore timeouts and keep bounds on inexact values', () => {
  assert.equal(average(['*']), null)
  assert.equal(ms(['<1', '3']), '<2.0')
  assert.equal(spread(['2', '*', '4']), 1)
  assert.equal(spread(['2', '2']), 0)
  for (const times of [[], ['*'], ['5', '*'], ['<1', '3'], ['!N', '2']])
    assert.equal(spread(times), null)
})
test('a selected MTR sample and the latest round have separate timing, replies and findings', () => {
  const previous = [
    { hops: [h(1, [b])], at: 1, ended: 3, state: 'reached' },
    { hops: [h(1, [a])], at: 5, ended: 7, state: 'reached' },
  ]
  const run = {
    round: 3,
    previous,
    hops: [h(1)],
    started: 1,
    ended: 11,
    state: 'failed',
    error: 'latest',
  }
  const view = roundView(run, 2)
  assert.equal(view.started, 5)
  assert.equal(view.ended, 7)
  assert.equal(view.error, undefined)
  assert.equal(view.state, 'reached')
  assert.deepEqual(view.hops[0].ips, [a])
  assert.equal(view.previous.length, 1)
  assert.equal(run.previous.length, 2)
  assert.equal(roundView(run, 0), run)
  assert.equal(roundView(run, 3), run)
})
