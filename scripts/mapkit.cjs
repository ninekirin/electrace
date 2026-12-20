const { _electron } = require('playwright-core')
const assert = require('node:assert/strict')
const os = require('node:os')
const fs = require('node:fs/promises')
const path = require('node:path')

async function verify() {
  if (process.platform !== 'darwin') {
    console.log('Native Apple Maps tests require macOS.')
    return
  }
  const profile = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'electrace-maps-')))
  let app
  try {
    app = await _electron.launch({
      executablePath: process.env.ELECTRACE_BINARY || require('electron'),
      args: [...(process.env.ELECTRACE_BINARY ? [] : ['.']), '--user-data-dir=' + profile],
      timeout: 20000,
    })
    const page = await app.firstWindow()
    page.setDefaultTimeout(9000)
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    app.process().stderr.on('data', (d) => {
      if (/Exception|Error:|MapKit|NSView|does not recognize|uncaught/i.test(String(d)))
        console.error(String(d).slice(0, 500))
    })
    const click = (name) => page.getByRole('button', { name, exact: true }).click()
    const title = (name) => page.getByTitle(name, { exact: true }).first().click()
    const state = async () => page.locator('.apple-canvas').evaluate((el) => ({ ...el.dataset }))
    await page.bringToFront()
    await click('查看示例路线')
    await click('离线地图')
    await click('Apple 地图')
    await page.locator('.apple-canvas[data-visible=true]').waitFor()
    assert.equal((await state()).markers, '6')
    assert.equal((await state()).segments, '5')
    await page.waitForFunction(
      () => document.querySelector('.apple-canvas[data-rendered="1"],.apple-preview img'),
      undefined,
      { timeout: 23000 },
    )
    const live = await state()
    console.log('MapKit', live)
    if (!(await page.locator('.apple-preview img').count())) await title('切换到地图预览')
    await page.waitForFunction(() => document.querySelector('.apple-preview img')?.naturalWidth > 100)
    assert.equal(
      await page
        .locator('.apple-preview button[data-points]')
        .evaluateAll((els) => els.reduce((n, e) => n + Number(e.dataset.points), 0)),
      6,
    )
    assert.equal(await page.locator('.apple-preview button[data-points="2"]').count(), 1)
    assert.equal(await page.locator('.apple-preview polyline').count(), 5)
    assert.equal(await page.locator('.apple-preview polyline[stroke-dasharray]').count(), 1)
    const points = await page
      .locator('.apple-preview polyline')
      .evaluateAll((lines) => lines.map((line) => Array.from(line.points, (p) => [p.x, p.y])))
    console.log(
      'MapKit path samples',
      points.map((pts) => pts.length),
    )
    assert.ok(points.some((pts) => pts.length >= 4))
    await page.screenshot({ path: '.cache/shots/mapkit-preview.png', scale: 'css' })
    await page.locator('.apple-preview button', { hasText: '5' }).first().click()
    await title('返回追踪概览')
    await title('切换到交互地图')
    await click('查看第 5 跳')
    await title('适配路线')
    await click('卫星地图')
    await click('标准地图')
    await title('偏好设置')
    await page.locator('.apple-canvas[data-visible=false]').waitFor()
    await click('取消')
    await page.locator('.apple-canvas[data-visible=true]').waitFor()
    await title('展开地图')
    await page.keyboard.press('Escape')
    await click('Apple 地图')
    await click('离线地图')
    await page.locator('.apple-canvas').waitFor({ state: 'detached' })
    await page.locator('.pin').first().waitFor()
    await title('退出示例')
    await click('IP / ASN 查询')
    await click('1.1.1.1')
    await click('离线地图')
    await click('Apple 地图')
    await page.locator('.apple-canvas[data-visible=true]').waitFor()
    assert.equal((await state()).markers, '1')
    assert.equal((await state()).segments, '0')
    await click('路由追踪')
    await page.locator('.apple-canvas[data-visible=true]').waitFor()
    assert.equal((await state()).markers, '0')
    assert.deepEqual(errors, [])
    console.log('Native map, route, single IP, dialogs, resize, selection and fallback verified')
  } finally {
    await app?.close().catch(() => {})
    await fs.rm(profile, { recursive: true, force: true })
  }
}
verify().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
