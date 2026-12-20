const test = require('node:test')
const assert = require('node:assert/strict')
const { existsSync } = require('node:fs')
const { EventEmitter } = require('node:events')
const { PassThrough } = require('node:stream')
const { targetName, parse, canonical, options, commandFor } = require('../trace')
const { TraceRunner, resolveTarget, decoded } = require('../desktop/runner')
const { Geo, scope, networkBlock } = require('../desktop/geo')

test('normalizes internationalized names and IPv6, rejects non-target input', () => {
  assert.equal(targetName('例子.测试'), 'xn--fsqu00a.xn--0zwm56d')
  assert.equal(targetName(' Host.EXAMPLE. '), 'host.example')
  assert.equal(targetName('2001:0DB8:0:0:0:0:0:F'), '2001:db8::f')
  for (const raw of [
    '127.1',
    '127.0.0.1:80',
    '--help',
    '2130706433',
    '0x7f000001',
    '1234.0.0.1',
    '1.2.3.4/32',
    'foo bar',
    'a&b',
    '192.0.2.1,192.0.2.2',
    '[::1]',
    '::1%em0',
    '@test',
    '\nfoo\nbar',
    'a'.repeat(64) + '.net',
    'a..b',
    undefined,
    [],
    {},
  ]) {
    assert.equal(targetName(raw), '', String(raw))
  }
})
test('one IP per trace and bounded, separate OS arguments', () => {
  assert.deepEqual(commandFor('::1', { protocol: 'icmp' }, 'darwin'), {
    file: '/usr/sbin/traceroute6',
    args: ['-I', '-n', '-m', '30', '-q', '3', '-w', '2', '::1'],
  })
  assert.equal(commandFor('192.0.2.5', {}, 'darwin').file, '/usr/sbin/traceroute')
  assert.deepEqual(commandFor('192.0.2.5', { maxHops: 18, timeout: 3 }, 'linux').args, [
    '-4',
    '-n',
    '-m',
    '18',
    '-q',
    '3',
    '-w',
    '3',
    '192.0.2.5',
  ])
  const win = commandFor('::1', { timeout: 1 }, 'win32')
  assert.match(win.file, /System32\\tracert\.exe$/)
  assert.deepEqual(win.args, ['-6', '-d', '-h', '30', '-w', '1000', '::1'])
  assert.throws(() => commandFor('--help', {}, 'linux'))
  for (const config of [
    { timeout: 0 },
    { timeout: 1.2 },
    { timeout: '4' },
    { maxHops: 65 },
    { maxHops: 0 },
    { protocol: 'other' },
    { family: '-n' },
    { rounds: 100 },
  ])
    assert.throws(() => options(config))
})
test('recognizes IPv6, multipath, timeouts, annotations and localized units', () => {
  assert.deepEqual(parse('  3  2001:0db8::1  1,42 ms  *  2001:db8::2 2.56 ms !H'), {
    hop: '3',
    ips: ['2001:db8::1', '2001:db8::2'],
    times: ['1.42', '*', '2.56'],
    annotations: ['!H'],
  })
  assert.deepEqual(parse('  1  <1 毫秒  1 ms  21 мс  fe80::1%9').times, ['<1', '1', '21'])
  assert.equal(canonical('fe80::1%en0'), 'fe80::1')
  assert.equal(parse('Tracing route to 192.0.2.1'), undefined)
  assert.equal(parse('  30 hops max, 60 byte packets'), undefined)
  assert.equal(parse('  1 * * * Request timed out.').ips.length, 0)
})
test('local and special addresses do not acquire a misleading public location', () => {
  const geo = new Geo()
  geo.city = geo.asn = { get: () => assert.fail('unexpected lookup') }
  for (const ip of [
    '127.0.0.1',
    '192.168.1.1',
    '10.0.0.1',
    '172.31.0.1',
    '169.254.1.2',
    '100.64.0.1',
    '::1',
    'fe80::1',
    'fd00::1',
    '::ffff:10.0.0.1',
    '198.18.1.2',
    '2001:db8::1',
  ]) {
    const node = geo.lookup(ip)
    assert.ok(node.scope, ip)
    assert(!node.geoError && !node.asnError)
  }
  assert.equal(scope('1.1.1.1'), '')
  assert.equal(networkBlock('2001:db8:ffff:ffff::1', 37), '2001:db8:f800::/37')
  assert.equal(networkBlock('1.2.3.4', 0), '0.0.0.0/0')
})
test('offline query has useful errors for unavailable database and input mistakes', () => {
  const geo = new Geo()
  for (const val of ['abc', 'AS0', 'AS4294967296', '1.1.1', '', null, 'AS13335'])
    assert(geo.query(val).error)
  assert.deepEqual(geo.query('9.8.7.6'), { type: 'ip', node: { ip: '9.8.7.6' } })
  assert.deepEqual(geo.query('8.8.8.8').node, { ip: '8.8.8.8' })
})
test('old records display only the active location with no other database or warning fields', () => {
  const { visibleNode, nodePlace } = require('../desktop/visible.mjs')
  const legacy = {
    ip: '1.2.4.8',
    city: 'Other',
    citySource: 'DB-IP',
    country: 'US',
    code: 'US',
    lat: 39,
    lon: 116,
    alternative: { country: '中国', city: '北京市', code: 'CN' },
    conflict: '不同',
    ipinfo: { country: 'Another', asn: 333 },
    dbAsn: { asn: 111 },
    offlineAsn: { asn: 222 },
    asn: 24151,
    asnSource: 'IPinfo Lite',
  }
  const local = visibleNode(legacy, 'ip2region')
  assert.equal(nodePlace(local), '中国 · 北京市')
  assert.equal(local.citySource, 'ip2region')
  assert.equal(local.lat, undefined)
  const other = visibleNode(legacy, 'city')
  assert.equal(nodePlace(other), 'US · Other')
  assert.equal(other.lat, 39)
  for (const value of [local, other]) {
    assert.equal(value.asn, 24151)
    for (const key of ['conflict', 'alternative', 'dbAsn', 'offlineAsn', 'ipinfo'])
      assert.ok(!(key in value))
  }
  const result = visibleNode({ ...legacy, online: { source: 'IPIP.NET', label: 'Example' } })
  assert.equal(nodePlace(result), 'Example')
  assert.equal(result.asn, undefined)
  assert.equal(result.city, undefined)
  assert.equal(result.lat, undefined)
  assert.equal(legacy.conflict, '不同')
})
test('rechecking all MTR rounds preserves snapshots and only looks up each address once', () => {
  const geo = new Geo()
  const calls = []
  geo.lookup = (ip) => {
    calls.push(ip)
    return { ip, city: 'updated' }
  }
  const hop = {
    hop: '1',
    ips: ['1.2.4.8'],
    times: ['10.3'],
    nodes: [{ ip: '1.2.4.8', city: 'original' }],
  }
  const run = { address: '1.2.4.8', hops: [hop], previous: [{ hops: [hop], state: 'reached' }] }
  const snapshot = structuredClone(run)
  const current = geo.relocalize(run)
  assert.deepEqual(run, snapshot)
  assert.deepEqual(calls, ['1.2.4.8'])
  assert.equal(current.destination.city, 'updated')
  assert.equal(current.previous[0].hops[0].nodes[0].city, 'updated')
  assert.deepEqual(current.hops[0].times, ['10.3'])
})
test(
  'DB-IP fixture round trips through real MMDB and derived index',
  { skip: !existsSync('data/networks.json') },
  async () => {
    const geo = await new Geo().load()
    assert.ok(Object.values(geo.status).every(Boolean))
    const node = geo.lookup('8.8.8.8')
    assert.equal(node.asn, 15169)
    assert.equal(node.code, 'US')
    assert.ok(Number.isFinite(node.lon) && Number.isFinite(node.lat))
    assert.equal(geo.lookup('2606:4700:4700::1111').asn, 13335)
    const result = geo.query('as 13335')
    assert.equal(result.org, geo.lookup('1.1.1.1').org)
    assert(result.v4 > 0 && result.v6 > 0)
  },
)
test('automatic resolution requests IPv4 first and accepts IPv6-only answers', async () => {
  const signal = new AbortController().signal
  const address = await resolveTarget('ipv6.test', 'auto', signal, async (host, opts) => {
    assert.equal(opts.order, 'ipv4first')
    assert.equal(opts.family, 0)
    return [{ address: '2001:db8:0:0::1', family: 6 }]
  })
  assert.equal(address, '2001:db8::1')
  await assert.rejects(resolveTarget('::1', '4', signal), /不匹配/)
})
test('cancellation during DNS never launches a child or waits for DNS', async () => {
  const runner = new TraceRunner(new Geo(), {
    resolve: () => new Promise(() => {}),
    launch: () => assert.fail(),
  })
  const first = runner.start({ host: 'localhost' }, () => {})
  await assert.rejects(
    runner.start({ host: 'localhost' }, () => {}),
    /进行/,
  )
  runner.stop()
  assert.equal((await first).state, 'stopped')
  assert.equal(runner.controller, null)
})
function fakeProcess(body, code = 0) {
  const child = Object.assign(new EventEmitter(), {
    stdout: new PassThrough(),
    stderr: new PassThrough(),
  })
  child.kill = () => {
    setImmediate(() => child.emit('close', null))
    return true
  }
  setImmediate(() => {
    child.stdout.end(body)
    child.stderr.end()
    if (code !== null) setImmediate(() => child.emit('close', code))
  })
  return child
}
test('emits every hop once and retains the command output', async () => {
  const runner = new TraceRunner(new Geo(), {
    launch: (file, args, opts) => {
      assert.equal(opts.shell, false)
      assert.equal(args.at(-1), '127.0.0.1')
      return fakeProcess(' 1 * * *\r\n 2 127.0.0.1 0.1 ms 0.2 ms *\n')
    },
  })
  const stages = []
  const run = await runner.start({ host: '127.0.0.1' }, (snapshot) =>
    stages.push(snapshot.state + snapshot.hops.length),
  )
  assert.deepEqual(stages, ['resolving0', 'running0', 'running1', 'running2'])
  assert.equal(run.state, 'reached')
  assert.equal(run.lines.length, 2)
  assert.equal(run.hops.at(-1).nodes[0].scope, '本机回环')
})
test('trace completion requires a real reply and handles system errors', async () => {
  for (const [output, code, state] of [
    [' 1 * * *', 0, 'incomplete'],
    [' 1 127.0.0.1 0.1 ms !H', 0, 'incomplete'],
    ['error', 1, 'failed'],
    ['unknown output', 0, 'failed'],
  ]) {
    const runner = new TraceRunner(new Geo(), { launch: () => fakeProcess(output, code) })
    const result = await runner.start({ host: '127.0.0.1' }, () => {})
    assert.equal(result.state, state)
  }
  const runner = new TraceRunner(new Geo(), {
    platform: 'linux',
    launch: () => {
      throw Object.assign(Error(), { code: 'ENOENT' })
    },
  })
  assert.match((await runner.start({ host: '::1' }, () => {})).error, /安装 traceroute/)
})
test('stopping after a hop retains partial data', async () => {
  const runner = new TraceRunner(new Geo(), { launch: () => fakeProcess(' 1 * * *\n', null) })
  const result = await runner.start({ host: '::1' }, (r) => {
    if (r.hops.length) runner.stop()
  })
  assert.equal(result.state, 'stopped')
  assert.equal(result.hops.length, 1)
  assert.equal(runner.controller, null)
})
test('Windows OEM text is decoded across split multibyte writes and permissions get actionable errors', async () => {
  const input = new PassThrough()
  const parts = []
  const output = decoded(input, 'gb18030')
  input.write(Buffer.from('bedcbe', 'hex'))
  input.end(Buffer.from('f8b7c3ceca', 'hex'))
  for await (const part of output) parts.push(part)
  assert.equal(Buffer.concat(parts).toString(), '拒绝访问')
  for (const message of ['拒绝访问', 'socket: Operation not permitted', 'you must be root']) {
    const runner = new TraceRunner(new Geo(), { launch: () => fakeProcess(message + '\n', 0) })
    const result = await runner.start({ host: '::1' }, () => {})
    assert.equal(result.state, 'failed')
    assert.match(result.error, /权限不足/)
  }
})

