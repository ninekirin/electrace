const test = require('node:test')
const assert = require('node:assert/strict')
const { evidence } = require('../src/symptoms.mts')
const address = '1.2.4.8'
const star = (hop) => ({ hop: String(hop), ips: [], times: ['*', '*', '*'] })
const response = (hop) => ({ hop: String(hop), ips: [address], times: ['26.7'] })
const tunnel = {
  checks: [{ id: 'tunnel', level: 'warn', title: '目标路由经过疑似 VPN / TUN 接口 utun14' }],
}
const trace = (...hops) => ({ address, hops, state: 'running' })

test('only a fully silent completed trace triggers the no-reply warning', () => {
  assert.equal(evidence(trace(star(1), star(2)), true, tunnel), undefined)
  const pending = trace(star(1), star(2), star(3))
  assert.equal(evidence(pending, true), undefined)
  const run = { ...pending, ended: 10, state: 'incomplete' }
  assert.equal(evidence(run, true).id, 'all')
  assert.match(evidence(run, true, tunnel).title, /utun14/)
  assert.equal(evidence(run, false, tunnel), undefined)
  assert.equal(evidence({ ...run, state: 'demo' }, true), undefined)
  assert.equal(evidence({ ...run, error: '未安装工具' }, true, tunnel).id, 'failure')
})
test('intermediate silence, later timeouts and a tunnel response are separate findings', () => {
  assert.equal(evidence({ ...trace(star(1), response(2)), state: 'reached' }, true), undefined)
  assert.equal(
    evidence({ ...trace(response(1), star(2), star(3), star(4)), ended: 10 }, true),
    undefined,
  )
  assert.equal(evidence(trace(response(1)), true, tunnel).id, 'tunnel')
  assert.equal(evidence(trace(response(4)), true, tunnel), undefined)
  assert.equal(evidence(trace(response(1)), true), undefined)
})

test('MTR reports intermittent silence and a timed finish preserves a successful last sample', () => {
  const current = { ...trace(star(1), star(2), star(3)), state: 'finished', ended: 100 }
  const before = [trace(star(1)), trace(response(1)), trace(star(1), response(2))]
  const check = evidence({ ...current, previous: before }, true, tunnel)
  assert.equal(check.id, 'intermittent')
  assert.match(check.detail, /3 轮中有 2 轮/)
  assert.equal(evidence({ ...current, hops: [star(1), response(2)] }, true), undefined)
  assert.equal(evidence({ ...current, previous: [trace(star(1))] }, true).id, 'all')
})

test('alternate attempts stay on the same target and binding, and never chain into another monitor', () => {
  const { nextAttempt } = require('../src/symptoms.mts')
  const config = Object.freeze({
    engine: 'system',
    protocol: 'default',
    family: 'auto',
    duration: 60,
    rounds: 3,
    probes: 3,
    iface: 'en0',
    maxHops: 20,
    timeout: 2,
  })
  const run = {
    ...trace(star(1), star(2), star(3)),
    host: 'dns.example',
    config,
    ended: 500,
    state: 'finished',
  }
  const issue = evidence(run, true)
  const retry = nextAttempt(run, issue, false, false)
  assert.equal(retry.address, address)
  assert.deepEqual(retry.config, { ...config, protocol: 'icmp', duration: 0, rounds: 1, probes: 1 })
  assert.equal(
    nextAttempt({ ...run, config: retry.config }, issue, false, true).config.protocol,
    'default',
  )
  for (const [change, symptom] of [
    [{ ended: 0 }, issue],
    [{ state: 'reached' }, issue],
    [{ address: undefined }, issue],
    [{}, { id: 'partial' }],
    [{}, { id: 'tunnel' }],
  ]) {
    assert.equal(nextAttempt({ ...run, ...change }, symptom, false, true), undefined)
  }
  assert.equal(
    nextAttempt(run, issue, false, true, { checks: [{ id: 'network', level: 'error' }] }),
    undefined,
  )
  assert.equal(nextAttempt(run, issue, true, false), undefined)
  const win = { ...run, config: { ...config, protocol: 'icmp', iface: '' } }
  const next = nextAttempt(win, issue, true, true)
  assert.equal(next.config.engine, 'nexttrace')
  assert.equal(next.config.protocol, 'icmp')
  const regular = nextAttempt({ ...run, config: next.config }, issue, true, true)
  assert.equal(regular.config.probes, 3)
  assert.equal(regular.config.engine, 'system')
  assert.equal(
    nextAttempt({ ...run, config: { ...next.config, iface: 'LAN' } }, issue, true, true),
    undefined,
  )
  const v6 = nextAttempt(
    { ...run, address: '::1', config: { ...next.config, iface: 'LAN' } },
    issue,
    true,
    true,
  )
  assert.equal(v6.config.iface, 'LAN')
})
