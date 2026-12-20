const { test } = require('node:test')
const assert = require('node:assert/strict')
const { geodesic, nearestLongitude } = require('../src/geodesic.mts')

test('trans-Pacific hops keep the short arc on either side of the date line', () => {
  const route = geodesic([139.69, 35.68], [-122.33, 47.61])
  assert.ok(route.length > 10)
  assert.ok(Math.max(...route.map((x) => x[1])) > 50)
  assert.ok(route.at(-1)[0] > 180)
  assert.equal(nearestLongitude(179, -179), -181)
  for (let i = 1; i < route.length; i++) assert.ok(Math.abs(route[i][0] - route[i - 1][0]) < 6)
  assert.ok(geodesic([-178, -32], [169, -50]).at(-1)[0] < -180)
})

test('southern routes bow south and repeated, opposite and polar locations stay finite', () => {
  const route = geodesic([151.21, -33.87], [-70.67, -33.44])
  assert.ok(Math.min(...route.map((x) => x[1])) < -50)
  for (const [a, b] of [
    [
      [1, 1],
      [1, 1],
    ],
    [
      [179, 0],
      [-1, 0],
    ],
    [
      [0, 90],
      [15, 67],
    ],
    [
      [0, 0],
      [180, 0],
    ],
  ]) {
    assert.ok(geodesic(a, b).flat().every(Number.isFinite))
  }
})

test('the selected ip2region city alone drives the map position, without changing a stored record', () => {
  const { visibleNode } = require('../desktop/visible.mjs')
  const { mapPosition } = require('../src/mapPosition.mts')
  const n = visibleNode(
    {
      ip: '1.2.4.8',
      city: 'Sydney',
      code: 'AU',
      lat: -33,
      lon: 151,
      alternative: { country: '中国', code: 'CN', city: '北京市' },
    },
    'ip2region',
  )
  const pin = mapPosition(n)
  assert.equal(n.lat, undefined)
  assert.ok(pin.lat > 39 && pin.lat < 41 && pin.lon > 115 && pin.lon < 117)
  assert.equal(pin.city, '北京市')
  assert.equal(mapPosition({ ...n, city: '不存在的城市' }), undefined)
  assert.equal(mapPosition({ ...n, citySource: 'DB-IP' }), undefined)
  assert.equal(mapPosition({ ...n, online: { anycast: true } }), undefined)
  assert.equal(mapPosition({ ...n, city: '杭州市' }).lat, 30.2519)
  assert.equal(mapPosition({ ...n, city: '台北市', region: '台湾省' }).lat, 25.0358)
  assert.equal(mapPosition({ ...n, city: '', region: '澳门特别行政区' }).lat, 22.1891)
})
test('ambiguous city names never resolve to a guessed location', () => {
  const { build } = require('../scripts/places.cjs')
  const city = (code, name, x) => ({
    properties: { ISO_A2: code, NAME: name },
    geometry: { type: 'Point', coordinates: [x, 40] },
  })
  const index = build([city('US', 'Town', 1), city('US', 'Town', 2), city('CA', 'Town', 3)])
  assert.deepEqual(index, { 'CA/town': [40, 3] })
})

test('NextTrace text-only history plots cities without mixing in offline IP metadata', () => {
  const { mapPosition } = require('../src/mapPosition.mts')
  const { visibleNode } = require('../desktop/visible.mjs')
  const { parseNali } = require('../desktop/lookups')
  const ip = '203.0.113.42'
  const point = (fields) => {
    const online = parseNali(ip + ' [AS64501, ' + fields + ']', ip)
    const n = visibleNode({ ip, online, lat: 10, lon: 12, city: 'Unused' })
    const result = mapPosition(n)
    assert.equal(n.lat, undefined)
    assert.equal(n.city, undefined)
    return result
  }
  for (const [fields, lat, lon] of [
    ['中国, 广东省, 广州市, 示例网络', 23, 113],
    ['中国, 北京, 电信', 40, 116],
    ['美国, 加利福尼亚州, 洛杉矶, Example', 34, -118],
    ['日本, 东京, Example', 36, 140],
    ['United States, California, Los Angeles, Example', 34, -118],
    ['新加坡, Example', 1, 104],
    ['中国, 香港, Example', 22, 114],
  ]) {
    const pin = point(fields)
    assert.ok(pin && Math.abs(pin.lat - lat) < 1 && Math.abs(pin.lon - lon) < 1, fields)
  }
  for (const fields of ['中国, 运营商', 'Anycast, China, Beijing', '美国, 北京', '中国, 广东省, 未知市'])
    assert.equal(point(fields), undefined)
})