test('online requests suppress pending local fields and keep successful PTR results', () => {
  const { visibleNode } = require('../desktop/visible.mjs')
  const input = {
    ip: '1.2.4.8',
    city: 'Example',
    hostname: 'hidden.example',
    localHostname: 'hidden.example',
    asn: 64512,
    onlinePending: true,
  }
  assert.deepEqual(visibleNode(input), { ip: input.ip, onlinePending: true })
  const resolved = visibleNode({
    ...input,
    hostname: 'ptr.example',
    ptrState: 'ok',
    ptr: ['ptr.example'],
  })
  assert.equal(resolved.hostname, 'ptr.example')
  assert.equal(resolved.localHostname, undefined)
})
test('incomplete custom City or ASN records never acquire details from another source', () => {
  const { overlay, templates } = require('../desktop/templates')
  const { visibleNode } = require('../desktop/visible.mjs')
  const geo = new Geo()
  const address = '1.2.4.8'
  const location = { latitude: 10, longitude: 15 }
  geo.custom.city = true
  geo.city = { get: () => ({ city: { names: { en: 'Example' } }, location }) }
  geo.ipinfo = {
    metadata: { ipVersion: 6 },
    get: () => ({ country: 'Other', country_code: 'CN', asn: 'AS64501', as_name: 'Old org' }),
  }
  const cached = geo.lookup(address)
  assert.equal(cached.city, 'Example')
  assert.equal(cached.citySource, '自定义 City')
  assert.ok(!cached.country)
  assert.equal(visibleNode(cached).lat, 10)
  overlay(cached, { autonomous_system_number: 64501 }, templates())
  assert.equal(cached.asn, 64501)
  assert.ok(!cached.block && !cached.org)
  geo.city = { get: () => ({ location }) }
  const result = geo.lookup(address)
  assert.equal(result.country, 'Other')
  assert.equal(result.lat, undefined)
  assert.equal(
    visibleNode({ ...result, lat: 10, lon: 15, coordinateSource: '自定义 City' }).lat,
    undefined,
  )
})

