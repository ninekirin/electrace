const path = require('node:path')
const fs = require('node:fs')

// The native window pointer is obtained here and is never sent over IPC.
function mapPayload(payload, zoom = 1) {
  if (payload === null) return { close: true }
  if (payload?.hide === true) return { hide: true }
  if (!payload || !Array.isArray(payload.points) || payload.points.length > 256)
    throw Error('地图数据无效')
  const bound = (n, min, max) => {
    if (!Number.isFinite(n) || n < min || n > max) throw Error('地图数据无效')
    return n
  }
  const integer = (n, min, max) => {
    if (!Number.isInteger(n)) throw Error('地图数据无效')
    return bound(n, min, max)
  }
  const frame = {}
  for (const key of ['x', 'y', 'width', 'height']) frame[key] = bound(payload[key], 0, 32768) * zoom
  return {
    ...frame,
    preview: payload.preview === true,
    route: String(payload.route || '').slice(0, 100),
    dark: !!payload.dark,
    hybrid: !!payload.hybrid,
    selected: integer(payload.selected, 0, 64),
    fit: integer(payload.fit, 0, 1e8),
    points: payload.points.map((p, i) => ({
      hop: integer(p.hop, i === 0 && p.origin === true ? 0 : 1, 64),
      lat: bound(p.lat, -90, 90),
      lon: bound(p.lon, -180, 180),
      primary: !!p.primary,
      title: String(p.title || '')
        .replace(/[\x00-\x1f]/g, '')
        .slice(0, 120),
    })),
  }
}
class AppleMaps {
  constructor(app) {
    this.file = app.isPackaged
      ? path.join(process.resourcesPath, 'ElectraceMap.node')
      : path.join(__dirname, '..', '.cache', 'native', 'ElectraceMap.node')
    this.supported = process.platform === 'darwin' && fs.existsSync(this.file)
  }
  relay(state) {
    if (!this.owner || this.owner.isDestroyed() || this.owner.webContents.isDestroyed()) return
    const changes = [
      state.previewStatus,
      state.previewId,
      state.rendered,
      !!state.frames,
      !!state.loaded,
      !!state.started,
      state.visible,
      state.onscreen,
      state.points,
      state.lines,
    ].join()
    if (state.preview || state.selected || this.rendered !== changes) {
      this.rendered = changes
      this.owner.webContents.send('apple-state', state)
    }
  }
  update(win, payload) {
    if (!this.supported) throw Error('此构建不支持 Apple 地图')
    if (payload === null) return this.close()
    const data = mapPayload(payload, win.webContents.getZoomFactor())
    try {
      this.addon ??= require(this.file)
      this.owner = win
      const state = JSON.parse(
        this.addon.update(win.getNativeWindowHandle(), Buffer.from(JSON.stringify(data))),
      )
      this.relay(state)
      this.poll(state, data.preview)
      // Large snapshot data already crossed IPC once via the state event.
      const { preview, ...status } = state
      return status
    } catch {
      this.close()
      throw Error('Apple 地图加载失败')
    }
  }
  poll(state, preview) {
    clearTimeout(this.timer)
    if (!state.visible) return
    this.timer = setTimeout(
      () => {
        if (!this.owner || this.owner.isDestroyed()) {
          this.close()
          return
        }
        try {
          const next = JSON.parse(this.addon.state())
          this.relay(next)
          this.poll(next, preview)
        } catch {
          this.close()
        }
      },
      preview && state.previewStatus === 1 ? 1200 : 160,
    )
    this.timer.unref()
  }
  close() {
    clearTimeout(this.timer)
    this.timer = undefined
    if (this.addon && this.owner && !this.owner.isDestroyed()) {
      try {
        this.addon.update(this.owner.getNativeWindowHandle(), Buffer.from('{"close":true}'))
      } catch {}
    }
    this.owner = undefined
    this.rendered = undefined
  }
}
module.exports = { AppleMaps, mapPayload }
