const { tr } = require('./locale.mjs')
const { createHash, randomUUID } = require('node:crypto')
const fs = require('node:fs/promises')
const path = require('node:path')
const { isIP } = require('node:net')
const { canonical } = require('../trace')

const version = '1.7.7'
const release = 'https://github.com/nxtrace/NTrace-core/releases/download/v' + version + '/'
// GitHub release asset SHA-256 digests, pinned with the supported output protocol.
const assets = {
  'darwin-arm64': [
    'nexttrace_darwin_arm64',
    'bab542511546207d12636b8b046e8e5c838df210c3c0d90a8b451b0544717313',
    31433106,
  ],
  'darwin-x64': [
    'nexttrace_darwin_amd64',
    '6a655c38cdc23590031cdea3f1f7fda766387a1d91f21322b718193ddad35802',
    33850592,
  ],
  'linux-arm64': [
    'nexttrace_linux_arm64',
    '24779f3c79a6d87b46c9b8b8dff5ffb5f6a781404f706f6c7385fa2bb8d50c8f',
    10213628,
  ],
  'linux-x64': [
    'nexttrace_linux_amd64',
    '69d65ad1dfbbf25e7b59247e2c36bbc522b4f38080fe7813269d57acb72b897e',
    11829656,
  ],
  'win32-x64': [
    'nexttrace_windows_amd64.exe',
    '1f2c500fd9b44ebf63f4641e281afe89d5c4cee7c6bb0e5ea46332d6ff348411',
    34387344,
  ],
  'win32-arm64': [
    'nexttrace_windows_arm64.exe',
    '35d220ceca8a7e09ff8832a0cda1e172140d3496fc7ae0193677cdcf001f3fd6',
    31343504,
  ],
}
class NextTrace {
  constructor(folder) {
    this.asset = assets[process.platform + '-' + process.arch]
    this.file = path.join(
      folder,
      'engines',
      version,
      process.platform === 'win32' ? 'nexttrace.exe' : 'nexttrace',
    )
  }
  validate(bytes) {
    if (
      !this.asset ||
      bytes.length !== this.asset[2] ||
      createHash('sha256').update(bytes).digest('hex') !== this.asset[1]
    )
      throw Error(
        tr('文件与 NextTrace v{version} 官方版本不匹配。已拒绝使用，请检查平台和版本。', { version }),
      )
  }
  async status() {
    let ready = false
    try {
      this.validate(await fs.readFile(this.file))
      await fs.access(this.file, fs.constants.X_OK)
      ready = true
    } catch {}
    return { ready, version, asset: this.asset?.[0], size: this.asset?.[2] }
  }
  async install({ file, fetch, progress = () => {} }) {
    if (this.busy) throw Error('正在安装 NextTrace')
    if (!this.asset) throw Error('暂不支持当前平台')
    const [name, , size] = this.asset
    const tmp = this.file + '.' + randomUUID() + '.tmp'
    this.busy = true
    try {
      let bytes
      if (file) {
        if ((await fs.stat(file)).size !== size)
          throw Error(tr('请选择官方 v{version} 的 {file}', { version, file: name }))
        bytes = await fs.readFile(file)
      } else {
        const response = await fetch(release + name, {
          signal: AbortSignal.timeout(240000),
          credentials: 'omit',
        })
        if (!response.ok || !response.body)
          throw Error(tr('下载失败 HTTP {status}', { status: response.status }))
        let received = 0,
          last = 0
        const parts = []
        for await (const part of response.body) {
          received += part.length
          if (received > size) throw Error('文件大小异常，已取消安装')
          parts.push(part)
          const ratio = Math.floor((received * 100) / size)
          if (ratio > last) {
            last = ratio
            progress(ratio)
          }
        }
        bytes = Buffer.concat(parts)
      }
      this.validate(bytes)
      await fs.mkdir(path.dirname(this.file), { recursive: true })
      await fs.writeFile(tmp, bytes, { mode: 0o700, flag: 'wx' })
      await fs.rename(tmp, this.file)
      return await this.status()
    } finally {
      this.busy = false
      await fs.rm(tmp, { force: true })
    }
  }
}

function nextArgs(ip, config, platform) {
  if (!isIP(ip)) throw Error('目标地址无效')
  const count = String(config.probes)
  return [
    '-' + isIP(ip),
    '--traceroute',
    '--raw',
    '-n',
    '-d',
    'disable-geoip',
    '-M',
    '-e',
    '-C',
    '-m',
    String(config.maxHops),
    '-q',
    count,
    '--max-attempts',
    count,
    '--timeout',
    String(config.timeout * 1000),
    ...(platform === 'win32' ? ['--icmp-mode', '1'] : []),
    ...(config.iface ? ['--dev', config.iface] : []),
    ip,
  ]
}
function rawParser(probes, append) {
  const pending = new Map()
  function flush(hop) {
    const row = pending.get(hop)
    if (!row) return
    pending.delete(hop)
    append(row)
  }
  return {
    feed(line) {
      if (!/^\d{1,3}\|/.test(line)) return
      const [hop, rawIP, , rtt] = line.split('|')
      const ip = canonical(rawIP)
      if (!ip && rawIP !== '*') return
      const row = pending.get(hop) || { hop, ips: [], times: [] }
      if (ip && !row.ips.includes(ip)) row.ips.push(ip)
      row.times.push(ip && /^\d+(?:\.\d+)?$/.test(rtt) ? rtt : '*')
      pending.set(hop, row)
      if (row.times.length >= probes) flush(hop)
    },
    finish() {
      for (const key of pending.keys()) flush(key)
    },
  }
}
module.exports = { NextTrace, nextArgs, rawParser }
