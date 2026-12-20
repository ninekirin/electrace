const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const { existsSync } = require('node:fs')
const { join } = require('node:path')
const { tmpdir } = require('node:os')
const { CredentialStore, tokenValue } = require('../desktop/credentials')
const { mapPayload } = require('../desktop/apple')
const { setLanguage, getLanguage, describe, tr } = require('../desktop/locale.mjs')
const en = require('../desktop/locales/en.json')
const tw = require('../desktop/locales/zh-TW.json')
const { History, preferences } = require('../desktop/history')
const { Geo } = require('../desktop/geo')
const { report } = require('../desktop/export')
const { parse } = require('csv-parse/sync')
const { assess } = require('../desktop/diagnostics')
const { evidence } = require('../src/symptoms.mts')

async function temp(t) {
  const dir = await fs.mkdtemp(join(tmpdir(), 'electrace-integrations-'))
  t.after(() => fs.rm(dir, { recursive: true, force: true }))
  return dir
}
test('session credentials are separate from preferences, isolated by service and discarded on restart', async (t) => {
  const folder = await temp(t)
  const key = 'session-test-value'
  const store = new CredentialStore(folder)
  assert.deepEqual(await store.status(), { ipip: 'empty', nextv4: 'empty' })
  assert.deepEqual(await store.change('ipip', 'session', key), { ipip: 'session', nextv4: 'empty' })
  assert.deepEqual(await fs.readdir(folder), [])
  assert.equal(await store.read('ipip'), key)
  assert.equal(await store.read('nextv4'), undefined)
  assert.equal(await new CredentialStore(folder).read('ipip'), undefined)
  await assert.rejects(store.change('other', 'session', key))
  await assert.rejects(store.change('../settings', 'save', key))
  await assert.rejects(store.change('ipip', 'save', 'evil\r\nHeader: injected'))
  assert.equal(await store.read('ipip'), key)
  assert.equal((await store.change('ipip', 'forget')).ipip, 'empty')
  for (const invalid of [undefined, '', '   ', 'x y', 'A'.repeat(1025)])
    assert.throws(() => tokenValue(invalid))
})
test('encrypted credential storage writes only the system ciphertext, fails closed and supports removal', async (t) => {
  const folder = await temp(t)
  const secret = 'fixture-value-1234'
  const sealed = Buffer.from('opaque-output-of-platform-service')
  const platform = {
    isAsyncEncryptionAvailable: async () => true,
    getSelectedStorageBackend: () => 'gnome_libsecret',
    async encryptStringAsync(raw) {
      assert.equal(raw, secret)
      return sealed
    },
    async decryptStringAsync(value) {
      assert.deepEqual(value, sealed)
      return { result: secret, shouldReEncrypt: false }
    },
  }
  const store = new CredentialStore(folder, platform)
  assert.equal((await store.change('nextv4', 'save', secret)).nextv4, 'saved')
  assert.deepEqual(await fs.readFile(join(folder, 'nextv4.bin')), sealed)
  if (process.platform !== 'win32')
    assert.equal((await fs.stat(join(folder, 'nextv4.bin'))).mode & 0o777, 0o600)
  const restart = new CredentialStore(folder, platform)
  assert.equal(await restart.read('nextv4'), secret)
  platform.isAsyncEncryptionAvailable = async () => false
  await assert.rejects(restart.read('nextv4'), /无法解锁/)
  await assert.rejects(restart.change('nextv4', 'save', 'replacement'), /系统安全存储/)
  assert.deepEqual(await fs.readFile(join(folder, 'nextv4.bin')), sealed)
  assert.equal((await restart.change('nextv4', 'session', secret)).nextv4, 'session')
  assert.deepEqual(await fs.readdir(folder), [])
  assert.equal(await restart.read('nextv4'), secret)
  assert.equal((await restart.change('nextv4', 'forget')).nextv4, 'empty')
})
test('legacy settings keep local defaults, new options survive validation, no unknown token gets stored', (t) => {
  const history = new History(':memory:')
  t.after(() => history.close())
  const old = { theme: 'dark', saveHistory: true, proxy: false }
  const original = preferences(old)
  assert.equal(original.language, 'zh-CN')
  assert.equal(original.provider, 'offline')
  assert.equal(original.ptr, 'trace')
  const settings = {
    ...original,
    provider: 'ipip',
    ptr: 'all',
    nextRegion: 'cn',
    asnDisplay: 'ipinfo',
    language: 'zh-TW',
  }
  history.setSettings({ ...settings, token: 'never write me', credentials: { ipip: 'secret' } })
  assert.deepEqual(history.getSettings(), settings)
  const record = history.db.prepare('SELECT body FROM settings').get().body
  assert.doesNotMatch(record, /secret|never write me|credentials/)
  for (const invalid of [
    { language: 'fr' },
    { ptr: 'private' },
    { provider: 'https://example.com/' },
    { nextRegion: 'external' },
    { asnDisplay: 'bad' },
  ])
    assert.throws(() => history.setSettings({ ...settings, ...invalid }))
})
test('catalogs have matching keys, interpolation, localization of old errors and no translation of runtime data', (t) => {
  t.after(() => setLanguage('zh-CN'))
  const tokens = (value) => value.match(/\{\w+\}/g)?.sort() ?? []
  assert.deepEqual(Object.keys(en).sort(), Object.keys(tw).sort())
  for (const key of Object.keys(en)) {
    assert.ok(en[key].length && tw[key].length, key)
    assert.deepEqual(tokens(key), tokens(en[key]), key)
    assert.deepEqual(tokens(key), tokens(tw[key]), key)
    assert.doesNotMatch(en[key], /[\u3400-\u9fff]/, key)
  }
  setLanguage('en')
  assert.equal(getLanguage(), 'en')
  assert.equal(tr('第 {n} 轮', { n: 3 }), 'Round 3')
  assert.match(
    tr('选择了 {iface}，系统预计走 {name}。源地址选择不保证流量实际改道。', {
      iface: '{name}',
      name: 'en0',
    }),
    /\{name\}.*en0/,
  )
  assert.equal(describe('本地数据库未收录 AS777'), 'No local entry for AS777')
  assert.match(describe('无法解析域名，请检查输入和 IP 版本（ENOTFOUND）'), /ENOTFOUND/)
  assert.equal(tr('unrecognized text'), 'unrecognized text')
  assert.equal(tr('constructor'), 'constructor')
  const route = { name: 'utun14', gateway: '198.18.0.1' }
  const checks = assess({
    adapters: [{ name: 'en0' }, { name: 'utun14', tunnel: true }],
    base: { name: 'en0' },
    target: route,
    ip: '1.2.4.8',
    tool: { status: 'ready', file: 'traceroute' },
  })
  for (const check of checks) assert.doesNotMatch(check.title + ' ' + check.detail, /[\u3400-\u9fff]/)
  const warn = evidence(
    { state: 'incomplete', ended: 10, hops: Array(3).fill({ ips: [], times: ['*'] }) },
    true,
    {
      checks,
    },
  )
  assert.match(warn.title, /No response from 3 hops.*utun14/)
  setLanguage('zh-TW')
  assert.equal(tr('主机名'), '主機名稱')
  setLanguage('unknown')
  assert.equal(getLanguage(), 'zh-CN')
})
test('all static UI message keys have translations', async () => {
  for (const folder of ['src', 'desktop', '.']) {
    for (const file of await fs.readdir(folder)) {
      if (!/\.(m?ts|tsx|m?js)$/.test(file)) continue
      const code = await fs.readFile(join(folder, file), 'utf8')
      for (const [, key] of code.matchAll(/\btr\(\s*['"]([^'"]*?)['"]\s*[,)]/g)) {
        if (/[\u3400-\u9fff]/.test(key))
          assert.ok(Object.hasOwn(en, key.replaceAll('\\t', '\t')), file + ' ' + key)
      }
    }
  }
})
test('history keeps online annotations and PTR names and CSV tracks the actual field sources', (t) => {
  const history = new History(':memory:')
  t.after(() => {
    history.close()
    setLanguage('zh-CN')
  })
  const ip = '1.2.4.8'
  const node = {
    ip,
    hostname: 'resolved.example',
    localHostname: 'custom.example',
    ptrState: 'ok',
    ptr: ['resolved.example', 'router.example'],
    online: { source: 'NextTrace API v3', label: 'Anycast', asn: 24406 },
    asn: 24406,
    asnSource: 'NextTrace API v3',
    offlineAsn: { source: 'IPinfo Lite', asn: 24151, block: '1.2.4.0/24' },
  }
  const run = {
    id: 'record1',
    state: 'reached',
    started: 123,
    host: ip,
    address: ip,
    destination: node,
    geoProvider: 'nexttrace',
    hops: [{ hop: '1', nodes: [node], ips: [ip], times: ['9.1'] }],
  }
  history.add(run)
  const [entry] = history.list()
  assert.equal(entry.onlineLabel, 'Anycast')
  assert.equal(entry.hostname, 'resolved.example')
  assert.equal(entry.asn, 24406)
  for (const lang of ['zh-CN', 'zh-TW', 'en']) {
    setLanguage(lang)
    const [row] = parse(report(run, 'csv'), { columns: true, bom: true })
    assert.equal(row[tr('主机名')], 'resolved.example')
    assert.equal(row[tr('数据库主机名')], '')
    assert.equal(row[tr('ASN 来源')], 'NextTrace API v3')
    assert.equal(row[tr('地理位置来源')], 'NextTrace API v3')
    for (const format of ['csv', 'txt', 'json'])
      assert.doesNotMatch(report(run, format), /24151|offlineAsn|custom\.example/)
    assert.equal(row.PTR, 'resolved.example router.example')
    assert.match(row[tr('数据来源')], /CC BY-SA 4.0/)
    assert.doesNotMatch(report(run, 'csv', 1), /resolved\.example|custom\.example|24406|24151/)
    assert.doesNotMatch(report(run, 'txt', 1), /resolved\.example|custom\.example|24406|24151/)
  }
})
test('native Apple map IPC validates view geometry and strips unrelated payload fields', () => {
  const point = { lat: 30, lon: 100, hop: 1, primary: true, title: 'place\nname', ip: 'ignored' }
  const data = {
    x: 4,
    y: 50,
    width: 690,
    height: 230,
    fit: 0,
    selected: 1,
    route: 'sample',
    points: [point],
    preview: true,
  }
  const payload = mapPayload(data, 1.25)
  assert.equal(payload.x, 5)
  assert.equal(payload.preview, true)
  assert.equal(payload.points[0].title, 'placename')
  assert.equal(payload.points[0].ip, undefined)
  assert.deepEqual(mapPayload(null), { close: true })
  assert.deepEqual(mapPayload({ hide: true }), { hide: true })
  for (const update of [
    { lat: 91 },
    { lon: 181 },
    { lat: Infinity },
    { hop: 0 },
    { hop: 65 },
    { hop: 1.9 },
  ])
    assert.throws(() => mapPayload({ ...data, points: [{ ...point, ...update }] }))
  for (const update of [
    { selected: -1 },
    { selected: 0.5 },
    { fit: 0.1 },
    { width: 1e10 },
    { points: Array(257).fill(point) },
    { x: NaN },
  ])
    assert.throws(() => mapPayload({ ...data, ...update }))
})
test(
  'bundled IPinfo Lite handles IPv4 and IPv6, rejects incompatible imports and restores the built-in file',
  { skip: !existsSync('data/ipinfo.mmdb') },
  async (t) => {
    const dir = await temp(t)
    const geo = await new Geo('data', dir).load()
    assert.equal(geo.ipinfoDate, '2026-12-19')
    assert.equal(geo.lookup('1.2.4.8').asnSource, 'IPinfo Lite')
    assert.equal(geo.lookup('1.2.4.8').block, '1.2.4.0/24')
    assert.equal(geo.lookup('2606:4700:4700::1111').asn, 13335)
    assert.equal(geo.lookup('192.168.0.12').ipinfo, undefined)
    await assert.rejects(geo.install('ipinfo', 'data/asn.mmdb'), /IPinfo/)
    await geo.install('ipinfo', 'data/ipinfo.mmdb')
    assert.equal(geo.lookup('1.2.4.8').asnSource, 'IPinfo Local')
    await geo.install('ipinfo')
    assert.equal(geo.lookup('1.2.4.8').asnSource, 'IPinfo Lite')
    assert.equal(geo.custom.ipinfo, false)
    assert.deepEqual(await fs.readdir(dir), [])
    geo.asnDisplay = 'asn'
    assert.equal(geo.lookup('1.2.4.8').asnSource, 'DB-IP')
  },
)
