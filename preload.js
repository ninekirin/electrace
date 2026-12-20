const { contextBridge, ipcRenderer } = require('electron')
const api = {}
for (const key of [
  'boot',
  'settings',
  'start',
  'stop',
  'query',
  'ptr',
  'bgp',
  'credential',
  'testCredential',
  'cancelQuery',
  'cancelRecheck',
  'appleMap',
  'list',
  'change',
  'load',
  'copy',
  'export',
  'link',
  'diagnose',
  'engine',
  'database',
  'checkDatabases',
  'updateDatabase',
  'cancelUpdate',
  'preview',
  'relocalize',
]) {
  api[key] = async (...args) => {
    const reply = await ipcRenderer.invoke(key, ...args)
    if (reply.error) throw Error(reply.error)
    return reply.value
  }
}
api.onSettings = (cb) => {
  const listener = () => cb()
  ipcRenderer.on('open-settings', listener)
  return () => ipcRenderer.removeListener('open-settings', listener)
}
api.onAppleState = (cb) => {
  const listener = (_, state) => cb(state)
  ipcRenderer.on('apple-state', listener)
  return () => ipcRenderer.removeListener('apple-state', listener)
}
api.onQueryProgress = (cb) => {
  const listener = (_, sequence, result) => cb(sequence, result)
  ipcRenderer.on('query-progress', listener)
  return () => ipcRenderer.removeListener('query-progress', listener)
}
api.onProgress = (cb) => {
  const listener = (_, sequence, value) => cb(sequence, value)
  ipcRenderer.on('progress', listener)
  return () => ipcRenderer.removeListener('progress', listener)
}
api.onDataProgress = (cb) => {
  const listener = (_, value) => cb(value)
  ipcRenderer.on('database-progress', listener)
  return () => ipcRenderer.removeListener('database-progress', listener)
}
api.onDownload = (cb) => {
  const listener = (_, n) => cb(n)
  ipcRenderer.on('download-progress', listener)
  return () => ipcRenderer.removeListener('download-progress', listener)
}
contextBridge.exposeInMainWorld('electrace', api)
