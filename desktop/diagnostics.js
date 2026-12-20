const { tr } = require('./locale.mjs')
const os = require('node:os')
const path = require('node:path')
const dns = require('node:dns')
const fs = require('node:fs/promises')
const { constants } = require('node:fs')
const { execFile } = require('node:child_process')
const { promisify } = require('node:util')
const { isIP } = require('node:net')
const { commandFor, canonical, targetName } = require('../trace')
const execute = promisify(execFile)

const tunnelPattern =
  /^(?:utun|tun|tap|ppp|wg|ipsec|ipip|gre|zt|tailscale)\d*$|vpn|tunnel|wintun|wireguard|tailscale|zerotier|clash|mihomo|sing-box|surge|anyconnect|fortinet|openconnect|warp/i
const fake = (ip) => /^198\.(?:18|19)\./.test(ip || '')
const isTunnel = (name) => tunnelPattern.test(name || '')
function interfaces(raw = os.networkInterfaces()) {
  return Object.entries(raw).flatMap(([name, records]) => {
    const addresses = records
      .filter(
        (a) => !a.internal && !/^(?:fe[89ab][0-9a-f]:|169\.254\.|0\.0\.0\.0$|::$)/i.test(a.address),
      )
      .map((a) => canonical(a.address))
      .filter(Boolean)
    if (!addresses.length) return []
    return [{ name, addresses, tunnel: isTunnel(name) || addresses.some(fake) }]
  })
}
async function inspectBinary(file, platform = process.platform) {
  if (!file) return 'missing'
  try {
    if (!(await fs.stat(file)).isFile()) return 'missing'
    await fs.access(file, platform === 'win32' ? constants.F_OK : constants.X_OK)
    return 'ready'
  } catch (e) {
    return ['ENOENT', 'ENOTDIR'].includes(e.code) ? 'missing' : 'denied'
  }
}
async function locate(file, platform = process.platform) {
  if (path.isAbsolute(file)) return { file, status: await inspectBinary(file, platform) }
  // Desktop launchers often provide a shorter PATH than a login shell.
  const folders = [
    ...new Set([
      ...(process.env.PATH || '').split(path.delimiter),
      '/usr/bin',
      '/usr/sbin',
      '/bin',
      '/sbin',
    ]),
  ]
  let status = 'missing'
  for (const folder of folders.filter((s) => path.isAbsolute(s))) {
    const candidate = path.join(folder, file)
    const result = await inspectBinary(candidate, platform)
    if (result === 'ready') return { file: candidate, status: result }
    if (result === 'denied') status = result
  }
  return { file, status }
}

