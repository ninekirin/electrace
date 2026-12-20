const { _electron } = require('playwright-core')
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const path = require('node:path')
const os = require('node:os')
async function run() {
  const profile = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'electrace-tests-')))
  const errors = []
  let app, page
  const screenshot = async (name) => {
    if (!process.env.SCREENSHOTS) return
    await fs.mkdir('.cache/shots', { recursive: true })
    await page.screenshot({ path: '.cache/shots/' + name + '.png', scale: 'css' })
  }
  async function launch() {
    app = await _electron.launch({
      executablePath: process.env.ELECTRACE_BINARY || require('electron'),
      args: [...(process.env.ELECTRACE_BINARY ? [] : ['.']), '--user-data-dir=' + profile],
      timeout: 20000,
    })
    app.process().stderr.on('data', (d) => process.stderr.write(d))
    page = await app.firstWindow()
    page.setDefaultTimeout(5000)
    page.on('pageerror', (e) => {
      errors.push(e.message)
      console.error(e)
    })
    page.on('console', (m) => {
      if (m.type() === 'error' && !m.location().url.startsWith('https://tile.openstreetmap.org/'))
        errors.push(m.text())
    })
    await page.locator('.command').waitFor()
    assert.equal(await app.evaluate(({ app }) => app.getPath('userData')), profile)
  }
  const button = (name) => page.getByRole('button', { name, exact: true })
  const click = (name) => button(name).click()
  const title = (name) => page.getByTitle(name, { exact: true }).first().click()
  const expectText = async (t) => page.getByText(t, { exact: true }).first().waitFor()
  const trace = async (ip) => {
    await page.locator('dialog').waitFor({ state: 'hidden' })
    await page.getByLabel('追踪目标').click()
    await page.getByLabel('追踪目标').fill(ip)
    assert.equal(await page.getByLabel('追踪目标').inputValue(), ip)
    await click('开始追踪')
    // Replay and the new run can have the same status, address and scope.
    // Wait for the new table to render and the entire run to settle.
    await page.getByText('历史回放', { exact: true }).waitFor({ state: 'hidden' })
    await page.locator('tbody tr').filter({ hasText: ip }).first().waitFor()
    await button('开始追踪').waitFor()
    await expectText('已到达')
    await expectText('本机回环')
    assert.equal(await page.locator('tbody tr').count(), 1)
  }
  try {
    await launch()
    await expectText('离线数据库已就绪')
    await screenshot('home')
    await click('查看示例路线')
    await page.locator('.pin').first().waitFor()
    await screenshot('demo')
    const tiles = []
    const agents = []
    let fail = false
    const png = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
      'base64',
    )
    await page.route('https://tile.openstreetmap.org/**', (route) => {
      tiles.push(route.request().url())
      agents.push(route.request().headers()['user-agent'])
      return fail ? route.abort('failed') : route.fulfill({ contentType: 'image/png', body: png })
    })
    await click('离线地图')
    await click('OpenStreetMap')
    await expectText('© OpenStreetMap contributors')
    await page.locator('img.leaflet-tile-loaded').first().waitFor()
    assert(agents.length > 0 && agents.every((agent) => agent.includes('Electrace/')))
    await click('OpenStreetMap')
    await click('离线地图')
    await expectText('Natural Earth')
    await title('放大')
    fail = true
    await click('离线地图')
    await click('OpenStreetMap')
    await page.getByText('在线底图加载失败', { exact: false }).waitFor()
    assert(
      tiles.length &&
        tiles.every((t) => /^https:\/\/tile\.openstreetmap\.org\/\d+\/\d+\/\d+\.png$/.test(t)),
    )
    await page.locator('.map-failed').click()
    await click('查看第 5 跳')
    await expectText('日本 · 东京')
    await screenshot('selected')
    await click('原始输出')
    await page
      .locator('pre')
      .getByText(/203\.0\.113\.42/)
      .waitFor()
    await click('节点列表 8')
    await click('隐藏无响应')
    assert.equal(await page.locator('tbody tr').count(), 7)
    await title('展开地图')
    await page.keyboard.press('Escape')
    await page.locator('.table-card').waitFor()
    await title('切换浅色')
    await page.waitForSelector('html[data-theme=light]')
    await screenshot('light')
    await title('退出示例')
    await click('IP / ASN 查询')
    await click('1.1.1.1')
    await expectText('Cloudflare, Inc.')
    assert.equal(await page.locator('.distributed,.conflict-banner,.compare-sources').count(), 0)
    assert.equal(
      await page
        .locator('.node-details dt')
        .filter({ hasText: /^(DB-IP|ip2region)$/ })
        .count(),
      1,
    )
    assert.doesNotMatch(
      await page.locator('.result-content').innerText(),
      /冲突|城市名称不同|国家或地区不同|对比数据源|离线 ASN/,
    )
    await screenshot('ip')
    await click('AS13335')
    await expectText('IPv4 地址段记录')
    await screenshot('asn')
    await click('2606:4700:4700::1111')
    await expectText('Cloudflare, Inc.')
    await click('路由追踪')
    await click('追踪参数')
    await page.getByLabel('最大跳数').fill('8')
    await click('应用')
    await trace('127.0.0.1')
    await screenshot('loopback')
    await title('收藏')
    await page.getByTitle('取消收藏').waitFor()
    await trace('::1')
    await click('历史记录')
    await page.locator('table.archives').waitFor()
    assert.equal(await page.locator('tbody tr').count(), 2)
    await screenshot('history')
    await app.close()
    await launch()
    await click('历史记录')
    await click('仅收藏')
    assert.equal(await page.locator('tbody tr').count(), 1)
    await click('127.0.0.1')
    await expectText('历史回放')
    await click('按当前库重查')
    await expectText('已重查 · 还原快照')
    await click('导出')
    await expectText('导出重查结果')
    await click('关闭')
    await click('已重查 · 还原快照')
    await expectText('按当前库重查')
    await trace('127.0.0.1')
    await click('对比上次')
    await expectText('变化 (ms)')
    await click('导出')
    await click('JSON')
    await page.getByLabel('隐藏前几跳').fill('1')
    await screenshot('export')
    const reportPath = path.join(profile, 'output.json')
    await app.evaluate(({ dialog }, dest) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath: dest })
    }, reportPath)
    await click('保存文件')
    await expectText('已保存追踪结果')
    const raw = await fs.readFile(reportPath, 'utf8')
    assert(!raw.includes('127.0.0.1'))
    assert(JSON.parse(raw).hops[0].hidden)
    await title('偏好设置')
    await screenshot('preferences')
    await page.getByLabel('保存追踪历史').uncheck()
    await click('保存')
    await expectText('不保存历史')
    await trace('::1')
    await click('历史记录')
    assert.equal(await page.locator('tbody tr').count(), 3)
    await click('清理记录')
    await click('确认删除')
    await page.locator('tbody tr').nth(1).waitFor({ state: 'detached' })
    assert.equal(await page.locator('tbody tr').count(), 1)
    await title('删除')
    await click('确认删除')
    await expectText('还没有追踪记录')
    await click('路由追踪')
    await title('关闭当前结果')
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(870, 625))
    await click('查看示例路线')
    await screenshot('compact')
    await title('收起地图')
    assert.equal(await page.locator('.visual').count(), 0)
    await title('显示地图')
    await title('退出示例')
    await click('追踪参数')
    await click('3 轮')
    await click('应用')
    await trace('127.0.0.1')
    await click('稳定性')
    await expectText('9 / 9')
    await screenshot('rounds')
    await click('节点列表 1')
    await page.getByLabel('查看轮次').selectOption({ label: '第 1 轮' })
    await expectText('第 1/3 轮')
    await click('开始追踪')
    await click('停止追踪')
    await expectText('已停止')
    await click('追踪参数')
    await click('恢复默认')
    await click('应用')
    await trace('localhost')
    await page.getByLabel('IP 版本').selectOption('6')
    await page.getByLabel('追踪目标').fill('127.0.0.1')
    await click('开始追踪')
    await expectText('目标地址和所选 IP 版本不匹配')
    const input = page.getByLabel('追踪目标')
    for (const [url, host] of [
      ['http://baidu.com/', 'baidu.com'],
      ['wss://123.11.22.33/12/123431/123', '123.11.22.33'],
    ]) {
      await input.evaluate((el, url) => {
        const data = new DataTransfer()
        data.setData('text/plain', url)
        el.dispatchEvent(
          new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }),
        )
      }, url)
      assert.equal(await input.inputValue(), host)
    }
    await input.fill('wss://[::1]:443/path?secret=test')
    await click('开始追踪')
    await page.locator('tbody tr').filter({ hasText: '::1' }).first().waitFor()
    await button('开始追踪').waitFor()
    assert.equal(await input.inputValue(), '::1')
    await input.fill('https:///missing-host')
    await click('开始追踪')
    await expectText('目标格式无效')
    assert.deepEqual(errors, [])
    console.log('Electrace desktop smoke checks passed')
  } catch (e) {
    if (page && !page.isClosed()) {
      await screenshot('failure')
      console.error(
        await page
          .locator('body')
          .innerText()
          .catch(() => ''),
        page.url(),
      )
    }
    throw e
  } finally {
    await app?.close().catch(() => {})
    await fs.rm(profile, { recursive: true, force: true })
  }
}
run().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
