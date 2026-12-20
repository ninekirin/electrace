const { tr } = require('./locale.mjs')
const fs = require('node:fs/promises')
const path = require('node:path')
const { isIP } = require('node:net')
const { Reader } = require('mmdb-lib')
const ipaddr = require('ipaddr.js')
const { canonical } = require('../trace')
const { randomUUID } = require('node:crypto')
const { RegionIndex } = require('./region')
const { templates, overlay, preview } = require('./templates')
// Managed updates live apart from both manual imports and the read-only app bundle.
const bundled = {
  city: '2026-12',
  asn: '2026-12',
  ipinfo: '2026-12-19',
  v4: '2026-12-17',
  v6: '2026-12-17',
}

const special = {
  private: '局域网',
  loopback: '本机回环',
  linkLocal: '链路本地',
  uniqueLocal: '唯一本地地址',
  carrierGradeNat: '运营商共享地址',
  multicast: '组播',
  broadcast: '广播',
  reserved: '保留地址',
  unspecified: '未指定地址',
  documentation: '文档示例',
  benchmarking: '基准测试',
  deprecatedSiteLocal: '站点本地地址',
  discard: '丢弃地址',
}
function scope(ip) {
  const address = ipaddr.process(ip)
  if (address.kind() === 'ipv4' && address.match([ipaddr.parse('198.18.0.0'), 15]))
    return '基准测试 / Fake IP'
  return special[address.range()] || ''
}

function text(value) {
  return typeof value === 'string' ? value.slice(0, 240) : ''
}
function label(place) {
  return text(place?.names?.['zh-CN']) || text(place?.names?.en)
}

async function contents(file, format, megabytes) {
  const stat = await fs.stat(file)
  if (!stat.isFile() || stat.size < 64 || stat.size > megabytes * 1024 * 1024)
    throw Error(tr('请选择不超过 {size} MB 的有效 {format} 文件', { size: megabytes, format }))
  return fs.readFile(file)
}
async function storeFile(dest, bytes) {
  if (!bytes) return fs.rm(dest, { force: true })
  await fs.mkdir(path.dirname(dest), { recursive: true })
  const tmp = dest + '.' + randomUUID() + '.tmp'
  try {
    await fs.writeFile(tmp, bytes, { mode: 0o600, flag: 'wx' })
    await fs.rename(tmp, dest)
  } finally {
    await fs.rm(tmp, { force: true })
  }
}
async function openDatabase(file, name) {
  const content = await contents(file, 'MMDB', 512)
  let reader
  try {
    reader = new Reader(content)
    const meta = reader.metadata
    if (
      meta.binaryFormatMajorVersion !== 2 ||
      ![4, 6].includes(meta.ipVersion) ||
      !Number.isFinite(meta.buildEpoch.getTime()) ||
      !(meta.searchTreeSize > 0 && meta.searchTreeSize < content.length)
    )
      throw Error()
    reader.get('1.1.1.1')
    if (meta.ipVersion === 6) reader.get('2606:4700:4700::1111')
  } catch {
    throw Error('无法读取 MMDB，请检查文件是否完整且已解压')
  }
  if (name === 'ipinfo') {
    const type = text(reader.metadata.databaseType).toLowerCase()
    if (!/ipinfo|country[_-]asn/.test(type))
      throw Error('请选择 IPinfo Lite 或 Country + ASN 的 MMDB 文件')
  } else if (name !== 'overlay' && !text(reader.metadata.databaseType).toLowerCase().includes(name))
    throw Error(name === 'city' ? '请选择 City 城市数据库' : '请选择 ASN 自治系统数据库')
  return { reader, content }
}

function networkBlock(ip, length) {
  const addr = ipaddr.parse(ip)
  const bytes = addr
    .toByteArray()
    .map((n, i) => n & (255 << (8 - Math.max(0, Math.min(8, length - i * 8)))))
  return ipaddr.fromByteArray(bytes).toString() + '/' + length
}

