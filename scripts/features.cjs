// Opt-in integration checks for the installed desktop runtime. Sends probes only to local loopback.
const { _electron } = require('playwright-core')
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const path = require('node:path')
const os = require('node:os')
async function test() {
  const profile = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'electrace-features-')))
  const errors = []
  let app, page
  const shots = '.cache/shots'
  await fs.mkdir(shots, { recursive: true })
  const shot = async (name) => page.screenshot({ path: shots + '/' + name + '.png', scale: 'css' })
  const click = (name) => page.getByRole('button', { name, exact: true }).click()
  const title = (value) => page.getByTitle(value, { exact: true }).first().click()
  const text = (label) => page.getByText(label, { exact: true }).first().waitFor()
  const target = () => page.getByLabel('追踪目标')
  const fill = async (v) => {
    await page.locator('dialog').waitFor({ state: 'hidden' })
    await target().click()
    await target().fill(v)
  }
  const waitForDialogClose = () => page.locator('dialog').waitFor({ state: 'hidden' })
  const file = async (name) =>
    app.evaluate(({ dialog }, filePath) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [filePath] })
    }, path.resolve(name))
  try {
    app = await _electron.launch({
      executablePath: process.env.ELECTRACE_BINARY || require('electron'),
      args: [...(process.env.ELECTRACE_BINARY ? [] : ['.']), '--user-data-dir=' + profile],
      timeout: 20000,
    })
    page = await app.firstWindow()
    page.setDefaultTimeout(8000)
    page.on('pageerror', (e) => errors.push(e.message))
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.text())
    })
    await page.locator('.command').waitFor()
    assert.equal(await app.evaluate(({ app }) => app.getPath('userData')), profile)
    await fill('1.2.4.8')
    await click('网络诊断')
    await page
      .locator('.checks')
      .getByText(/1\.2\.4\.8/)
      .first()
      .waitFor()
    await shot('diagnosis')
    await click('选择出口')
    const select = page.getByLabel('网络出口')
    assert.equal(await select.inputValue(), '')
    const available = await select.locator('option').count()
    if (available > 1 && process.platform !== 'win32') await select.selectOption({ index: 1 })
    await shot('outbound')
    await click('恢复默认')
    await click('应用')
    await waitForDialogClose()
    await fill('localhost')
    await click('网络诊断')
    await page
      .locator('.checks')
      .getByText(/系统解析得到/)
      .first()
      .waitFor()
    await click('关闭')
    await waitForDialogClose()
    await click('IP / ASN 查询')
    await page.getByLabel('查询 IP 或 ASN').fill('1.2.4.8')
    await click('查询')
    await text('AS24151')
    await text('中国 · 北京市')
    const firstLocation = () =>
      page
        .locator('.node-details dt')
        .filter({ hasText: /^(ip2region|DB-IP)$/ })
        .first()
        .textContent()
    assert.equal(await firstLocation(), 'ip2region')
    assert.equal(await page.locator('.node-details dt').filter({ hasText: 'DB-IP' }).count(), 0)
    await page.locator('.lookup-grid .pin').first().waitFor()
    assert.equal(await page.locator('.node-details dt').filter({ hasText: '估算坐标' }).count(), 0)
    assert.match(
      await page.locator('.lookup-grid .pin-anchor').first().getAttribute('aria-label'),
      /北京市.*地图城市中心/,
    )
    await shot('dns')
    await click('离线数据库已就绪')
    await page.getByLabel('归属地显示优先级').selectOption('city')
    await click('保存')
    await waitForDialogClose()
    assert.equal(await firstLocation(), 'DB-IP')
    assert.equal(await page.locator('.node-details dt').filter({ hasText: 'ip2region' }).count(), 0)
    await page.locator('.lookup-grid .pin').first().waitFor()
    await click('离线数据库已就绪')
    await page.getByLabel('归属地显示优先级').selectOption('ip2region')
    await shot('db')
    await file('data/ip2region_v4.xdb')
    await click('导入 v6 XDB')
    await text('XDB 的 IP 版本不匹配')
    await click('导入 v4 XDB')
    await page
      .locator('.database-row')
      .filter({ hasText: 'IPv4' })
      .getByText(/自定义/)
      .waitFor()
    await click('恢复内置')
    await page.locator('.database-row').filter({ hasText: 'IPv4' }).getByText(/内置/).waitFor()
    await file('data/asn.mmdb')
    await click('导入 overlay MMDB')
    await text('字段映射')
    assert.equal(await page.getByLabel('测试 IP').inputValue(), '1.2.4.8')
    await page.locator('.preview-value', { hasText: '24151' }).first().waitFor()
    await page.getByLabel('地理位置', { exact: true }).fill('ASN {.autonomous_system_number}')
    await page.locator('.preview-value', { hasText: 'ASN 24151' }).first().waitFor()
    await page.locator('.field-list summary').click()
    await page.locator('.field-list dt', { hasText: '{.autonomous_system_number}' }).first().waitFor()
    await page.locator('.field-list summary').click()
    await shot('mapping')
    await click('保存')
    await waitForDialogClose()
    await click('查询')
    await text('ASN 24151')
    await click('离线数据库已就绪')
    await click('移除模板库')
    await page.locator('details.mapping').waitFor({ state: 'detached' })
    await click('保存')
    await waitForDialogClose()
    await click('路由追踪')
    if (process.env.NEXTTRACE_TEST_FILE || process.env.TEST_DOWNLOAD) {
      await title('偏好设置')
      if (process.env.TEST_DOWNLOAD) {
        await page.getByLabel('在线查询、OSM 和引擎下载使用本机代理').check()
        await click('保存')
        await waitForDialogClose()
        await title('偏好设置')
      }
      await click('追踪引擎')
      await click('NextTrace')
      await shot('engine')
      await file('data/asn.mmdb')
      await click('本地导入')
      await page.locator('dialog [role=alert]').waitFor()
      if (process.env.TEST_DOWNLOAD) {
        await click('安装 NextTrace')
        await page.locator('dialog .ready, dialog [role=alert]').first().waitFor({ timeout: 245000 })
      } else {
        await file(process.env.NEXTTRACE_TEST_FILE)
        await click('本地导入')
      }
      await text('已校验')
      await click('保存')
      await fill('127.0.0.1')
      await click('开始追踪')
      await text('已到达')
      await page.locator('.hops .probes span').nth(2).waitFor()
      await shot('next-loop')
      await title('偏好设置')
      await click('追踪引擎')
      await click('系统默认')
      await click('保存')
      await waitForDialogClose()
    }
    await fill('127.0.0.1')
    await click('MTR')
    await click('追踪参数')
    await page.getByLabel('监测时长').selectOption('30')
    await click('应用')
    await waitForDialogClose()
    await click('开始监测')
    await page.locator('.mtr-report').getByText('2', { exact: true }).first().waitFor()
    await page.locator('.trend rect').nth(1).waitFor()
    await shot('monitor')
    if (process.env.FULL_MONITOR) {
      await page.getByText('监测结束', { exact: true }).first().waitFor({ timeout: 39000 })
      await shot('monitor-done')
    } else {
      await click('停止追踪')
      await text('已停止')
    }
    await page.locator('.tabs button').first().click()
    await page.getByLabel('查看轮次').selectOption('1')
    assert.equal(await page.getByLabel('查看轮次').inputValue(), '1')
    await click('历史记录')
    const count = await page.locator('table.archives tbody tr').count()
    assert.equal(count, process.env.NEXTTRACE_TEST_FILE || process.env.TEST_DOWNLOAD ? 2 : 1)
    await page.locator('table.archives tbody tr').first().click()
    await text('稳定性')
    await text('历史回放')
    assert.deepEqual(errors, [])
    console.log(
      'Desktop diagnosis, local templates, engine selection, timed sampling and history verified',
    )
  } catch (e) {
    if (page && !page.isClosed()) {
      await shot('features-failed')
      console.error((await page.locator('body').innerText()).slice(-1050), errors)
    }
    throw e
  } finally {
    await app?.close().catch(() => {})
    await fs.rm(profile, { recursive: true, force: true })
  }
}
test().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
