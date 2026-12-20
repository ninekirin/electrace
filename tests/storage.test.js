const test = require('node:test')
const assert = require('node:assert/strict')
const { History } = require('../desktop/history')
const { report } = require('../desktop/export')
const { parse } = require('csv-parse/sync')
const row = {
  id: 'a',
  host: 'example.test',
  address: '127.0.0.1',
  started: 1,
  ended: 2,
  state: 'reached',
  destination: { ip: '127.0.0.1' },
  lines: ['private 10.1.1.1 and raw 127.0.0.1'],
  hops: [
    { hop: '1', nodes: [{ ip: '10.1.1.1', scope: '局域网' }], times: ['1', '1', '*'] },
    {
      hop: '2',
      nodes: [
        { ip: '127.0.0.1', org: '=SUM(A1,A2)' },
        { ip: '::1', org: 'Scope, "example"' },
      ],
      times: ['1', '2', '3'],
    },
  ],
}
test('storage retains 100 recent rows plus favorites, honors privacy mode and deletion', (t) => {
  const h = new History(':memory:')
  t.after(() => h.close())
  assert.equal(h.add({ ...row, hops: [] }), false)
  h.add(row)
  h.change('star', 'a')
  for (let i = 2; i <= 106; i++) h.add({ ...row, id: String(i), started: i })
  assert.equal(h.list().length, 101)
  assert.equal(h.list()[0].id, '106')
  assert.equal(h.get('6'), null)
  assert.equal(h.get('7').started, 7)
  assert.deepEqual(h.get('a'), row)
  assert.throws(() => h.add(row))
  h.setSettings({ ...h.getSettings(), saveHistory: false })
  assert.equal(h.add({ ...row, id: 'fresh' }), false)
  assert.equal(h.change('clear').length, 1)
  assert.equal(h.change('remove', 'a').length, 0)
  assert.throws(() => h.change('delete-everything'))
})
test('history settings validate before writing', (t) => {
  const h = new History(':memory:')
  t.after(() => h.close())
  const initial = h.getSettings()
  for (const update of [
    { theme: 'invalid' },
    { saveHistory: 1 },
    { proxy: 'yes' },
    { geoDisplay: 'invalid' },
    { config: { timeout: -1 } },
  ]) {
    assert.throws(() => h.setSettings({ ...initial, ...update }))
    assert.deepEqual(h.getSettings(), initial)
  }
})
test('exports use only the selected location and omit local interface names when masked', () => {
  const node = {
    ip: '1.2.4.8',
    country: '中国',
    city: 'Beijing',
    citySource: 'City',
    alternative: { country: '中国', city: '北京市' },
    addressLabel: '用户定义',
    coordinateSource: 'City',
  }
  const route = {
    ...row,
    config: { iface: '私人网络' },
    hops: [row.hops[0], { ...row.hops[1], nodes: [node] }],
  }
  for (const format of ['csv', 'json', 'txt']) {
    const body = report(route, format, 1)
    assert(body.includes('用户定义'))
    for (const field of ['北京市', 'Beijing', 'alternative', 'conflict']) assert(!body.includes(field))
    assert(!body.includes('私人网络'))
  }
})
test('masked export omits raw text and all masked fields in every round', () => {
  const multi = { ...row, previous: [{ hops: row.hops, lines: row.lines, state: 'incomplete' }] }
  for (const format of ['csv', 'json', 'txt']) {
    const output = report(multi, format, 1)
    assert(
      !output.includes('example.test') && !output.includes('10.1.1.1') && !output.includes('private'),
    )
    assert(output.includes('127.0.0.1'))
    assert(!report(multi, format, 2).includes('127.0.0.1'))
    assert.throws(() => report(multi, format, -1))
  }
  const json = JSON.parse(report(multi, 'json'))
  assert.equal(json.previous.length, 1)
  assert.equal(json.previous[0].state, 'incomplete')
  assert.equal(json.hops.length, 2)
  assert.equal(json.host, 'example.test')
  assert.throws(() => report(row, 'js'))
})
test('CSV escapes special characters, handles multipath and neutralizes spreadsheet formulas', () => {
  const rows = parse(report(row, 'csv'), { bom: true, columns: true })
  assert.equal(rows.length, 3)
  assert.equal(rows[1].组织, "'=SUM(A1,A2)")
  assert.equal(rows[2].组织, 'Scope, "example"')
  assert.equal(rows[2].IP, '::1')
})

test('legacy online history search, tooltips and export use only fields returned by that provider', (t) => {
  const history = new History(':memory:')
  t.after(() => history.close())
  const node = {
    ip: '1.2.4.8',
    asn: 64500,
    asnSource: 'Custom',
    org: 'Unused',
    hostname: 'unused.example',
    city: 'Unused',
    country: 'Unused',
    online: { source: 'IPIP.NET', label: 'Shown', comparison: 'Unused' },
    offlineAsn: { asn: 64500 },
  }
  const original = { ...row, destination: node, hops: [{ hop: '1', nodes: [node], times: ['1'] }] }
  history.add(original)
  const [entry] = history.list()
  assert.equal(entry.onlineLabel, 'Shown')
  assert.equal(entry.asn, undefined)
  assert.equal(entry.hostname, undefined)
  assert.doesNotMatch(JSON.stringify(entry), /64500|unused|comparison/i)
  for (const format of ['txt', 'csv', 'json'])
    assert.doesNotMatch(report(original, format), /64500|unused|comparison/i)
  assert.deepEqual(history.get(row.id), original)
  history.add({ ...original, id: 'b', started: 3, destination: { ...node, asnSource: 'IPIP.NET' } })
  assert.equal(history.list()[0].asn, 64500)
})
