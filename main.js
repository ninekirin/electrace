const { tr, setLanguage } = require('./desktop/locale.mjs')
const {
  app,
  BrowserWindow,
  ipcMain,
  dialog,
  clipboard,
  session,
  shell,
  Menu,
  net,
  safeStorage,
} = require('electron')
const { writeFile, chmod } = require('node:fs/promises')
const { pathToFileURL } = require('node:url')
const path = require('node:path')
const { Geo } = require('./desktop/geo')
const { History, preferences } = require('./desktop/history')
const { TraceRunner } = require('./desktop/runner')
const { report } = require('./desktop/export')
const { diagnose } = require('./desktop/diagnostics')
const { NextTrace } = require('./desktop/nexttrace')
const { options } = require('./trace')
const { CredentialStore, tokenValue, checkProvider } = require('./desktop/credentials')
const { LookupService, reverseIP, httpLookup, bgpOrigins } = require('./desktop/lookups')
const { AppleMaps } = require('./desktop/apple')
const { DatabaseUpdates } = require('./desktop/updates')
const maps = new AppleMaps(app)

const entry = path.join(__dirname, 'dist', 'index.html')
const profile = app.getPath('userData')
let folder
try {
  folder = require('./desktop/data-dir').databaseFolder(profile)
} catch {
  folder = { dest: path.join(profile, 'electrace-data', 'geo'), errors: {} }
}
const geo = new Geo(undefined, folder.dest)
Object.assign(geo.fallbacks, folder.errors)
const next = new NextTrace(app.getPath('userData'))
const vault = new CredentialStore(path.join(app.getPath('userData'), 'credentials'), safeStorage)
const serviceFetch = (url, opts) =>
  session.defaultSession.fetch(url, {
    ...opts,
    headers: {
      ...opts.headers,
      'User-Agent': 'Electrace/' + app.getVersion() + ' (' + process.platform + ')',
    },
  })
const updates = new DatabaseUpdates(geo, serviceFetch)
const lookups = new LookupService({ geo, next, vault, fetch: serviceFetch })
const runner = new TraceRunner(geo, {
  next,
  lookups,
  origin: (...args) => require('./desktop/origin').locateOrigin(...args, { ask: askOrigin }),
})
let store,
  current,
  rechecked,
  win,
  storeError = ''
const links = {
  db: 'https://db-ip.com/',
  osm: 'https://www.openstreetmap.org/copyright',
  natural: 'https://www.naturalearthdata.com/',
  cc: 'https://creativecommons.org/licenses/by/4.0/',
  issue: 'https://www.openstreetmap.org/fixthemap',
  next: 'https://github.com/nxtrace/NTrace-core/releases/tag/v1.7.7',
  ip2region: 'https://github.com/lionsoul2014/ip2region',
  ipinfo: 'https://ipinfo.io/developers/ipinfo-lite-database',
  ipinfoHome: 'https://ipinfo.io/',
  mirror: 'https://github.com/Alice39s/ipinfo-csv-lite/releases',
  dbipCity: 'https://db-ip.com/db/download/ip-to-city-lite',
  dbipAsn: 'https://db-ip.com/db/download/ip-to-asn-lite',
  sharealike: 'https://creativecommons.org/licenses/by-sa/4.0/',
  appleLegal: 'https://www.apple.com/legal/internet-services/maps/',
  ipsb: 'https://ip.sb/api/',
  ipip: 'https://www.ipip.net/document/api_city.html',
  nextv4: 'https://api.nxtrace.org/v4/api-tokens',
  nextdata: 'https://github.com/nxtrace/NTrace-core/blob/main/README_zh_CN.md',
}

async function askOrigin(signal) {
  const owner = win
  if (!owner || owner.isDestroyed() || signal.aborted) return false
  const { response } = await dialog.showMessageBox(owner, {
    type: 'question',
    message: tr('允许查询公网出口 IP 吗？'),
    detail: tr('ipify 或 IP.SB 会看到出口 IP。位置在本机查询。'),
    buttons: [tr('允许'), tr('仅本地')],
    defaultId: 1,
    cancelId: 1,
    signal,
  })
  if (signal.aborted || owner !== win) return false
  store.setSettings({ ...store.getSettings(), locateOrigin: response === 0 ? 'on' : 'local' })
  return response === 0
}

