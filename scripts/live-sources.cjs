// Explicit opt-in check of the public endpoints for known public test IPs.
// Uses a fresh profile. No API tokens, saved traces or public traceroute probes.
const { _electron } = require('playwright-core')
const fs = require('node:fs/promises')
const os = require('node:os')
const path = require('node:path')
const assert = require('node:assert/strict')
async function go() {
  const exe = process.env.NEXTTRACE_TEST_FILE
  if (!exe)
    throw Error('Set NEXTTRACE_TEST_FILE to the verified NextTrace release to test online services.')
  const profile = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'electrace-live-')))
  const shots = path.resolve('.cache/shots')
  await fs.mkdir(shots, { recursive: true })
  let app, page
  try {
    app = await _electron.launch({
      executablePath: process.env.ELECTRACE_BINARY || require('electron'),
      args: [...(process.env.ELECTRACE_BINARY ? [] : ['.']), '--user-data-dir=' + profile],
      timeout: 20000,
    })
    page = await app.firstWindow()
    page.setDefaultTimeout(15000)
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    const click = (name, scope = page) =>
      scope.getByRole('button', { name, exact: true }).first().click()
    const text = (name) => page.getByText(name, { exact: true }).first().waitFor()
    const title = (name) => page.getByTitle(name, { exact: true }).first().click()
    const file = (name) =>
      app.evaluate(({ dialog }, filePath) => {
        dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [filePath] })
      }, path.resolve(name))
    const modal = page.locator('dialog')
    const save = async () => {
      await click('保存', modal)
      await modal.waitFor({ state: 'detached' })
    }
    const shot = (name) => page.screenshot({ path: path.join(shots, name + '.png'), scale: 'css' })
    await page.locator('.command').waitFor()
    assert.equal(await app.evaluate(({ app }) => app.getPath('userData')), profile)
    await title('偏好设置')
    await page.locator('#map-proxy').setChecked(process.env.TEST_LOCAL_PROXY === '1')
    await save()
    await click('离线数据库已就绪')
    await click('检查更新', modal)
    await modal.locator('.update-item').nth(4).waitFor({ timeout: 22000 })
    const versions = await modal
      .locator('.update-item')
      .evaluateAll((rows) => rows.map((r) => [r.dataset.database, r.dataset.state]))
    console.log('Public database metadata', versions)
    await shot('db-updates-live')
    assert.ok(versions.every(([, s]) => ['current', 'available', 'changed'].includes(s)))
    await save()
    await click('IP / ASN 查询')
    if (process.env.IPINFO_SAMPLE_FILE) {
      await click('离线数据库已就绪')
      await file(process.env.IPINFO_SAMPLE_FILE)
      await click('导入 ipinfo MMDB', modal)
      await text('恢复内置')
      await save()
      await click('1.2.4.8')
      await page
        .locator('.node-details')
        .getByText(/IPinfo Local/)
        .first()
        .waitFor()
      await shot('ipinfo')
      await click('离线数据库已就绪')
      await click('恢复内置', modal)
      await save()
      console.log('Real IPinfo Lite sample was installed, queried and restored to built-in')
    }
    await title('数据源与主机名')
    await page.locator('#location-provider').selectOption('nexttrace')
    await file(exe)
    await click('本地导入', modal)
    await modal.locator('.ready').waitFor()
    await shot('next-settings')
    await save()
    const boot = await page.evaluate(() => window.electrace.boot())
    assert.equal(boot.settings.config.engine, 'system')
    assert.equal(boot.settings.provider, 'nexttrace')
    await click('1.2.4.8')
    await page.locator('.node-details').waitFor()
    await page.getByRole('button', { name: '查询', exact: true }).waitFor()
    const src = page.locator('.online-source')
    assert.equal(await src.count(), 1, (await page.locator('.provider-fallback').allTextContents()) + '')
    assert.equal(await src.textContent(), 'NextTrace API v3')
    assert.doesNotMatch(
      await page.locator('.node-details').innerText(),
      /DB-IP|IPinfo|ip2region|冲突|不同|离线 ASN/,
    )
    await click('查询 BGP 起源')
    await modal.locator('.primary').click()
    await modal.locator('.origin-list').waitFor()
    assert.match(await modal.locator('dl').innerText(), /1\.2\.4\.0\//)
    console.log('Verified on-demand route origin lookup')
    await modal.locator('.secondary').click()
    await modal.waitFor({ state: 'detached' })
    await click('查询主机名')
    await page
      .locator('.host-details')
      .filter({ hasNotText: /正在查询/ })
      .waitFor()
    assert.match(await page.locator('.node-details').innerText(), /AS\d+/)
    console.log('Confirmed NextTrace API v3 lookup for 1.2.4.8')
    await shot('next-live')
    await title('数据源与主机名')
    await page.locator('#location-provider').selectOption('ipsb')
    await page.locator('#ptr-mode').selectOption('all')
    await save()
    await click('1.1.1.1')
    await page.locator('.node-details').waitFor()
    await page.getByRole('button', { name: '查询', exact: true }).waitFor()
    assert.equal(await src.count(), 1, (await page.locator('.provider-fallback').allTextContents()) + '')
    assert.equal(await src.textContent(), 'IP.SB')
    const hostname = await page.locator('.host-details').innerText()
    console.log('IP.SB and reverse DNS', hostname)
    assert.match(hostname, /one\.one\.one\.one/i)
    await shot('ipsb-live')
    assert.deepEqual(errors, [])
  } finally {
    await app?.close().catch(() => {})
    await fs.rm(profile, { recursive: true, force: true })
  }
}
go().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
