const test = require('node:test')
const assert = require('node:assert/strict')
const { locateOrigin } = require('../desktop/origin')
const { History } = require('../desktop/history')
const { mapPayload } = require('../desktop/apple')
const signal = new AbortController().signal
const local = '192.168.1.5'
const settings = { language: 'zh-CN' }
const geo = {
  lookup(ip) {
    return {
      ip,
      city: 'Sample',
      lat: 32,
      lon: 119,
      org: 'Private',
      asn: 64510,
      hostname: 'private.example',
      block: 'private',
    }
  },
}
const source = async () => local

test('reflection runs automatically and only the location is retained', async () => {
  const order = []
  const result = await locateOrigin('1.2.4.8', {}, settings, geo, signal, {
    source,
    read: async (url, addr, family) => {
      order.push([url, addr, family])
      return '1.1.1.1'
    },
  })
  assert.deepEqual(order, [['https://api.ipify.org/', local, 4]])
  assert.deepEqual(result, { ip: '', city: 'Sample', lat: 32, lon: 119 })
})
test('cancelled and nonpublic queries never call a reflector', async () => {
  let calls = 0
  const deps = {
    source,
    read: () => {
      calls++
      return '8.8.8.8'
    },
  }
  for (const addr of ['127.0.0.1', '::1', '192.168.1.1', '198.18.0.1', '203.0.113.4'])
    assert.equal(await locateOrigin(addr, {}, settings, geo, signal, deps), undefined)
  assert.equal(await locateOrigin('1.2.4.8', {}, settings, geo, AbortSignal.abort(), deps), undefined)
  assert.equal(calls, 0)
})
test('manual egress selects the correct family and never falls back to another adapter', async () => {
  const addresses = []
  const deps = {
    adapters: () => [{ name: 'en0', addresses: ['10.0.0.3', 'fd00::3'] }],
    read: async (url, addr, family) => {
      addresses.push([url, addr, family])
      return addresses.length === 1 ? '1.1.1.1' : '2606:4700:4700::1111'
    },
  }
  const lookup = (iface) => locateOrigin('2001:4860:4860::8888', { iface }, settings, geo, signal, deps)
  assert.equal(await lookup('missing'), undefined)
  assert.equal((await lookup('en0')).city, 'Sample')
  assert.deepEqual(addresses, [
    ['https://api6.ipify.org/', 'fd00::3', 6],
    ['https://api-ipv6.ip.sb/ip', 'fd00::3', 6],
  ])
})
test('direct public sources work offline and invalid responses never generate an origin', async () => {
  let reads = 0
  const deps = {
    source: async () => '1.1.1.1',
    read: async () => {
      reads++
      return '10.0.0.1'
    },
  }
  assert.equal((await locateOrigin('1.2.4.8', {}, settings, geo, signal, deps)).lat, 32)
  assert.equal(reads, 0)
  assert.equal(await locateOrigin('1.2.4.8', {}, settings, geo, signal, { ...deps, source }), undefined)
  assert.equal(reads, 2)
})
test('legacy origin flags no longer disable automatic detection', async (t) => {
  const history = new History(':memory:')
  t.after(() => history.close())
  const prefs = history.setSettings({ ...history.getSettings(), locateOrigin: 'off' })
  assert.equal(prefs.locateOrigin, undefined)
  assert.equal(
    (await locateOrigin('1.2.4.8', {}, prefs, geo, signal, { source, read: async () => '1.1.1.1' }))
      .city,
    'Sample',
  )
})
test('MapKit accepts only an explicitly designated leading origin', () => {
  const point = { hop: 0, origin: true, lat: 20, lon: 120, primary: true }
  const payload = { width: 100, height: 100, x: 0, y: 0, selected: 0, fit: 0, points: [point] }
  assert.equal(mapPayload(payload).points[0].hop, 0)
  assert.throws(() => mapPayload({ ...payload, points: [point, point] }))
})

test('slow primary can still supply a valid origin after the secondary fails', async () => {
  let finish
  const read = (url) =>
    url.includes('ipify')
      ? new Promise((resolve) => {
          finish = resolve
        })
      : (finish('1.1.1.1'), Promise.reject(Error('offline')))
  const origin = await locateOrigin('1.2.4.8', {}, settings, geo, signal, { read, source, delay: 2 })
  assert.equal(origin.city, 'Sample')
})
test('recent origin is only reused for the same unchanged network and expires after 90s', async () => {
  let time = 0,
    fail = false,
    ip = local
  const lookup = require('../desktop/origin').createOriginLocator({
    now: () => time,
    source: async () => ip,
    adapters: () => [],
    read: async () => {
      if (fail) throw Error('offline')
      return '1.1.1.1'
    },
  })
  const find = (target = '1.2.4.8') => lookup(target, {}, settings, geo, signal)
  assert.equal((await find()).city, 'Sample')
  fail = true
  time = 89000
  assert.equal((await find()).city, 'Sample')
  time = 90000
  assert.equal(await find(), undefined)
  fail = false
  await find()
  fail = true
  assert.equal(await find('8.8.8.8'), undefined)
  fail = false
  await find()
  fail = true
  ip = '10.0.0.3'
  assert.equal(await find(), undefined)
})
