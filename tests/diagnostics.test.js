const test = require('node:test')
const assert = require('node:assert/strict')
const { interfaces, assess, linuxRoute, macRoute, toolHelp } = require('../desktop/diagnostics')
const { options, commandFor } = require('../trace')
const { nextArgs, rawParser, NextTrace } = require('../desktop/nexttrace')
const { templates, render, overlay, preview } = require('../desktop/templates')
const { Geo } = require('../desktop/geo')
const { RegionIndex } = require('../desktop/region')
const fs = require('node:fs')
const { join } = require('node:path')
const os = require('node:os')
const adapters = interfaces({
  en0: [{ address: '192.168.1.5', internal: false }],
  lo0: [{ address: '127.0.0.1', internal: true }],
  utun0: [{ address: 'fe80::1%utun0', internal: false }],
  utun14: [{ address: '198.18.0.1', internal: false }],
})
const base = { name: 'en0', gateway: '192.168.1.1' }
const target = { name: 'utun14', gateway: '198.18.0.1' }
const check = (changes = {}) =>
  assess({
    adapters,
    base,
    target,
    ip: '1.2.4.8',
    online: true,
    dnsState: 'literal',
    tool: { file: '/usr/sbin/traceroute', status: 'ready' },
    ...changes,
  })

test('distinguishes an installed tunnel from a selected tunnel', () => {
  assert.deepEqual(
    adapters.map((i) => i.name),
    ['en0', 'utun14'],
  )
  assert.equal(check().find((c) => c.id === 'tunnel').level, 'warn')
  assert.equal(check({ target: base }).find((c) => c.id === 'tunnel').level, 'info')
  assert.equal(check({ iface: 'en0' }).find((c) => c.id === 'binding').level, 'warn')
  assert.equal(check({ iface: 'old0' }).find((c) => c.id === 'interface').level, 'error')
})
test('route absence, uncertain inspection, loopback and offline are distinct', () => {
  assert.equal(check({ base: null }).find((c) => c.id === 'default').level, 'warn')
  assert.equal(check({ target: null }).find((c) => c.id === 'route').level, 'error')
  assert.equal(check({ base: undefined }).find((c) => c.id === 'default').level, 'info')
  assert.equal(
    check({ ip: '', target: null }).find((c) => c.id === 'route'),
    undefined,
  )
  assert.match(
    check({ ip: '', target: null, base: target }).find((c) => c.id === 'tunnel').title,
    /默认路由/,
  )
  assert.equal(
    check({ ip: '::1', base: null, target: null, online: false, adapters: [] }).filter(
      (c) => c.level === 'error',
    ).length,
    0,
  )
  assert.equal(check({ online: false }).find((c) => c.id === 'network').level, 'error')
  assert.equal(check({ adapters: [] }).find((c) => c.id === 'network').level, 'error')
  assert.equal(check({ dnsState: 'failed' }).find((c) => c.id === 'dns').level, 'error')
  assert.equal(
    check({ dnsState: 'resolved', ip: '198.18.22.1' }).find((c) => c.id === 'fake').level,
    'warn',
  )
  assert(!check({ ip: '198.18.22.1' }).find((c) => c.id === 'fake'))
})
test('understands routing socket and iproute2 output', () => {
  assert.deepEqual(macRoute('  gateway: 198.18.0.1\n interface: utun14\n flags: <UP>'), target)
  assert.deepEqual(
    linuxRoute('[{"dev":"eth0","metric":20},{"dev":"en0","gateway":"192.168.1.1","metric":5}]'),
    base,
  )
  assert.equal(linuxRoute('[]'), null)
  assert.match(toolHelp('linux', 'system', 'missing'), /apt install traceroute/)
  assert.match(toolHelp('darwin', 'nexttrace', 'denied'), /执行权限/)
})
test('interface and protocol choices respect each backend', () => {
  assert.deepEqual(commandFor('192.0.2.1', { iface: 'en0', probes: 1 }, 'darwin').args.slice(0, 3), [
    '-i',
    'en0',
    '-n',
  ])
  assert.equal(commandFor('::1', { iface: 'en0' }, 'darwin', '2001:db8::2').args[0], '-s')
  assert.ok(commandFor('::1', { iface: 'eth0' }, 'linux').args.includes('-i'))
  assert.throws(() => commandFor('192.0.2.1', { iface: 'Ethernet' }, 'win32'), /不支持/)
  assert.ok(commandFor('::1', { iface: 'Ethernet' }, 'win32', '::1').args.includes('-S'))
  assert.equal(options({ probes: 1 }, 'win32').probes, 3)
  for (const invalid of [
    { duration: Infinity },
    { duration: 59 },
    { probes: 0 },
    { probes: 500 },
    { iface: '-n' },
    { engine: 'shell' },
  ])
    assert.throws(() => options(invalid))
  const args = nextArgs(
    '127.0.0.1',
    options({ engine: 'nexttrace', probes: 1, iface: 'Ethernet' }, 'win32'),
    'win32',
  )
  assert.equal(args[args.indexOf('--icmp-mode') + 1], '1')
  for (const disallowed of ['--tcp', '--udp', '--init', '--tos']) assert(!args.includes(disallowed))
  assert.ok(args.includes('disable-geoip') && args.includes('-M') && args.includes('-n'))
  assert.equal(args[args.indexOf('--dev') + 1], 'Ethernet')
})
test('NextTrace machine output groups per TTL and preserves timeouts and alternate IPs', () => {
  const result = []
  const parser = rawParser(3, (r) => result.push(r))
  for (const line of [
    'NextTrace v1.7.7',
    '1|*||||||',
    '2|1.2.4.8||36.89||网络故障|||||0.0000|0.0000',
    '2|*||||||',
    '2|1.2.4.9||39.23||',
    '3|::1||0.28||RFC4291|||||0.0000|0.0000',
  ])
    parser.feed(line)
  parser.finish()
  assert.equal(result.length, 3)
  assert.deepEqual(result[0], { hop: '2', ips: ['1.2.4.8', '1.2.4.9'], times: ['36.89', '*', '39.23'] })
  assert.deepEqual(result[1].times, ['*'])
  assert.deepEqual(result[2].ips, ['::1'])
})
test('installer rejects unsupported or damaged files before writing', async (t) => {
  const folder = fs.mkdtempSync(join(os.tmpdir(), 'electrace-test-'))
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }))
  const engine = new NextTrace(folder)
  await assert.rejects(engine.install({ file: __filename }))
  await assert.rejects(engine.install({ fetch: async () => new Response('broken') }))
  assert.equal((await engine.status()).ready, false)
  assert(!fs.existsSync(engine.file))
})
test('OpenTrace style templates use own nested fields only and preserve fallback values', () => {
  const row = { subdivisions: [{ names: { en: 'Beijing' } }], asn: 'AS24151', lat: 39.9, lon: 116.4 }
  assert.equal(render('{.subdivisions.0.names.en}', row), 'Beijing')
  assert.equal(render('{.constructor}', row), '')
  const sample = preview({ ...row, 城市: '北京', binary: Buffer.alloc(32) }, { address: '{.城市}' })
  assert.equal(sample.values.address, '北京')
  assert.ok(sample.paths.some((p) => p.path === '{.subdivisions.0.names.en}' && p.sample === 'Beijing'))
  assert(!sample.paths.some((p) => p.path.includes('binary')))
  assert.equal(preview({ many: Array(200).fill(1) }).paths.length, 128)
  const node = { ip: '1.2.4.8', org: 'unchanged', asn: 1, block: 'old' }
  overlay(
    node,
    row,
    templates({ asn: '{.asn}', address: '{.subdivisions.0.names.en}', lat: '{.lat}', lon: '{.lon}' }),
  )
  assert.equal(node.addressLabel, 'Beijing')
  assert.equal(node.org, undefined)
  assert.equal(node.asnSource, '自定义模板')
  assert.equal(node.asn, 24151)
  assert.equal(node.block, undefined)
  assert.equal(node.lon, 116.4)
})
test(
  'both offline databases and MMDB import work without any network requests',
  { skip: !fs.existsSync('data/ip2region_v6.xdb') },
  async (t) => {
    const temp = fs.mkdtempSync(join(os.tmpdir(), 'electrace-geo-test-'))
    t.after(() => fs.rmSync(temp, { recursive: true, force: true }))
    const geo = await new Geo('data', temp).load()
    const node = geo.lookup('1.2.4.8')
    assert.equal(node.alternative.city, '北京市')
    assert.equal(node.asn, 24151)
    assert.equal(node.conflict, undefined)
    assert.equal(geo.lookup('2400:3200::1').alternative.code, 'CN')
    await assert.rejects(geo.install('city', 'data/asn.mmdb'), /City/)
    assert.equal(geo.custom.city, false)
    await geo.install('overlay', 'data/asn.mmdb')
    assert.equal(geo.preview('1.2.4.8').values.asn, '24151')
    assert.throws(() => geo.preview('localhost'))
    assert.throws(() => geo.preview('127.0.0.1'))
    geo.templates = templates({ address: 'AS{.autonomous_system_number}' })
    assert.equal(geo.lookup('1.2.4.8').addressLabel, 'AS24151')
    await geo.install('overlay')
    assert.equal(geo.lookup('1.2.4.8').addressLabel, undefined)
  },
)
test(
  'XDB v3 accepts the last bucket and rejects corrupt or mismatched replacements',
  { skip: !fs.existsSync('data/ip2region_v6.xdb') },
  async (t) => {
    const temp = fs.mkdtempSync(join(os.tmpdir(), 'electrace-xdb-test-'))
    t.after(() => fs.rmSync(temp, { recursive: true, force: true }))
    const geo = new Geo('data', temp)
    for (const [v, ip] of [
      [4, '255.255.255.255'],
      [6, 'ffff:ffff:ffff:ffff:ffff:ffff:ffff:ffff'],
    ]) {
      const key = 'v' + v
      const file = 'data/ip2region_' + key + '.xdb'
      await geo.install(key, file)
      assert.equal(geo.index[v].get(ip).country, 'Reserved')
      assert(geo.custom[key])
      await assert.rejects(geo.install(key, 'data/asn.mmdb'), /XDB/)
      await assert.rejects(geo.install(v === 4 ? 'v6' : 'v4', file), /版本不匹配/)
      const content = fs.readFileSync(file)
      assert.throws(() => new RegionIndex(content.subarray(0, -1)), /不完整/)
      content.writeUInt32LE(content.length + 1, 260)
      assert.throws(() => new RegionIndex(content), /损坏/)
      await geo.install(key)
      assert(!geo.custom[key])
      assert(!fs.existsSync(join(temp, key + '.xdb')))
    }
  },
)
