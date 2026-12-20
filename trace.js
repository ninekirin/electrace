const { extractTarget } = require('./desktop/target.mjs')
const { isIP } = require('node:net')
const { domainToASCII } = require('node:url')
const path = require('node:path')
const ipaddr = require('ipaddr.js')

function canonical(ip) {
  // A local interface suffix isn't part of the numeric address or MMDB key.
  if (!isIP(ip)) return ''
  return ipaddr.parse(ip.split('%')[0]).toString()
}

function targetName(value) {
  const raw = extractTarget(value)
  if (raw.length > 512) return ''
  if (!raw || /[\s\x00-\x1f\x7f\\/?#@%\[\]]/u.test(raw)) return ''
  if (isIP(raw)) return canonical(raw)
  if (raw.includes(':')) return ''
  const host = domainToASCII(raw).replace(/\.$/, '')
  if (!host || host.length > 253 || isIP(host) || !/[a-z]/i.test(host)) return ''
  return host.split('.').every((label) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label))
    ? host
    : ''
}

function valid(host) {
  return Boolean(targetName(host))
}

function parse(line) {
  const match = line.match(/^\s*(\d{1,3})\s+(.+)/)
  if (!match || Number(match[1]) === 0) return
  const body = match[2]
  const ips = [
    ...new Set(
      body
        .split(/\s+/)
        .map((item) => canonical(item.replace(/^\(|\)$/g, '')))
        .filter(Boolean),
    ),
  ]
  const times = [...body.matchAll(/(?:^|\s)(\*|<?\s*\d+(?:[.,]\d+)?\s*(?:ms|毫秒|мс))/gi)].map((m) =>
    m[1].replace(/\s|ms|毫秒|мс/gi, '').replace(',', '.'),
  )
  const annotations = [...new Set(body.match(/![A-Za-z0-9<>-]*/g) || [])]
  if (!times.length && !ips.length) return
  return { hop: match[1], ips, times, ...(annotations.length ? { annotations } : {}) }
}

function options(config = {}, platform = process.platform) {
  const {
    family = 'auto',
    maxHops = 30,
    timeout = 2,
    protocol = 'default',
    rounds = 1,
    engine = 'system',
    probes = 3,
    iface = '',
    duration = 0,
  } = config
  if (
    !['auto', '4', '6'].includes(family) ||
    !['default', 'icmp'].includes(protocol) ||
    !['system', 'nexttrace'].includes(engine) ||
    ![0, 30, 60, 180, 300].includes(duration) ||
    ![1, 3].includes(probes) ||
    typeof iface !== 'string' ||
    iface.length > 128 ||
    /^-|[\x00-\x1f]/.test(iface) ||
    ![1, 3, 5].includes(rounds) ||
    !Number.isInteger(maxHops) ||
    maxHops < 1 ||
    maxHops > 64 ||
    !Number.isInteger(timeout) ||
    timeout < 1 ||
    timeout > 5
  )
    throw Error('追踪参数无效')
  return {
    family,
    maxHops,
    timeout,
    rounds,
    engine,
    iface,
    duration,
    probes: platform === 'win32' && engine === 'system' ? 3 : probes,
    protocol: platform === 'win32' || engine === 'nexttrace' ? 'icmp' : protocol,
  }
}

function commandFor(ip, config, platform = process.platform, source) {
  const family = isIP(ip)
  if (!family || ip.includes('%')) throw Error('无效的目标地址')
  const { maxHops, timeout, protocol, iface, probes } = options(config, platform)
  const useSource = iface && family === 6 && ['win32', 'darwin'].includes(platform)
  if (useSource && isIP(source) !== 6) throw Error('所选接口没有可用 IPv6 源地址')
  if (platform === 'win32') {
    if (iface && family === 4)
      throw Error('Windows 系统 tracert 不支持手动指定 IPv4 出口，请使用智能选择或 NextTrace。')
    return {
      file: path.win32.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tracert.exe'),
      args: [
        '-' + family,
        '-d',
        '-h',
        String(maxHops),
        '-w',
        String(timeout * 1000),
        ...(useSource ? ['-S', source] : []),
        ip,
      ],
    }
  }
  const mac = platform === 'darwin'
  const file = mac ? '/usr/sbin/traceroute' + (family === 6 ? '6' : '') : 'traceroute'
  const args = [
    ...(mac ? [] : ['-' + family]),
    ...(protocol === 'icmp' ? ['-I'] : []),
    ...(useSource ? ['-s', source] : iface ? ['-i', iface] : []),
    '-n',
    '-m',
    String(maxHops),
    '-q',
    String(probes),
    '-w',
    String(timeout),
    ip,
  ]
  return { file, args }
}
module.exports = { targetName, valid, parse, canonical, options, commandFor }