async function read(file, args, env = {}) {
  return (
    await execute(file, args, {
      timeout: 2800,
      windowsHide: true,
      maxBuffer: 128 * 1024,
      env: { ...process.env, ...env, LC_ALL: 'C' },
    })
  ).stdout
}
function macRoute(data) {
  const name = /^\s*interface:\s*(\S+)/m.exec(data)?.[1]
  const gateway = /^\s*gateway:\s*(\S+)/m.exec(data)?.[1]
  return name ? { name, gateway } : undefined
}
function linuxRoute(data) {
  const routes = JSON.parse(data)
  if (!routes.length) return null
  const best = routes.filter((r) => r.dev).sort((a, b) => (a.metric || 0) - (b.metric || 0))[0]
  return best ? { name: best.dev, gateway: best.gateway } : undefined
}
async function routeUnix(platform, family, ip) {
  try {
    if (platform === 'darwin') {
      return macRoute(
        await read('/sbin/route', ['-n', 'get', family === 6 ? '-inet6' : '-inet', ip || 'default']),
      )
    }
    const tool = await locate('ip')
    if (tool.status !== 'ready') return undefined
    return linuxRoute(
      await read(tool.file, ['-j', '-' + family, 'route', ...(ip ? ['get', ip] : ['show', 'default'])]),
    )
  } catch (e) {
    // Unsupported utilities, timeouts and permission failures must not be reported as missing routes.
    return /not in table|no such process|network is unreachable|no route to host/i.test(e.stderr || '')
      ? null
      : undefined
  }
}
function windowsTool(file) {
  return path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', file)
}
async function routeWindows(family, ip) {
  // The PowerShell program is constant; the argument is a validated numeric IP, never evaluated.
  const program = `
    $ErrorActionPreference='Stop'
    [Console]::OutputEncoding=[Text.Encoding]::UTF8
    $v6=($env:ELECTRACE_FAMILY -eq '6')
    $prefix=if ($v6) { '::/0' } else { '0.0.0.0/0' }
    $family=if ($v6) { 'IPv6' } else { 'IPv4' }
    function Format-RouteInfo($r) {
      if ($null -ne $r) { return @{name=$r.InterfaceAlias;gateway=$r.NextHop} }
    }
    $default=Get-NetRoute -AddressFamily $family -PolicyStore ActiveStore | Where-Object DestinationPrefix -eq $prefix | Sort-Object { $_.RouteMetric + $_.InterfaceMetric } | Select-Object -First 1
    $selected=$null
    if ($env:ELECTRACE_IP) {
      $selected=Find-NetRoute -RemoteIPAddress $env:ELECTRACE_IP -ErrorAction SilentlyContinue | Where-Object { $_.DestinationPrefix } | Select-Object -First 1
    }
    @{base=(Format-RouteInfo $default);target=(Format-RouteInfo $selected)} | ConvertTo-Json -Compress`
  try {
    const result = await read(
      windowsTool('WindowsPowerShell/v1.0/powershell.exe'),
      ['-NoProfile', '-NonInteractive', '-Command', program],
      { ELECTRACE_IP: ip || '', ELECTRACE_FAMILY: String(family) },
    )
    return JSON.parse(result.trim())
  } catch {
    return {}
  }
}
// tracert.exe uses the OEM code page for redirected console text on many Windows installations.
let codePage
async function windowsEncoding() {
  if (codePage) return codePage
  try {
    const value = await read(windowsTool('reg.exe'), [
      'query',
      'HKLM\\SYSTEM\\CurrentControlSet\\Control\\Nls\\CodePage',
      '/v',
      'OEMCP',
    ])
    const id = /OEMCP\s+REG_SZ\s+(\d+)/i.exec(value)?.[1]
    const encoding =
      { 936: 'gb18030', 950: 'big5', 932: 'shift_jis', 949: 'euc-kr', 866: 'ibm866' }[id] || 'utf-8'
    codePage = new TextDecoder(encoding).encoding
  } catch {
    codePage = 'utf-8'
  }
  return codePage
}
async function proxyEnabled(platform) {
  if (
    process.env.HTTPS_PROXY ||
    process.env.HTTP_PROXY ||
    process.env.ALL_PROXY ||
    process.env.https_proxy ||
    process.env.http_proxy ||
    process.env.all_proxy
  )
    return true
  try {
    if (platform === 'darwin')
      return /(?:HTTP|HTTPS|SOCKS|ProxyAutoConfig|ProxyAutoDiscovery)Enable\s*:\s*1/.test(
        await read('/usr/sbin/scutil', ['--proxy']),
      )
    if (platform === 'win32')
      return /ProxyEnable\s+REG_DWORD\s+0x1/.test(
        await read(windowsTool('reg.exe'), [
          'query',
          'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings',
          '/v',
          'ProxyEnable',
        ]),
      )
    return /manual|auto/.test(
      await read('/usr/bin/gsettings', ['get', 'org.gnome.system.proxy', 'mode']),
    )
  } catch {
    return undefined
  }
}