class Geo {
  constructor(folder = path.join(__dirname, '..', 'data'), userFolder) {
    this.folder = folder
    this.userFolder = userFolder
    this.custom = { city: false, asn: false, overlay: false, ipinfo: false, v4: false, v6: false }
    this.fallbacks = {}
    this.updated = {}
    this.templates = templates()
    this.asnDisplay = 'auto'
    this.index = {}
    this.regions = {}
    this.status = { city: '', asn: '', networks: '' }
  }
  use(name, reader, custom) {
    this[name] = reader
    if (name === 'ipinfo') this.ipinfoDate = reader.metadata.buildEpoch.toISOString().slice(0, 10)
    else if (name !== 'overlay') this.status[name] = reader.metadata.buildEpoch.toISOString().slice(0, 7)
    this.custom[name] = custom
  }
  dataStatus() {
    return {
      databases: this.status,
      regions: this.regions,
      ipinfoDate: this.ipinfoDate,
      asnDisplay: this.asnDisplay,
      custom: this.custom,
      updated: this.updated,
      fallbacks: this.fallbacks,
    }
  }
  relocalize(run) {
    // Preserve the original measurement. Deduplicate repeated addresses across MTR rounds.
    const known = new Map()
    const lookup = (ip) => {
      if (!known.has(ip)) known.set(ip, this.lookup(ip))
      return known.get(ip)
    }
    const refresh = (round) => ({
      ...round,
      hops: round.hops.map((hop) => ({ ...hop, nodes: hop.ips.map(lookup) })),
    })
    return {
      ...refresh(run),
      previous: run.previous?.map(refresh),
      destination: run.address ? lookup(run.address) : undefined,
      checkedAt: Date.now(),
      libraries: structuredClone(this.dataStatus()),
    }
  }
  updatePath(key) {
    if (!Object.hasOwn(bundled, key)) throw Error('数据库类型无效')
    return path.join(this.userFolder, 'updates', key + (key === 'v4' || key === 'v6' ? '.xdb' : '.mmdb'))
  }
  async activateUpdate(key, file, version, signal) {
    const bad = () => {
      throw Error(tr('更新信息或文件校验失败，已保留原数据库。'))
    }
    if (!Object.hasOwn(bundled, key) || this.custom[key] || this.fallbacks[key]) bad()
    const v = key === 'v4' ? 4 : key === 'v6' ? 6 : 0
    const data = v ? await contents(file, 'XDB', 128) : await openDatabase(file, key)
    const region = v ? new RegionIndex(data, v) : null
    const reader = data.reader
    const date = v
      ? region.created
      : reader.metadata.buildEpoch.toISOString().slice(0, key === 'ipinfo' ? 10 : 7)
    const current = v ? this.regions[v] : key === 'ipinfo' ? this.ipinfoDate : this.status[key]
    if ((!v && date !== version) || date > new Date(Date.now() + 86400000).toISOString().slice(0, 10))
      bad()
    if (date < bundled[key] || (current && date <= current))
      throw Error(tr('下载的版本没有更新，已保留原数据库。'))
    if (
      !v &&
      (reader.metadata.ipVersion !== 6 || !reader.get('1.1.1.1') || !reader.get('2606:4700:4700::1111'))
    )
      bad()
    signal?.throwIfAborted()
    await storeFile(this.updatePath(key), v ? data : data.content)
    if (v) {
      this.index[v] = region
      this.regions[v] = date
    } else this.use(key, reader, false)
    this.updated[key] = true
  }
  async loadUpdate(key) {
    if (!this.userFolder) return false
    const file = this.updatePath(key)
    try {
      if (key === 'v4' || key === 'v6') {
        const v = Number(key[1])
        const candidate = new RegionIndex(await contents(file, 'XDB', 128), v)
        if (candidate.created < bundled[key]) return false
        this.index[v] = candidate
        this.regions[v] = candidate.created
      } else {
        const { reader } = await openDatabase(file, key)
        if (reader.metadata.buildEpoch.toISOString().slice(0, bundled[key].length) < bundled[key])
          return false
        this.use(key, reader, false)
      }
      this.updated[key] = true
      return true
    } catch (e) {
      if (e.code !== 'ENOENT') this.fallbacks[key] = true
      return false
    }
  }
  async region(v, file, save = false) {
    const key = 'v' + v
    const index = new RegionIndex(
      await contents(file || path.join(this.folder, 'ip2region_' + key + '.xdb'), 'XDB', 128),
      v,
    )
    if (save) {
      if (!file) await fs.rm(this.updatePath(key), { force: true })
      await storeFile(path.join(this.userFolder, key + '.xdb'), file ? index.buffer : null)
      delete this.updated[key]
    }
    this.index[v] = index
    this.regions[v] = index.created
    this.custom[key] = !!file
    if (save) delete this.fallbacks[key]
  }
  async install(name, file) {
    if (!this.userFolder) throw Error('未配置数据目录')
    if (['v4', 'v6'].includes(name)) return this.region(Number(name[1]), file, true)
    if (!['city', 'asn', 'overlay', 'ipinfo'].includes(name)) throw Error('数据库类型无效')
    const dest = path.join(this.userFolder, name + '.mmdb')
    if (!file && name === 'overlay') {
      await fs.rm(dest, { force: true })
      this.custom[name] = false
      this[name] = null
      delete this.fallbacks[name]
      return
    }
    const { reader, content } = await openDatabase(file || path.join(this.folder, name + '.mmdb'), name)
    if (!file) await fs.rm(this.updatePath(name), { force: true })
    await storeFile(dest, file ? content : null)
    delete this.updated[name]
    this.use(name, reader, !!file)
    delete this.fallbacks[name]
  }
  async load() {
    if (this.userFolder) {
      try {
        const { reader } = await openDatabase(path.join(this.userFolder, 'overlay.mmdb'), 'overlay')
        this.use('overlay', reader, true)
      } catch (e) {
        if (e.code !== 'ENOENT') this.fallbacks.overlay = true
      }
    }
    await Promise.all(
      [4, 6].map(async (v) => {
        if (this.userFolder) {
          try {
            await this.region(v, path.join(this.userFolder, 'v' + v + '.xdb'))
            return
          } catch (e) {
            if (e.code !== 'ENOENT') this.fallbacks['v' + v] = true
          }
        }
        try {
          if (!(await this.loadUpdate('v' + v))) await this.region(v)
        } catch (e) {
          console.warn('ip2region:', e.message)
        }
      }),
    )
    await Promise.all(
      ['city', 'asn', 'ipinfo', 'networks'].map(async (name) => {
        try {
          if (name === 'networks') {
            const index = JSON.parse(await fs.readFile(path.join(this.folder, 'networks.json'), 'utf8'))
            this.networks = index.networks
            this.status.networks = index.release
          } else {
            if (this.userFolder) {
              try {
                const { reader } = await openDatabase(path.join(this.userFolder, name + '.mmdb'), name)
                this.use(name, reader, true)
                return
              } catch (e) {
                if (e.code !== 'ENOENT') this.fallbacks[name] = true
              }
            }
            if (await this.loadUpdate(name)) return
            const { reader } = await openDatabase(path.join(this.folder, name + '.mmdb'), name)
            this.use(name, reader, false)
          }
        } catch (e) {
          console.warn('Offline database ' + name + ':', e.message)
        }
      }),
    )
    return this
  }
  lookup(value) {
    const ip = canonical(value)
    if (!ip) throw Error('请输入有效的 IP 地址')
    const kind = scope(ip)
    if (kind) return { ip, scope: kind }
    const key = ipaddr.process(ip).toString()
    const result = { ip }
    try {
      const row = this.city?.metadata?.ipVersion === 4 && isIP(key) === 6 ? null : this.city?.get(key)
      if (row) {
        result.citySource = this.custom.city ? '自定义 City' : 'DB-IP'
        result.country = label(row.country)
        result.countryEn = text(row.country?.names?.en)
        result.code = text(row.country?.iso_code).slice(0, 2)
        result.region = label(row.subdivisions?.[0])
        result.city = label(row.city)
        result.regionEn = text(row.subdivisions?.[0]?.names?.en)
        result.cityEn = text(row.city?.names?.en)
        const { latitude: lat, longitude: lon } = row.location || {}
        if (
          Number.isFinite(lat) &&
          Number.isFinite(lon) &&
          Math.abs(lat) <= 90 &&
          Math.abs(lon) <= 180
        ) {
          result.lat = lat
          result.lon = lon
          result.coordinateSource = result.citySource
        }
      }
    } catch {
      result.geoError = true
    }
    try {
      const [row, length] =
        (this.asn?.metadata?.ipVersion === 4 && isIP(key) === 6
          ? null
          : this.asn?.getWithPrefixLength(key)) || []
      if (Number.isInteger(row?.autonomous_system_number)) {
        result.asnSource = this.custom.asn ? '自定义 ASN' : 'DB-IP'
        result.asn = row.autonomous_system_number
        result.org = text(row.autonomous_system_organization)
        result.block = networkBlock(key, length)
      }
    } catch {
      result.asnError = true
    }
    try {
      const region = this.index[isIP(key)]?.get(key)
      if (region) result.alternative = region
    } catch {
      result.regionError = true
    }
    if (this.ipinfo && (isIP(key) === 4 || this.ipinfo.metadata.ipVersion === 6)) {
      try {
        const [row, bits] = this.ipinfo.getWithPrefixLength?.(key) || [this.ipinfo.get(key)]
        if (row) {
          const rawCode = text(row.country_code || row.country)
          const code = /^[A-Z]{2}$/.test(rawCode) ? rawCode : ''
          const country = text(row.country_name || row.country)
          const asn = Number(String(row.asn || '').replace(/^AS/i, ''))
          const org = text(row.as_name)
          if (Number.isInteger(asn) && asn > 0 && asn <= 4294967295) {
            const prefer =
              this.asnDisplay === 'ipinfo' || (this.asnDisplay === 'auto' && !this.custom.asn)
            if (!result.asn || prefer) {
              result.asn = asn
              result.asnSource = this.custom.ipinfo ? 'IPinfo Local' : 'IPinfo Lite'
              if (Number.isInteger(bits)) result.block = networkBlock(key, bits)
              else delete result.block
              if (org) result.org = org
              else delete result.org
            }
          }
          if (!result.country && !result.city && !result.region && country) {
            delete result.lat
            delete result.lon
            delete result.coordinateSource
            delete result.geoError
            result.country = country
            result.code = code
            result.citySource = this.custom.ipinfo ? 'IPinfo Local' : 'IPinfo Lite'
          }
        }
      } catch {
        result.ipinfoError = true
      }
    }
    if (this.overlay && (isIP(key) === 4 || this.overlay.metadata.ipVersion === 6)) {
      try {
        const row = this.overlay.get(key)
        if (row) overlay(result, row, this.templates)
      } catch {
        result.overlayError = true
      }
    }
    return result
  }
  preview(value, mapping) {
    if (!this.overlay) throw Error('请先导入模板库')
    const ip = canonical(typeof value === 'string' ? value.trim() : '')
    if (!ip) throw Error('请输入完整的 IPv4 或 IPv6 地址')
    if (scope(ip)) throw Error('特殊地址使用系统标签，请换用公网地址')
    const key = ipaddr.process(ip).toString()
    if (isIP(key) === 6 && this.overlay.metadata.ipVersion === 4) throw Error('当前模板库仅支持 IPv4')
    const row = this.overlay.get(key)
    if (!row) throw Error('模板库未收录此地址，请换用其他地址')
    return preview(row, mapping)
  }
  query(value) {
    const raw = typeof value === 'string' ? value.trim() : ''
    if (isIP(raw) && !raw.includes('%')) return { type: 'ip', node: this.lookup(raw) }
    const number = raw.match(/^(?:AS\s*)?(\d{1,10})$/i)?.[1]
    if (!number || +number < 1 || +number > 4294967295)
      return { error: '请输入 IPv4、IPv6 或 AS 编号，例如 AS13335' }
    if (!this.networks) return { error: '离线 ASN 索引不可用，请检查数据文件' }
    const entry = this.networks[Number(number)]
    if (!entry) return { error: '本地数据库未收录 AS' + Number(number) }
    return { type: 'asn', asn: Number(number), ...entry }
  }
}
module.exports = { Geo, scope, networkBlock, bundled }
