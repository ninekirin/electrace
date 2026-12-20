// Only public, fixed metadata endpoints are consulted. The renderer never supplies
// URLs, file names, sizes or digests. A metadata check does not download a database.
const path = require('node:path')
const fs = require('node:fs/promises')
const { createWriteStream } = require('node:fs')
const { createGunzip } = require('node:zlib')
const { createHash } = require('node:crypto')
const { pipeline } = require('node:stream/promises')
const { tr } = require('./locale.mjs')

const MB = 1024 * 1024
const endpoints = {
  city: 'https://db-ip.com/db/download/ip-to-city-lite',
  asn: 'https://db-ip.com/db/download/ip-to-asn-lite',
  ipinfo: 'https://api.github.com/repos/Alice39s/ipinfo-csv-lite/releases/latest',
  region: 'https://api.github.com/repos/lionsoul2014/ip2region/contents/data',
}
function invalid() {
  throw Error(tr('更新信息或文件校验失败，已保留原数据库。'))
}
function bytes(entry, limit) {
  if (!Number.isSafeInteger(entry?.size) || entry.size < 1024 || entry.size > limit) invalid()
  return entry.size
}
function dbip(key, html) {
  if (!['city', 'asn'].includes(key)) invalid()
  // DB-IP publishes the SHA1SUM of the unpacked MMDB separately from its CSV.
  // Only take the digest of the block containing the expected MMDB download.
  const base = 'https://download.db-ip.com/free/dbip-' + key + '-lite-'
  const link = html.match(
    /href=["'](https:\/\/download\.db-ip\.com\/free\/dbip-(?:city|asn)-lite-(20\d\d-(?:0[1-9]|1[0-2]))\.mmdb\.gz)["']/i,
  )
  if (!link || link[1] !== base + link[2] + '.mmdb.gz') invalid()
  const block = html
    .slice(0, link.index)
    .split(/SHA1SUM/i)
    .at(-1)
  const sum = block?.match(/^\s*<\/dt>\s*<dd[^>]*>\s*([0-9a-f]{40})\s*<\/dd>/i)?.[1]
  if (!sum || block.length > 1024) invalid()
  return {
    key,
    version: link[2],
    url: link[1],
    compressed: true,
    algorithm: 'sha1',
    digest: sum.toLowerCase(),
    limit: key === 'asn' ? 64 * MB : 256 * MB,
  }
}
function ipinfo(meta) {
  const version = /^\d+\.\d+\.\d+-(20\d\d-\d\d-\d\d)$/.exec(meta?.tag_name)?.[1]
  if (
    !version ||
    meta.draft ||
    meta.prerelease ||
    !Array.isArray(meta.assets) ||
    new Date(version).toISOString().slice(0, 10) !== version
  )
    invalid()
  const entry = meta.assets.find((a) => a.name === 'ipinfo-lite.mmdb')
  const limit = 100 * MB
  const size = bytes(entry, limit)
  if (!/^sha256:[a-f0-9]{64}$/.test(entry.digest)) invalid()
  const url =
    'https://github.com/Alice39s/ipinfo-csv-lite/releases/download/' +
    meta.tag_name +
    '/ipinfo-lite.mmdb'
  return { key: 'ipinfo', version, url, size, limit, algorithm: 'sha256', digest: entry.digest.slice(7) }
}
function xdb(key, list) {
  if (!['v4', 'v6'].includes(key) || !Array.isArray(list)) invalid()
  const name = 'ip2region_' + key + '.xdb'
  const entry = list.find((x) => x?.name === name && x.type === 'file')
  const limit = 128 * MB
  const size = bytes(entry, limit)
  if (!/^[a-f0-9]{40}$/.test(entry.sha)) invalid()
  const url = 'https://raw.githubusercontent.com/lionsoul2014/ip2region/master/data/' + name
  return { key, url, size, limit, algorithm: 'sha1', blob: true, digest: entry.sha }
}
function digest(entry) {
  const hash = createHash(entry.algorithm)
  if (entry.blob) hash.update('blob ' + entry.size + '\0')
  return hash
}
async function metadata(url, fetch, signal) {
  const response = await fetch(url, {
    credentials: 'omit',
    cache: 'no-store',
    redirect: 'error',
    signal,
  })
  if (!response.ok || !response.body) {
    await response.body?.cancel()
    throw Error('HTTP ' + response.status)
  }
  let length = 0
  const parts = []
  for await (const chunk of response.body) {
    length += chunk.length
    if (length > MB) invalid()
    parts.push(chunk)
  }
  return Buffer.concat(parts).toString('utf8')
}
async function download(entry, fetch, file, signal, progress) {
  const response = await fetch(entry.url, {
    credentials: 'omit',
    cache: 'no-store',
    redirect: entry.key === 'ipinfo' ? 'follow' : 'error',
    signal,
  })
  if (!response.ok || !response.body) {
    await response.body?.cancel()
    throw Error(tr('下载失败 HTTP {status}', { status: response.status }))
  }
  const total = entry.size || Number(response.headers.get('content-length')) || 0
  const hash = digest(entry)
  let received = 0,
    expanded = 0,
    last = 0
  const transfer = async function* (source) {
    for await (const chunk of source) {
      received += chunk.length
      if (received > (entry.size || entry.limit)) invalid()
      if (Date.now() - last > 130) {
        last = Date.now()
        progress({ received, total })
      }
      yield chunk
    }
  }
  const validate = async function* (source) {
    for await (const chunk of source) {
      expanded += chunk.length
      if (expanded > entry.limit) invalid()
      hash.update(chunk)
      yield chunk
    }
  }
  // Use a private staging file. Validation and activation occur only after
  // both the byte stream and decompressor have finished successfully.
  await pipeline(
    response.body,
    transfer,
    ...(entry.compressed ? [createGunzip()] : []),
    validate,
    createWriteStream(file, { flags: 'wx', mode: 0o600 }),
    { signal },
  )
  if ((entry.size && entry.size !== received) || hash.digest('hex') !== entry.digest) invalid()
  progress({ received, total: received })
}

class DatabaseUpdates {
  constructor(geo, fetch) {
    this.geo = geo
    this.fetch = fetch
    this.entries = new Map()
  }
  get busy() {
    return !!this.controller
  }
  start() {
    if (this.busy) throw Error(tr('正在更新数据库'))
    this.controller = new AbortController()
    return this.controller.signal
  }
  cancel() {
    this.controller?.abort()
  }
  status(entry) {
    const { key, version } = entry
    const status = this.geo.dataStatus()
    if (status.custom[key] || status.fallbacks[key]) return 'manual'
    if (entry.blob) {
      const buffer = this.geo.index[Number(key[1])]?.buffer
      return buffer &&
        buffer.length === entry.size &&
        digest(entry).update(buffer).digest('hex') === entry.digest
        ? 'current'
        : 'changed'
    }
    const current = key === 'ipinfo' ? status.ipinfoDate : status.databases[key]
    return current && current >= version ? 'current' : 'available'
  }
  async check() {
    const signal = this.start()
    this.entries.clear()
    const result = {}
    try {
      await Promise.all(
        Object.entries(endpoints).map(async ([id, url]) => {
          const names = id === 'region' ? ['v4', 'v6'] : [id]
          try {
            const text = await metadata(
              url,
              this.fetch,
              AbortSignal.any([signal, AbortSignal.timeout(15000)]),
            )
            const body = ['ipinfo', 'region'].includes(id) ? JSON.parse(text) : text
            for (const key of names) {
              const entry =
                id === 'region' ? xdb(key, body) : id === 'ipinfo' ? ipinfo(body) : dbip(key, body)
              const state = this.status(entry)
              this.entries.set(key, entry)
              const version =
                entry.version ||
                (state === 'current' ? this.geo.dataStatus().regions[Number(key[1])] : undefined)
              result[key] = { state, version, size: entry.size }
            }
          } catch {
            for (const key of names) if (!result[key]) result[key] = { state: 'unavailable' }
          }
        }),
      )
      if (signal.aborted) {
        this.entries.clear()
        return
      }
      this.checkedAt = Date.now()
      return result
    } finally {
      this.controller = null
    }
  }
  async install(key, progress = () => {}) {
    const entry = this.entries.get(key)
    if (
      !entry ||
      Date.now() - this.checkedAt > 30 * 60 * 1000 ||
      !['changed', 'available'].includes(this.status(entry))
    )
      throw Error(tr('请重新检查更新。自定义库不会被覆盖。'))
    const signal = this.start()
    const timeout = AbortSignal.timeout(300000)
    const combined = AbortSignal.any([timeout, signal])
    let folder
    try {
      await fs.mkdir(this.geo.userFolder, { recursive: true })
      folder = await fs.mkdtemp(path.join(this.geo.userFolder, '.download-'))
      const file = path.join(folder, 'data')
      await download(entry, this.fetch, file, combined, progress)
      combined.throwIfAborted()
      await this.geo.activateUpdate(key, file, entry.version, combined)
      this.entries.delete(key)
      return this.geo.dataStatus()
    } catch (error) {
      if (signal.aborted) return
      if (timeout.aborted) throw Error(tr('下载超时，已保留原数据库。'))
      if (['ENOSPC', 'EPERM', 'EACCES', 'EROFS'].includes(error.code))
        throw Error(tr('无法保存数据库，请检查可用空间和目录权限。'))
      if (
        error.message === tr('更新信息或文件校验失败，已保留原数据库。') ||
        error.message === tr('下载的版本没有更新，已保留原数据库。')
      )
        throw error
      throw Error(tr('更新失败，已保留原数据库。请检查网络和代理。'))
    } finally {
      try {
        if (folder) await fs.rm(folder, { recursive: true, force: true })
      } finally {
        this.controller = null
      }
    }
  }
}
module.exports = { DatabaseUpdates, dbip, ipinfo, xdb, download }