function assess({ adapters, ip, base, target, online, dnsState, tool, iface, engine }) {
  const checks = []
  const add = (id, level, title, detail) => checks.push({ id, level, title, detail })
  const local = /^127\.|^::1$/.test(ip || '')
  const selectedRoute = ip ? target : base
  const viaTunnel =
    !local &&
    selectedRoute &&
    (isTunnel(selectedRoute.name) ||
      fake(selectedRoute.gateway) ||
      adapters.find((a) => a.name === selectedRoute.name)?.tunnel)
  const virtual = adapters.filter((a) => a.tunnel)
  if (tool.status !== 'ready')
    add(
      'tool',
      'error',
      tool.status === 'denied' ? tr('追踪工具没有执行权限') : tr('未找到追踪工具'),
      tr(tool.help),
    )
  if (!local && (!adapters.length || online === false))
    add(
      'network',
      'error',
      tr('网络可能未连接'),
      adapters.length
        ? tr('系统报告离线，请检查 Wi-Fi、网线或 VPN 连接。')
        : tr('没有可用的非回环网络地址，请检查网络连接和 DHCP 配置。'),
    )
  if (dnsState === 'failed')
    add(
      'dns',
      'error',
      tr('DNS 解析失败'),
      tr('检查域名拼写、IP 版本及系统 DNS 设置。可输入已知 IP 区分解析问题和路由问题。'),
    )
  if (dnsState === 'resolved' && fake(ip))
    add(
      'fake',
      'warn',
      tr('域名可能被解析为代理的 Fake IP'),
      ip + tr(' 属于测试地址段。请核对代理的 DNS 模式或使用目标真实 IP。'),
    )
  if (iface && !adapters.some((a) => a.name === iface))
    add(
      'interface',
      'error',
      tr('指定的网络接口不可用'),
      tr('请在追踪参数中重新选择网络出口，或切回智能选择。'),
    )
  if (ip && !local && target === null)
    add(
      'route',
      'error',
      tr('找不到到目标的路由'),
      tr('检查当前连接、IP 版本和网关。若启用 VPN，请检查其路由配置。'),
    )
  if (viaTunnel) {
    add(
      'tunnel',
      'warn',
      ip
        ? tr('目标路由经过疑似 VPN / TUN 接口 {name}', { name: selectedRoute.name })
        : tr('默认路由经过疑似 VPN / TUN 接口 {name}', { name: selectedRoute.name }),
      (selectedRoute.gateway ? tr('下一跳 {gateway}。', { gateway: selectedRoute.gateway }) : '') +
        (base && base.name !== selectedRoute.name
          ? tr('系统默认接口为 {name}。', { name: base.name })
          : '') +
        tr('隧道可能不返回逐跳 ICMP 响应。可在追踪参数里核对出口，或在允许的网络环境中复测。'),
    )
  }
  if (iface && target && target.name !== iface)
    add(
      'binding',
      'warn',
      tr('所选接口与系统路由不同'),
      tr('选择了 {iface}，系统预计走 {name}。源地址选择不保证流量实际改道。', {
        iface,
        name: target.name,
      }),
    )
  if (!local && base === null)
    add(
      'default',
      'warn',
      tr('没有检测到默认路由'),
      tr('当前地址族未配置默认网关。可检查 DHCP、静态路由或 VPN。直连网段仍可能可达。'),
    )
  if (!checks.some((c) => c.id === 'network'))
    add(
      'network',
      'ok',
      local ? tr('本机回环目标') : tr('本机网络接口可用'),
      local
        ? tr('不依赖外部网络或网关。')
        : adapters.map((a) => a.name).join(tr('、')) + tr('。接口可用不代表互联网一定可达。'),
    )
  if (!checks.some((c) => c.id === 'default'))
    add(
      'default',
      base ? 'ok' : 'info',
      tr('默认路由'),
      base
        ? base.name + ' · ' + (base.gateway || tr('直连接口'))
        : local
          ? tr('本机回环无需网关。')
          : tr('系统未提供默认路由信息，无法判断网关配置。'),
    )
  if (ip && target !== null)
    add(
      'route',
      target ? 'ok' : 'info',
      tr('系统到目标的路由'),
      target
        ? ip + ' → ' + target.name + (target.gateway ? ' · ' + target.gateway : tr(' · 直连'))
        : tr('无法读取到 {ip} 的路由。', { ip }),
    )
  if (!viaTunnel)
    add(
      'tunnel',
      'info',
      'VPN / TUN',
      virtual.length
        ? tr('发现 {names}，仅凭网卡名称不能断定流量经过隧道。', {
            names: virtual.map((a) => a.name).join(tr('、')),
          })
        : tr('未发现常见隧道接口特征。'),
    )
  if (dnsState !== 'failed')
    add(
      'dns',
      dnsState === 'resolved' ? 'ok' : 'info',
      tr('DNS 解析'),
      dnsState === 'resolved'
        ? tr('系统解析得到 ') + ip
        : dnsState === 'literal'
          ? tr('数字地址无需 DNS 解析。')
          : tr('输入域名后可检查系统解析结果。'),
    )
  if (tool.status === 'ready')
    add('tool', 'ok', tr('追踪引擎'), engine === 'nexttrace' ? 'NextTrace · ICMP Socket' : tool.file)
  return checks
}

