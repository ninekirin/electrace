// Synthetic HTTP fixtures. Even token verification is exercised without a live service.
const { _electron } = require('playwright-core')
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const os = require('node:os')
const path = require('node:path')
const legacy = require('./legacy-history.cjs')
const testKey = 'not-a-real-service-key'
async function verify() {
  const profile = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'electrace-services-')))
  const dir = path.resolve('.cache/shots')
  await fs.mkdir(dir, { recursive: true })
  let app, page
  const errors = []
  const btn = (name) => page.getByRole('button', { name, exact: true })
  const click = (name) => btn(name).first().click()
  const title = (name) => page.getByTitle(name, { exact: true }).first().click()
  const text = (name) => page.getByText(name, { exact: true }).first().waitFor()
  const end = async (name) => {
    await page.locator('dialog').getByRole('button', { name, exact: true }).click()
    await page.locator('dialog').waitFor({ state: 'detached' })
  }
  const shot = async (name) => {
    await page.screenshot({ path: path.join(dir, name + '.png'), scale: 'css' })
    assert.equal(
      await page.evaluate(() => document.body.scrollWidth <= window.innerWidth),
      true,
      'Page has horizontal overflow at ' + name,
    )
  }
  const english = async (selector = 'body') => {
    const missing = await page
      .locator(selector)
      .evaluate((el) =>
        el.innerText
          .split('\n')
          .filter((s) => /[\u3400-\u9fff]/.test(s) && !['简体中文', '繁體中文'].includes(s)),
      )
    assert.deepEqual(missing, [], 'Unexpected Chinese UI strings: ' + JSON.stringify(missing))
  }
  async function open() {
    app = await _electron.launch({
      executablePath: process.env.ELECTRACE_BINARY || require('electron'),
      args: [...(process.env.ELECTRACE_BINARY ? [] : ['.']), '--user-data-dir=' + profile],
      timeout: 20000,
    })
    page = await app.firstWindow()
    page.setDefaultTimeout(7800)
    page.on('pageerror', (error) => errors.push(String(error)))
    await page.locator('.command').waitFor()
    assert.equal(await app.evaluate(({ app }) => app.getPath('userData')), profile)
    await app.evaluate(({ app, session, clipboard }, key) => {
      const requireLocal = process
        .getBuiltinModule('node:module')
        .createRequire(app.getAppPath() + '/main.js')
      const fixture = requireLocal('node:fs').readFileSync(app.getAppPath() + '/data/ip2region_v4.xdb')
      fixture.writeUInt32LE(fixture.readUInt32LE(4) + 86400, 4)
      const sha = requireLocal('node:crypto')
        .createHash('sha1')
        .update('blob ' + fixture.length + '\0')
        .update(fixture)
        .digest('hex')
      clipboard.writeText = (value) => {
        globalThis.copied = value
      }
      globalThis.requests = []
      globalThis.downloadCount = 0
      const fetch = async (url, options) => {
        const origin = new URL(url).origin
        globalThis.requests.push(origin)
        if (origin === 'https://api.github.com' && url.endsWith('/contents/data'))
          return Response.json([{ name: 'ip2region_v4.xdb', type: 'file', sha, size: fixture.length }])
        if (origin === 'https://raw.githubusercontent.com' && url.endsWith('/ip2region_v4.xdb')) {
          if (!globalThis.downloadCount++) {
            return new Promise((_, reject) =>
              options.signal.addEventListener('abort', () => reject(Error('canceled'))),
            )
          }
          return new Response(fixture)
        }
        if (origin === 'https://stat.ripe.net')
          return Response.json({
            status: 'ok',
            data: { prefix: '1.2.4.0/24', asns: ['24151', '24406', '24409'] },
          })
        if (origin === 'https://api.nxtrace.org' && options.headers['X-NextTrace-Token'] === key)
          return Response.json({
            ip: '1.2.4.8',
            country: '中国',
            country_en: 'China',
            city: '任播',
            city_en: 'Anycast',
            asnumber: '24406',
            owner: 'Example',
            prefix: '1.2.4.0/24',
          })
        if (origin === 'https://ipapi.ipip.net' && url.endsWith('/9.9.9.9'))
          return new Promise((_, reject) => {
            options.signal.addEventListener('abort', () => {
              globalThis.queryAborted = true
              reject(Error('Canceled'))
            })
          })
        if (origin === 'https://ipapi.ipip.net' && options.headers.Token === key)
          return Response.json({
            ret: 'ok',
            data: {
              ip: '1.2.4.8',
              location: {
                country_name: 'China',
                city_name: 'City fixture',
                isp_domain: 'example.test',
                latitude: '39.90',
                longitude: '116.40',
              },
            },
          })
        return new Response('Denied', { status: 401 })
      }
      session.defaultSession.fetch = fetch
      if (session.defaultSession.fetch !== fetch) throw Error('Could not install HTTP fixtures')
    }, testKey)
  }
  try {
    await fs.mkdir(path.join(profile, 'databases'), { recursive: true })
    await fs.copyFile('data/asn.mmdb', path.join(profile, 'databases', 'asn.mmdb'))
    await open()
    assert.equal((await page.evaluate(() => window.electrace.boot())).custom.asn, true)
    await title('偏好设置')
    assert.equal(await page.locator('#locate-origin').inputValue(), 'ask')
    await page.locator('#locate-origin').selectOption('local')
    await page.getByLabel('界面语言').selectOption('en')
    await end('保存')
    await text('Traceroute')
    await click('View sample route')
    await page.locator('.pin').first().waitFor()
    await english()
    await shot('en-demo')
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(870, 625))
    await page.waitForFunction(() => innerWidth <= 875)
    await shot('en-small')
    await click('View hop 5')
    await english()
    await title('Exit sample')
    await page.getByLabel('Trace target').fill('127.0.0.1')
    await click('Network diagnostics')
    await text('Loopback target')
    await english('dialog')
    await shot('en-diag')
    await end('Close')
    await click('Start trace')
    await text('Reached')
    await page.locator('.hop-names small', { hasText: 'localhost' }).waitFor()
    await shot('en-loop')
    await click('IP / ASN lookup')
    const lookup = page.getByLabel('Look up IP or ASN')
    await lookup.fill('127.0.0.1')
    await click('Look up')
    await click('Look up hostname')
    await page.locator('.host-details', { hasText: 'localhost' }).waitFor()
    await english()
    await title('Copy hostname')
    assert.equal(await app.evaluate(() => globalThis.copied), 'localhost')
    await click('1.2.4.8')
    await text('AS24151')
    assert.deepEqual(await app.evaluate(() => globalThis.requests), [])
    assert.equal(await page.locator('.compare-sources,.conflict-banner,.distributed').count(), 0)
    assert.equal(
      await page
        .locator('.node-details dt')
        .filter({ hasText: /^(DB-IP|ip2region)$/ })
        .count(),
      1,
    )
    await click('Look up BGP origins')
    assert.deepEqual(await app.evaluate(() => globalThis.requests), [])
    await page.locator('dialog .primary').click()
    await page.locator('dialog .origin-list', { hasText: 'AS24409' }).waitFor()
    await page.locator('dialog .secondary').click()
    assert.equal(await page.locator('.origin-list').count(), 0)
    assert.deepEqual(await app.evaluate(() => globalThis.requests), ['https://stat.ripe.net'])
    await title('Sources and hostnames')
    await page.getByLabel('IP data source').selectOption('ipip')
    await page.getByLabel('IPIP.NET Token').fill('invalid-sample')
    await click('Test token')
    await text('Invalid token or missing API access')
    await page.getByLabel('IPIP.NET Token').fill(testKey)
    await click('Test token')
    await text('Token accepted')
    await english('dialog')
    await shot('en-token')
    await end('Save')
    await click('1.2.4.8')
    await text('China · City fixture')
    await page.locator('.node-details').getByText('example.test').first().waitFor()
    assert.doesNotMatch(
      await page.locator('.node-details').innerText(),
      /AS24151|ip2region|DB-IP|IPinfo|Beijing/,
    )
    await shot('en-ipip')
    await lookup.fill('9.9.9.9')
    await click('Look up')
    await page.locator('.node-details').waitFor()
    assert.doesNotMatch(await page.locator('.node-details').innerText(), /IPinfo|DB-IP|ip2region/)
    await text('Looking up…')
    await click('Cancel')
    await page.locator('.provider-fallback').filter({ hasText: 'Lookup canceled' }).waitFor()
    assert.ok(await app.evaluate(() => globalThis.queryAborted))
    assert.equal(await page.locator('.node-title h2').textContent(), '9.9.9.9')
    const boot = await page.evaluate(() => window.electrace.boot())
    assert.equal(boot.credentials.ipip, 'session')
    assert.equal(JSON.stringify(boot).includes(testKey), false)
    await title('Sources and hostnames')
    assert.equal(await page.locator('#provider-token').inputValue(), '')
    await click('Remove now')
    await page.getByLabel('IP data source').selectOption('nextv4')
    await page.getByLabel('NextTrace API v4 Token').fill(testKey)
    await end('Save')
    await click('1.2.4.8')
    await text('AS24406')
    await page
      .locator('.node-details dd')
      .getByText('China · Anycast', { exact: true })
      .first()
      .waitFor()
    assert.doesNotMatch(
      await page.locator('.node-details').innerText(),
      /Offline ASN|AS24151|DB-IP|IPinfo|ip2region|conflict|different/i,
    )
    assert.equal(await page.locator('.lookup-grid .pin').count(), 0)
    await shot('en-v4')
    await title('Settings')
    await page.getByLabel('Language').selectOption('zh-TW')
    await end('Save')
    await text('路由追蹤')
    await app.close()
    await open()
    await text('路由追蹤')
    assert.equal(await page.evaluate(() => document.documentElement.lang), 'zh-TW')
    const again = await page.evaluate(() => window.electrace.boot())
    assert.deepEqual(again.credentials, { ipip: 'empty', nextv4: 'empty' })
    assert.equal(again.settings.provider, 'nextv4')
    assert.equal(again.settings.locateOrigin, 'local')
    await click('IP / ASN 查詢')
    await click('1.2.4.8')
    await page.locator('.provider-fallback').waitFor()
    await text('AS24151')
    assert.deepEqual(await app.evaluate(() => globalThis.requests), [])
    await shot('tw-lookup')
    await title('偏好設定')
    await page.locator('#language').selectOption('zh-CN')
    await end('儲存')
    await click('路由追踪')
    await title('偏好设置')
    await click('离线数据库')
    await shot('data-sources')
    await click('检查更新')
    await page.locator('[data-database=v4][data-state=changed]').waitFor()
    await click('下载更新 ip2region IPv4')
    await page.locator('.download-info').waitFor()
    await click('取消更新')
    await text('已取消更新')
    assert.equal((await page.evaluate(() => window.electrace.boot())).updated.v4, undefined)
    await click('下载更新 ip2region IPv4')
    await page.locator('[data-database=v4][data-state=current]').waitFor()
    assert.equal((await page.evaluate(() => window.electrace.boot())).updated.v4, true)
    const geodata = async () => {
      for (const file of ['asn.mmdb', 'updates/v4.xdb'])
        await fs.access(path.join(profile, 'electrace-data', 'geo', file))
    }
    await geodata()
    await shot('update-fixture')
    await end('取消')
    await app.close()
    await geodata()
    legacy.seed(profile)
    await open()
    await geodata()
    assert.equal((await page.evaluate(() => window.electrace.boot())).updated.v4, true)
    await click('离线数据库已就绪')
    await page
      .locator('.database-row', { hasText: 'IPv4' })
      .getByText(/下载版/)
      .waitFor()
    await page
      .locator('.database-row', { hasText: 'IPv4' })
      .getByRole('button', { name: '恢复内置' })
      .click()
    await page.locator('.database-row', { hasText: 'IPv4' }).getByText(/^内置/).waitFor()
    assert.equal((await page.evaluate(() => window.electrace.boot())).custom.asn, true)
    assert.equal((await page.evaluate(() => window.electrace.boot())).updated.v4, undefined)
    await end('取消')
    await legacy.verify({ page, app, click, end })
    assert.deepEqual(errors, [])
    console.log(
      'UI verified: three languages, restart, loopback PTR, local lookup, multi-origin BGP, IPIP.NET, NextTrace v4, token rejection/removal/no replay, offline fallback, cancel and install data update, restart and restoration',
    )
  } catch (error) {
    if (page && !page.isClosed()) await shot('services-error').catch(() => {})
    throw error
  } finally {
    await app?.close().catch(() => {})
    await fs.rm(profile, { recursive: true, force: true })
  }
}
verify().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
