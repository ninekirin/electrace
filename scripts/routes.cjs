// Deterministic desktop integration. A local printf process emits canned traceroute lines.
// The app under test uses a fresh profile and only loopback / documentation addresses.
const { _electron } = require('playwright-core')
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const path = require('node:path')
const os = require('node:os')
async function test() {
  if (process.platform === 'win32') throw Error('The synthetic engine needs /usr/bin/printf')
  const profile = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'electrace-routes-')))
  const dir = path.resolve('.cache/shots')
  const errors = []
  let app, page
  const shot = async (name) => page.screenshot({ path: path.join(dir, name + '.png'), scale: 'css' })
  const click = async (name) => page.getByRole('button', { name, exact: true }).first().click()
  const see = async (name) => page.getByText(name, { exact: true }).first().waitFor()
  try {
    await fs.mkdir(dir, { recursive: true })
    app = await _electron.launch({
      executablePath: process.env.ELECTRACE_BINARY || require('electron'),
      args: [...(process.env.ELECTRACE_BINARY ? [] : ['.']), '--user-data-dir=' + profile],
      timeout: 20000,
    })
    page = await app.firstWindow()
    page.setDefaultTimeout(7000)
    page.on('pageerror', (e) => errors.push(e.message))
    await page.locator('.command').waitFor()
    assert.equal(await app.evaluate(({ app }) => app.getPath('userData')), profile)
    await app.evaluate(async ({ app }) => {
      const requireLocal = process
        .getBuiltinModule('node:module')
        .createRequire(app.getAppPath() + '/main.js')
      const { routeSource } = requireLocal('./desktop/origin.js')
      if ((await routeSource('127.0.0.1', AbortSignal.timeout(2000))) !== '127.0.0.1')
        throw Error('Bad route source')
      const { TraceRunner } = requireLocal('./desktop/runner.js')
      globalThis.tried = []
      const stars = '  1  * * *\n  2  * * *\n  3  * * *\n'
      const reached = '  1  192.0.2.5  0.37 ms\n  2  *\n  3  127.0.0.1  3.2 ms\n'
      const different = '  1  192.0.2.9  0.68 ms\n  2  *\n  3  127.0.0.1  5.7 ms\n'
      globalThis.samples = [stars, reached, reached, different, stars]
      TraceRunner.prototype.command = async function (ip, config) {
        if (ip !== '127.0.0.1') throw Error('Unexpected target')
        this.launch = (_file, _args, options) => {
          globalThis.tried.push({ ip, config })
          return requireLocal('node:child_process').spawn(
            '/usr/bin/printf',
            ['%s', globalThis.samples.shift()],
            options,
          )
        }
        return { file: '/usr/bin/printf', args: [] }
      }
    })
    await page.getByLabel('追踪目标').fill('127.0.0.1')
    await click('开始追踪')
    await see('3 跳均未响应')
    await see('换用 ICMP 重试')
    assert.equal(await app.evaluate(() => globalThis.tried.length), 1)
    await shot('retry')
    await click('换用 ICMP 重试')
    await see('已到达')
    assert.equal(await page.getByText(/途中有.*跳未响应/).count(), 0)
    assert.equal(await page.locator('.network-notice .retry').count(), 0)
    const tried = await app.evaluate(() => globalThis.tried)
    assert.deepEqual(
      tried.map(({ config: c }) => [c.protocol, c.duration, c.probes]),
      [
        ['default', 0, 3],
        ['icmp', 0, 1],
      ],
    )
    assert.equal(
      (await page.evaluate(() => window.electrace.boot())).settings.config.protocol,
      'default',
    )
    await click('对比上次')
    await see('变化 (ms)')
    assert.equal(await page.locator('.change-cell.resumed').count(), 2)
    await see('应答跳数 0 → 2')
    await shot('retry-diff')
    await click('结束对比')
    await click('追踪参数')
    await click('3 轮')
    await click('应用')
    await page.locator('dialog').waitFor({ state: 'hidden' })
    await click('开始追踪')
    await see('本轮 3 跳均未响应')
    await see('换用 UDP 重试')
    await click('稳定性')
    await page.locator('.stability tbody tr').nth(2).waitFor()
    await see('查看最近变化 · 第 2 轮')
    await shot('intermittent')
    await click('查看最近变化 · 第 2 轮')
    await see('192.0.2.9')
    await see('已到达')
    assert.equal(await page.getByText(/途中有.*跳未响应/).count(), 0)
    assert.equal(await page.locator('.network-notice .retry').count(), 0)
    await click('对比前一轮')
    await page.locator('.change-cell.disjoint', { hasText: '地址变化' }).waitFor()
    await page.locator('.change-cell.same', { hasText: '+2.5' }).waitFor()
    await shot('round-diff')
    await page.getByLabel('查看轮次').selectOption('3')
    assert.equal(await page.locator('.change-cell.timeout').count(), 2)
    await page.getByLabel('查看轮次').selectOption('1')
    assert.equal(await page.locator('.compare-note').count(), 0)
    assert.equal(await app.evaluate(() => globalThis.tried.length), 5)
    assert.deepEqual(errors, [])
    console.log(
      'Verified warning, manual retry, unchanged defaults, history comparison and intermittent replies across three samples',
    )
  } catch (e) {
    if (page) await shot('routes-error').catch(() => {})
    throw e
  } finally {
    if (app) await app.close()
    await fs.rm(profile, { recursive: true, force: true })
  }
}
test().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