test('origin is resolved before probes and is excluded from trace counts and exports', async () => {
  const order = []
  const runner = new TraceRunner(new Geo(), {
    origin: async () => {
      order.push('origin')
      return { city: 'StartFixture', ip: '', lat: 30, lon: 110 }
    },
    launch: () => {
      order.push('probe')
      return fakeProcess(' 1 1.2.4.8 2 ms\n')
    },
  })
  const run = await runner.start({ host: '1.2.4.8' }, () => {}, {})
  assert.deepEqual(order, ['origin', 'probe'])
  assert.equal(run.hops.length, 1)
  assert.equal(run.origin.city, 'StartFixture')
  for (const type of ['json', 'txt', 'csv'])
    assert.doesNotMatch(require('../desktop/export').report(run, type), /StartFixture/)
})

test('trace links contribute only their validated host to the target', () => {
  for (const [input, expected] of [
    ['http://baidu.com/', 'baidu.com'],
    ['[http://baidu.com/](http://baidu.com/)', 'baidu.com'],
    ['wss://123.11.22.33/12/123431/123', '123.11.22.33'],
    ['https://User:secret@Example.COM:443/login?token=secret#value', 'example.com'],
    ['ws://[2001:db8::a]:123/api', '2001:db8::a'],
    ['https://例子.测试/文档', 'xn--fsqu00a.xn--0zwm56d'],
    ['https://example.net/' + 'a'.repeat(5000), 'example.net'],
  ])
    assert.equal(targetName(input), expected, input)
  for (const input of [
    'https:///missing',
    'file:///tmp/test',
    'https://127.1/',
    'ws://127.0.0.1:65536',
    'https://0x7f000001/a',
    'https://--help/',
    'https://evil.test\\@host.test/',
    'http://a b/',
  ])
    assert.equal(targetName(input), '')
})

test('late origin is included when probes have already begun', async () => {
  const events = []
  const runner = new TraceRunner(new Geo(), {
    origin: async () => {
      await new Promise((resolve) => setTimeout(resolve, 950))
      events.push('origin')
      return { ip: '', city: 'Sample', lat: 32, lon: 118 }
    },
    launch: () => {
      events.push('probe')
      return fakeProcess(' 1 1.2.4.8 2 ms\n')
    },
  })
  const result = await runner.start({ host: '1.2.4.8' }, () => {})
  assert.deepEqual(events, ['probe', 'origin'])
  assert.equal(result.origin.city, 'Sample')
  assert.equal(result.state, 'reached')
})