async function diagnose({
  host,
  family = 'auto',
  iface = '',
  engine = 'system',
  address,
  dnsFailed = false,
  resolveDNS = false,
  online,
  nextPath,
  platform = process.platform,
}) {
  const adapters = interfaces()
  const name = targetName(host)
  let ip = canonical(address || '') || canonical(name)
  let dnsState = dnsFailed ? 'failed' : isIP(name) ? 'literal' : ip ? 'resolved' : 'idle'
  if (resolveDNS && name && !ip && !dnsFailed) {
    try {
      ip = await require('./runner').resolveTarget(name, family, AbortSignal.timeout(4200))
      dnsState = 'resolved'
    } catch {
      dnsState = 'failed'
    }
  }
  const version = isIP(ip) || (family === '6' ? 6 : 4)
  const file =
    engine === 'nexttrace'
      ? nextPath
      : commandFor(version === 6 ? '::1' : '127.0.0.1', {}, platform).file
  const [tool, proxy, routes] = await Promise.all([
    file ? locate(file, platform) : Promise.resolve({ status: 'missing' }),
    proxyEnabled(platform),
    platform === 'win32'
      ? routeWindows(version, ip)
      : Promise.all([
          routeUnix(platform, version),
          ip ? routeUnix(platform, version, ip) : undefined,
        ]).then(([base, target]) => ({ base, target })),
  ])
  tool.help = toolHelp(platform, engine, tool.status)
  const checks = assess({ adapters, ip, ...routes, online, dnsState, tool, iface, engine })
  if (host && !name && !address && !dnsFailed)
    checks.unshift({
      id: 'input',
      level: 'warn',
      title: tr('目标格式无效'),
      detail: tr('请输入域名或完整 IP 地址，无需协议、端口或路径。'),
    })
  if (ip && family !== 'auto' && version !== Number(family))
    checks.unshift({
      id: 'family',
      level: 'error',
      title: tr('目标地址和所选 IP 版本不匹配'),
      detail: tr('请切回自动选择 IP 版本或更换目标地址。'),
    })
  if (
    iface &&
    ip &&
    adapters.some((a) => a.name === iface && !a.addresses.some((s) => isIP(s) === version))
  )
    checks.unshift({
      id: 'address',
      level: 'error',
      title: tr('所选接口没有可用 IPv{version} 地址', { version }),
      detail: tr('请在追踪参数中重新选择网络出口，或切回智能选择。'),
    })
  if (iface && platform === 'win32' && engine === 'system' && version === 4)
    checks.unshift({
      id: 'binding-win',
      level: 'error',
      title: tr('tracert 不支持绑定 IPv4 出口'),
      detail: tr('请切回智能选择或使用 NextTrace。'),
    })
  checks.push({
    id: 'proxy',
    level: 'info',
    title: tr('系统代理'),
    detail: proxy
      ? tr('检测到代理设置。HTTP / SOCKS 代理通常不接管系统探测，TUN 可能改变路由。')
      : proxy === false
        ? tr('未检测到已启用的常见代理设置。')
        : tr('当前环境无法确认系统代理状态。'),
  })
  const selected = iface || routes.target?.name || routes.base?.name
  return {
    adapters,
    checks,
    base: routes.base,
    target: routes.target,
    ip,
    selected,
    version,
    proxy,
    dnsServers: dns.getServers().length,
  }
}
function toolHelp(platform, engine, status) {
  if (status === 'denied')
    return '当前账户不能执行追踪工具。请检查文件执行权限和系统安全策略，或切换至系统默认引擎。'
  if (engine === 'nexttrace') return '请在偏好设置中安装官方 NextTrace，或选回系统默认工具。'
  if (platform === 'linux')
    return '请安装 traceroute。Debian / Ubuntu 可运行 sudo apt install traceroute，Fedora 可运行 sudo dnf install traceroute，Arch 可运行 sudo pacman -S traceroute。也可在设置中安装 NextTrace。'
  if (platform === 'win32')
    return '请检查 Windows System32 中的 tracert.exe，联系管理员修复系统组件，或在设置中安装 NextTrace。'
  return 'macOS 通常内置 /usr/sbin/traceroute 和 traceroute6。请检查系统组件，或在偏好设置中安装 NextTrace。'
}
module.exports = {
  diagnose,
  interfaces,
  locate,
  assess,
  macRoute,
  linuxRoute,
  toolHelp,
  inspectBinary,
  windowsEncoding,
}
