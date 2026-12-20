// Simulate a multi-round snapshot written by a previous Electrace version.
// Only use the throw-away profile opened by the services test.
const { join } = require('node:path')
const assert = require('node:assert/strict')
const { History } = require('../desktop/history')
const { options } = require('../trace')
const host = 'legacy.example'
const ip = '203.0.113.42'
const label = '中国 · 广东省 · 广州市 · 示例网络'
const unwanted = /UnusedFixture|(?:AS|\b)64508\b|offlineAsn|alternative|conflict|冲突/i
function seed(profile) {
  const db = new History(join(profile, 'history.sqlite'))
  try {
    const started = Date.now() - 30000
    const node = {
      ip,
      country: 'UnusedFixture',
      city: 'UnusedFixture',
      asn: 64508,
      asnSource: 'DB-IP',
      org: 'UnusedFixture',
      block: '203.0.113.0/24',
      hostname: 'unusedfixture.example',
      localHostname: 'unusedfixture.example',
      conflict: 'UnusedFixture',
      offlineAsn: { asn: 64508 },
      alternative: { country: 'UnusedFixture', city: 'UnusedFixture' },
      online: { source: 'NextTrace API v3', label },
    }
    const resolved = { ...node, ptrState: 'ok', hostname: 'ptr.example', ptr: ['ptr.example'] }
    const sample = (offset) => ({
      state: 'reached',
      at: started + offset,
      ended: started + offset + 400,
      lines: ['1 ' + ip + ' 2ms 3ms 4ms'],
      hops: [{ hop: '1', nodes: [offset ? node : resolved], ips: [ip], times: ['2', '3', '4'] }],
    })
    const run = {
      ...sample(8000),
      id: 'old-multiple-samples',
      origin: { ip: '', country: '日本', city: '东京', lat: 35.68, lon: 139.76 },
      host,
      address: ip,
      destination: node,
      config: options({ rounds: 3 }),
      round: 3,
      started,
      roundStart: started + 8000,
      geoProvider: 'nexttrace',
      previous: [sample(0), sample(4000)],
    }
    assert.equal(db.add(run), true)
  } finally {
    db.close()
  }
}
async function verify({ page, app, click, end }) {
  const requests = await app.evaluate(() => globalThis.requests.length)
  const assertVisible = async (selector) => {
    const rendered = await page
      .locator(selector)
      .evaluate((el) =>
        [
          el.innerText,
          ...Array.from(
            el.querySelectorAll('[title],[aria-label]'),
            (n) => n.title || n.getAttribute('aria-label'),
          ),
        ].join('\n'),
      )
    assert.ok(!unwanted.test(rendered), 'Unexpected legacy field in ' + selector)
  }
  await click('历史记录')
  const search = page.getByLabel('搜索记录')
  for (const hidden of ['AS64508', 'UnusedFixture']) {
    await search.fill(hidden)
    await page.locator('table.archives tbody tr').first().waitFor({ state: 'detached' })
  }
  await search.fill(label)
  await page.getByRole('button', { name: host, exact: true }).waitFor()
  await assertVisible('.history-page')
  await click(host)
  await page.locator('.pin-anchor').nth(1).waitFor()
  assert.equal(await page.locator('.pin-anchor[aria-label*="起点"][aria-label*="东京"]').count(), 1)
  assert.equal(await page.locator('.hops tbody tr').count(), 1)
  assert.match(
    await page.locator('.pin-anchor[aria-label*="广州市"]').first().getAttribute('aria-label'),
    /广州市/,
  )
  await assertVisible('.trace-view')
  await click('查看第 1 跳')
  await page.locator('aside.detail .node-details').getByText(label, { exact: true }).waitFor()
  await assertVisible('.trace-view')
  await page.getByLabel('查看轮次').selectOption('1')
  await page.locator('.hops .location', { hasText: label }).waitFor()
  await assertVisible('.trace-view')
  for (const format of ['TXT', 'CSV', 'JSON']) {
    await click('导出')
    await click(format)
    await end('复制结果')
    const copy = await app.evaluate(() => globalThis.copied)
    assert.ok(copy.split(label).length > 3, format + ' should include every round')
    assert.match(copy, /ptr\.example/)
    assert.doesNotMatch(copy, /东京|139\.76/)
    assert.ok(!unwanted.test(copy), 'Unexpected legacy fields in ' + format)
  }
  await click('稳定性')
  await page.locator('.stability tbody tr').waitFor()
  await assertVisible('.stability')
  assert.equal(await page.locator('.stability .hop-names small').textContent(), 'ptr.example')
  assert.equal(await app.evaluate(() => globalThis.requests.length), requests)
  console.log(
    'Legacy history search, hover labels, multiple rounds, map, node details and exports verified',
  )
}
module.exports = { seed, verify }