async function proxy(enabled) {
  await session.defaultSession.setProxy(
    enabled ? { mode: 'fixed_servers', proxyRules: 'http://127.0.0.1:7890' } : { mode: 'system' },
  )
}
let recheckSequence = 0
function cancelRecheck() {
  recheckSequence++
  lookups.cancel('recheck')
}
function register() {
  // Only the top-level, local application frame can call these methods.
  function handle(name, fn) {
    ipcMain.handle(name, async (event, ...args) => {
      if (
        !win ||
        event.sender !== win.webContents ||
        event.senderFrame !== win.webContents.mainFrame ||
        event.senderFrame.url !== pathToFileURL(entry).href
      )
        throw Error(tr('请求来源无效'))
      try {
        return { value: await fn(...args) }
      } catch (e) {
        return { error: e.message || tr('操作失败') }
      }
    })
  }
  handle('boot', async () => ({
    version: app.getVersion(),
    platform: process.platform,
    ...geo.dataStatus(),
    storeError,
    settings: store.getSettings(),
    history: store.list(),
    next: await next.status(),
    credentials: await vault.status(),
    appleMaps: maps.supported,
  }))
  handle('diagnose', async ({ host, address, dnsFailed, resolveDNS, config }) => {
    const { family, iface, engine } = options(config)
    return diagnose({
      host,
      address,
      dnsFailed,
      resolveDNS: resolveDNS === true,
      family,
      iface,
      engine,
      online: net.isOnline(),
      nextPath: next.file,
    })
  })
  handle('engine', async (mode) => {
    if (runner.controller) throw Error(tr('请先停止追踪'))
    if (!['import', 'download'].includes(mode)) throw Error(tr('无效的安装方式'))
    const owner = win
    let file
    if (mode === 'import') {
      const result = await dialog.showOpenDialog(owner, {
        title: tr('选择官方 NextTrace v1.7.7 可执行文件'),
        properties: ['openFile'],
      })
      if (result.canceled) return
      file = result.filePaths[0]
    }
    return next.install({
      file,
      fetch: (url, opts) => session.defaultSession.fetch(url, opts),
      progress: (n) => {
        if (!owner.isDestroyed()) owner.webContents.send('download-progress', n)
      },
    })
  })
  handle('checkDatabases', () => updates.check())
  handle('cancelUpdate', () => updates.cancel())
  handle('updateDatabase', async (key) => {
    if (runner.controller) throw Error(tr('请先停止追踪'))
    if (typeof key !== 'string') throw Error(tr('数据库类型无效'))
    const owner = win
    return updates.install(key, (value) => {
      if (owner === win && !owner.isDestroyed() && !owner.webContents.isDestroyed())
        owner.webContents.send('database-progress', value)
    })
  })
  handle('database', async (name, restore) => {
    if (updates.busy) throw Error(tr('正在更新数据库'))
    if (runner.controller) throw Error(tr('请先停止追踪'))
    if (!['asn', 'city', 'overlay', 'ipinfo', 'v4', 'v6'].includes(name) || typeof restore !== 'boolean')
      throw Error(tr('无效数据库类型'))
    let file
    if (!restore) {
      const type = name === 'v4' || name === 'v6' ? 'XDB' : 'MMDB'
      const result = await dialog.showOpenDialog(win, {
        title: tr('选择可信来源的 {type}', { type }),
        properties: ['openFile'],
        filters: [{ name: type, extensions: [type.toLowerCase()] }],
      })
      if (result.canceled) return
      file = result.filePaths[0]
    }
    await geo.install(name, file)
    return geo.dataStatus()
  })
  handle('settings', async (input) => {
    const value = preferences(input)
    if (store.getSettings().proxy !== value.proxy) await proxy(value.proxy)
    const stored = store.setSettings(value)
    language(stored.language)
    geo.templates = stored.templates
    geo.asnDisplay = stored.asnDisplay
    return stored
  })
  handle('credential', async (provider, action, value) => {
    checkProvider(provider)
    if (runner.controller) throw Error(tr('请先停止追踪'))
    lookups.cancel()
    return vault.change(provider, action, value)
  })
  handle('testCredential', async (provider, entry) => {
    checkProvider(provider)
    const token = entry ? tokenValue(entry) : await vault.read(provider)
    if (!token) throw Error(tr('请填写有效的 API Token'))
    const value = await httpLookup({
      provider,
      ip: '1.2.4.8',
      token,
      lang: store.getSettings().language,
      fetch: serviceFetch,
    })
    return value.error || 'ok'
  })
  handle('query', (value, sequence) => {
    lookups.cancel('query')
    const owner = win
    return lookups.single(value, store.getSettings(), (result) => {
      if (
        Number.isSafeInteger(sequence) &&
        owner === win &&
        !owner.isDestroyed() &&
        !owner.webContents.isDestroyed()
      )
        owner.webContents.send('query-progress', sequence, result)
    })
  })
  handle('cancelQuery', () => lookups.cancel('query'))
  handle('cancelRecheck', cancelRecheck)
  handle('appleMap', (payload) => maps.update(win, payload))
  handle('ptr', (value) => reverseIP(value))
  handle('bgp', (value) => bgpOrigins(value, serviceFetch))
  handle('preview', (ip, mapping) => geo.preview(ip, mapping))
  handle('start', async (input, sequence) => {
    if (updates.busy) throw Error(tr('正在更新数据库'))
    cancelRecheck()
    const owner = win
    let previousCount = -1
    const run = await runner.start(
      input,
      (progress) => {
        // Avoid copying every old round across IPC for every new hop.
        if (!owner.isDestroyed()) {
          owner.webContents.send(
            'progress',
            sequence,
            previousCount === progress.previous.length ? { ...progress, previous: undefined } : progress,
          )
          previousCount = progress.previous.length
        }
      },
      store.getSettings(),
    )
    if (owner !== win) return
    current = run
    rechecked = undefined
    try {
      store.add(run)
    } catch {
      run.warning = '本次记录未能保存，请检查磁盘空间'
    }
    return { ...run, originMode: store.getSettings().locateOrigin }
  })
  handle('stop', () => runner.stop())
  handle('list', () => store.list())
  handle('load', (id) => store.get(id))
  handle('relocalize', async (id, restore) => {
    const source = current?.id === id ? current : store.get(id)
    if (!source || runner.controller) throw Error(tr('记录不可用'))
    cancelRecheck()
    const sequence = recheckSequence
    const result = restore ? undefined : await lookups.recheck(source, store.getSettings())
    if (sequence !== recheckSequence) return source
    rechecked = result
    return rechecked || source
  })
  handle('change', (action, id) => store.change(action, id))
  handle('copy', (text) => {
    if (typeof text !== 'string' || text.length > 128000) throw Error(tr('内容无效'))
    clipboard.writeText(text)
  })
  handle('link', (key) => {
    if (Object.hasOwn(links, key)) return shell.openExternal(links[key])
  })
  handle('export', async (id, format, hide, copy, checkedAt) => {
    const source = current?.id === id ? current : store.get(id)
    const run = checkedAt
      ? source && rechecked?.id === id && rechecked.checkedAt === checkedAt
        ? rechecked
        : null
      : source
    if (!run) throw Error(tr('记录已不存在'))
    const content = report(run, format, hide, store.getSettings().geoDisplay)
    if (copy) {
      clipboard.writeText(content)
      return true
    }
    const result = await dialog.showSaveDialog(win, {
      title: tr('导出追踪结果'),
      defaultPath:
        'Electrace-' + new Date(run.started).toISOString().replace(/[:.]/g, '-') + '.' + format,
      filters: [{ name: format.toUpperCase(), extensions: [format] }],
    })
    if (result.canceled) return false
    await writeFile(result.filePath, content, { mode: 0o600 })
    return true
  })
}
function language(value) {
  setLanguage(value)
  if (process.platform !== 'darwin') return
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      {
        label: 'Electrace',
        submenu: [
          { label: tr('关于 Electrace'), role: 'about' },
          {
            label: tr('偏好设置…'),
            accelerator: 'Cmd+,',
            click: () => win?.webContents.send('open-settings'),
          },
          { type: 'separator' },
          { label: tr('隐藏 Electrace'), role: 'hide' },
          { label: tr('隐藏其他应用'), role: 'hideOthers' },
          { label: tr('全部显示'), role: 'unhide' },
          { type: 'separator' },
          { label: tr('退出 Electrace'), role: 'quit' },
        ],
      },
      {
        label: tr('编辑'),
        submenu: [
          { label: tr('撤销'), role: 'undo' },
          { label: tr('重做'), role: 'redo' },
          { type: 'separator' },
          { label: tr('剪切'), role: 'cut' },
          { label: tr('复制'), role: 'copy' },
          { label: tr('粘贴'), role: 'paste' },
          { label: tr('全选'), role: 'selectAll' },
        ],
      },
      {
        label: tr('显示'),
        submenu: [
          { label: tr('实际大小'), role: 'resetZoom' },
          { label: tr('放大'), role: 'zoomIn' },
          { label: tr('缩小'), role: 'zoomOut' },
          { type: 'separator' },
          { label: tr('切换全屏'), role: 'togglefullscreen' },
        ],
      },
      {
        label: tr('窗口'),
        role: 'windowMenu',
        submenu: [
          { label: tr('最小化'), role: 'minimize' },
          { label: tr('缩放'), role: 'zoom' },
          { label: tr('关闭窗口'), role: 'close' },
          { type: 'separator' },
          { label: tr('全部移到前面'), role: 'front' },
        ],
      },
    ]),
  )
}
function open() {
  const mac = process.platform === 'darwin'
  const window = (win = new BrowserWindow({
    title: 'Electrace',
    icon: path.join(__dirname, 'assets', 'icon.png'),
    width: 1260,
    height: 850,
    minWidth: 870,
    minHeight: 625,
    show: false,
    backgroundColor: '#0e1117',
    autoHideMenuBar: true,
    ...(mac ? { titleBarStyle: 'hiddenInset', trafficLightPosition: { x: 18, y: 22 } } : {}),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
    },
  }))
  window.webContents.setUserAgent(
    'Electrace/' + app.getVersion() + ' (' + process.platform + ' desktop)',
  )
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  window.webContents.on('will-navigate', (e) => e.preventDefault())
  window.webContents.on('did-start-navigation', () => {
    runner.stop()
    updates.cancel()
    lookups.cancel()
    maps.close()
  })
  window.webContents.on('render-process-gone', () => {
    runner.stop()
    updates.cancel()
    lookups.cancel()
    maps.close()
  })
  window.on('close', () => maps.close())
  window.on('closed', () => {
    if (win === window) {
      runner.stop()
      updates.cancel()
      lookups.cancel()
      win = null
      current = null
      rechecked = null
    }
  })
  window.once('ready-to-show', () => window.show())
  window.loadFile(entry)
}
app
  .whenReady()
  .then(async () => {
    const dbPath = path.join(app.getPath('userData'), 'history.sqlite')
    try {
      store = new History(dbPath)
      if (process.platform !== 'win32') await chmod(dbPath, 0o600)
    } catch {
      store?.close()
      store = new History(':memory:')
      storeError = '无法打开本地历史库。记录和设置仅在本次运行中有效。'
    }
    session.defaultSession.setPermissionRequestHandler((_contents, _permission, answer) => answer(false))
    session.defaultSession.setPermissionCheckHandler(() => false)
    await Promise.all([geo.load(), proxy(store.getSettings().proxy)])
    geo.templates = store.getSettings().templates
    geo.asnDisplay = store.getSettings().asnDisplay
    language(store.getSettings().language)
    if (process.platform !== 'darwin') Menu.setApplicationMenu(null)
    register()
    open()
    app.on('activate', () => {
      if (!win) open()
    })
  })
  .catch((error) => {
    dialog.showErrorBox(tr('Electrace 启动失败'), error.message)
    app.quit()
  })
app.on('before-quit', () => {
  runner.stop()
  lookups.cancel()
})
app.on('will-quit', () => store?.close())
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
