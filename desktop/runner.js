const { randomUUID } = require('node:crypto')
const { lookup } = require('node:dns/promises')
const { isIP } = require('node:net')
const { spawn } = require('node:child_process')
const { createInterface } = require('node:readline')
const { Transform } = require('node:stream')
const { setTimeout: wait } = require('node:timers/promises')
const { options, targetName, commandFor, parse, canonical } = require('../trace')
const { nextArgs, rawParser } = require('./nexttrace')
const { interfaces, locate, toolHelp, windowsEncoding } = require('./diagnostics')
const denied =
  /not permitted|permission denied|access is denied|privilege|not allowed|socket: operation|requires? (?:administrator|root)|must be root|权限不足|拒绝访问|需要管理员|操作不被允许|权限不够/i

async function resolveTarget(host, family, signal, resolve = lookup) {
  signal.throwIfAborted()
  const numeric = isIP(host)
  if (numeric) {
    if (family !== 'auto' && +family !== numeric) throw Error('目标地址和所选 IP 版本不匹配')
    return host
  }
  let timer, cancel
  try {
    const addresses = await Promise.race([
      resolve(host, { family: family === 'auto' ? 0 : Number(family), all: true, order: 'ipv4first' }),
      new Promise((_, reject) => {
        cancel = () => reject(Error('已停止'))
        signal.addEventListener('abort', cancel, { once: true })
        timer = setTimeout(() => reject(Error('域名解析超时，请检查 DNS')), 8000)
      }),
    ])
    const ip = canonical(addresses[0]?.address || '')
    if (!ip) throw Error('没有符合条件的地址')
    return ip
  } catch (e) {
    if (e.code) throw Error('无法解析域名，请检查输入和 IP 版本（' + e.code + '）')
    throw e
  } finally {
    clearTimeout(timer)
    signal.removeEventListener('abort', cancel)
  }
}
function failure(err, platform, engine) {
  if (err.code === 'ENOENT') return toolHelp(platform, engine, 'missing')
  if (['EACCES', 'EPERM'].includes(err.code) || denied.test(err.message)) {
    return engine === 'nexttrace'
      ? '权限不足。请切回系统工具。如受设备策略限制，请联系管理员，无需以管理员身份启动整个应用。'
      : '权限不足。请检查系统对追踪工具的执行权限，或试用系统默认协议。如受设备策略限制，请联系管理员，无需以管理员身份启动整个应用。'
  }
  if (
    /no route to host|network is unreachable|cannot determine local|network is down|无法访问目标|网络不可达/i.test(
      err.message,
    )
  )
    return '未找到可用出口，请检查网络连接、所选网卡和默认网关。'
  return err.message || '追踪失败'
}
function decoded(input, encoding) {
  if (!encoding || encoding === 'utf-8') return input
  const decoder = new TextDecoder(encoding)
  return input.pipe(
    new Transform({
      transform(bytes, _encoding, done) {
        done(null, decoder.decode(bytes, { stream: true }))
      },
      flush(done) {
        done(null, decoder.decode())
      },
    }),
  )
}
function execute(run, signal, append, command, launch) {
  const { file, args } = command
  const next = run.config.engine === 'nexttrace'
  return new Promise((resolve, reject) => {
    const env = { ...process.env, LC_ALL: 'C' }
    if (next) for (const key of Object.keys(env)) if (/^NEXTTRACE_/i.test(key)) delete env[key]
    const child = launch(file, args, {
      windowsHide: true,
      shell: false,
      stdio: ['ignore', 'pipe', 'pipe'],
      env,
    })
    let timedOut = false,
      errors = '',
      force
    const kill = () => {
      if (force) return
      force = setTimeout(() => child.kill('SIGKILL'), 1500)
      child.kill()
    }
    const timer = setTimeout(
      () => {
        timedOut = true
        kill()
      },
      (run.config.maxHops * (run.config.probes * run.config.timeout + 1) + 12) * 1000,
    )
    const cleanup = () => {
      clearTimeout(timer)
      clearTimeout(force)
      signal.removeEventListener('abort', kill)
    }
    signal.addEventListener('abort', kill, { once: true })
    decoded(child.stderr, command.encoding)
      .setEncoding('utf8')
      .on('data', (data) => {
        errors = (errors + data).slice(-2000)
      })
    const output = createInterface({
      input: decoded(child.stdout, command.encoding),
      crlfDelay: Infinity,
    })
    const accept = (row) => {
      if (
        !row ||
        +row.hop < 1 ||
        +row.hop > run.config.maxHops ||
        run.hops.some((h) => h.hop === row.hop)
      )
        return
      append(row)
    }
    const raw = next ? rawParser(run.config.probes, accept) : null
    output.on('line', (line) => {
      if (signal.aborted || timedOut) return
      if (run.lines.length < 240) run.lines.push(line.slice(0, 1200))
      if (raw) raw.feed(line)
      else accept(parse(line))
    })
    child.once('error', (e) => {
      cleanup()
      reject(e)
    })
    child.once('close', (code) => {
      cleanup()
      raw?.finish()
      if (errors.trim()) run.lines.unshift(errors.trim())
      if (timedOut) reject(Error('追踪超过时间上限，已自动停止'))
      else if (!signal.aborted && run.lines.some((line) => denied.test(line)))
        reject(Error('permission denied'))
      else if (code !== 0 && !signal.aborted) {
        const message =
          errors.trim().split('\n').at(-1) ||
          run.lines.filter(Boolean).at(-1) ||
          '系统命令退出，代码 ' + code
        reject(Error(message.slice(0, 240)))
      } else resolve()
    })
  })
}

class TraceRunner {
  constructor(
    geo,
    { platform = process.platform, launch = spawn, resolve = lookup, next, lookups, origin } = {},
  ) {
    this.geo = geo
    this.platform = platform
    this.launch = launch
    this.resolve = resolve
    this.next = next
    this.lookups = lookups
    this.origin = origin
  }
  stop() {
    this.controller?.abort()
  }
  async command(ip, config) {
    let source
    if (config.iface) {
      const adapter = interfaces().find((item) => item.name === config.iface)
      if (!adapter) throw Error('所选网络接口已断开，请重新选择或切回智能选择。')
      source = adapter.addresses.find((addr) => isIP(ip) === isIP(addr))
      if (!source) throw Error('所选接口没有可用 IPv' + isIP(ip) + ' 地址')
    }
    if (config.engine === 'nexttrace') {
      if (!this.next || !(await this.next.status()).ready)
        throw Error('NextTrace 未安装或校验失败。请在偏好设置中安装官方引擎。')
      return { file: this.next.file, args: nextArgs(ip, config, this.platform) }
    }
    const cmd = commandFor(ip, config, this.platform, source)
    if (this.launch === spawn) {
      const tool = await locate(cmd.file, this.platform)
      if (tool.status !== 'ready') throw Error(toolHelp(this.platform, config.engine, tool.status))
      cmd.file = tool.file
      if (this.platform === 'win32') cmd.encoding = await windowsEncoding()
    }
    return cmd
  }
  async start(request, notify, settings = {}) {
    if (this.controller) throw Error('有追踪正在进行')
    const host = targetName(request?.host)
    if (!host) throw Error('目标格式无效')
    const config = options(request.config, this.platform)
    const run = {
      id: randomUUID(),
      host,
      config,
      started: Date.now(),
      state: 'resolving',
      hops: [],
      lines: [],
      previous: [],
      round: 1,
    }
    const controller = (this.controller = new AbortController())
    const { signal } = controller
    const batch = this.lookups?.batch(settings, 'trace', signal, () => notify(run))
    if (batch) run.geoProvider = settings.provider
    let deadline, locating
    try {
      notify(run)
      run.address = await resolveTarget(host, config.family, signal, this.resolve)
      signal.throwIfAborted()
      const command = await this.command(run.address, config)
      signal.throwIfAborted()
      if (this.origin) {
        notify(run)
        locating = Promise.resolve()
          .then(() => this.origin(run.address, config, settings, this.geo, signal))
          .then((origin) => {
            if (origin && !signal.aborted) {
              run.origin = origin
              if (run.state === 'running') notify(run)
            }
          })
          .catch(() => {})
        // Start tracing if address discovery is slow. Save the origin with the final snapshot.
        await Promise.race([locating, wait(850, undefined, { signal, ref: false })])
        signal.throwIfAborted()
      }
      run.libraries = structuredClone(this.geo.dataStatus?.())
      run.destination = (batch || this.geo).lookup(run.address)
      run.state = 'running'
      notify(run)
      if (config.duration) {
        run.deadline = Date.now() + 1000 * config.duration
        deadline = setTimeout(() => controller.abort('duration'), 1000 * config.duration)
      }
      // Pin the destination once. MTR-style sampling runs serially, never in the background after the deadline.
      let roundEnd
      for (let index = 0; config.duration || index < config.rounds; index++) {
        if (index) {
          await wait(config.duration ? 3000 : 1000, undefined, { signal })
          run.previous.push({
            hops: run.hops,
            lines: run.lines,
            state: run.state,
            at: run.roundStart,
            ended: roundEnd,
          })
          run.hops = []
          run.lines = []
          run.round = index + 1
        }
        run.roundStart = Date.now()
        run.state = 'running'
        if (index || config.duration) notify(run)
        await execute(
          run,
          signal,
          (row) => {
            row.nodes = row.ips.map((ip) => (batch || this.geo).lookup(ip))
            run.hops.push(row)
            run.hops.sort((a, b) => a.hop - b.hop)
            notify(run)
          },
          command,
          this.launch,
        )
        signal.throwIfAborted()
        const last = run.hops.at(-1)
        if (!last) throw Error('系统没有返回可解析的节点，请查看原始输出')
        run.state =
          last.ips.includes(run.address) &&
          last.times.some((t) => t !== '*') &&
          !last.annotations?.some((a) => a.length > 1)
            ? 'reached'
            : 'incomplete'
        roundEnd = Date.now()
        if (config.duration || index + 1 < config.rounds)
          notify({ ...run, state: 'running', waiting: true })
      }
    } catch (err) {
      if (!signal.aborted) {
        run.state = 'failed'
        run.error = failure(err, this.platform, config.engine)
      }
    } finally {
      clearTimeout(deadline)
      if (batch) {
        if (run.error) batch.stop()
        if (!signal.aborted && batch.pending.size) {
          run.enriching = true
          notify(run)
        }
        await batch.finish(8500)
        delete run.enriching
      }
      if (locating) await locating
      if (signal.aborted) run.state = signal.reason === 'duration' ? 'finished' : 'stopped'
      if (!run.hops.length && run.previous.length) {
        const completed = run.previous.pop()
        run.hops = completed.hops
        run.lines = [...completed.lines, ...run.lines]
        run.roundStart = completed.at
        run.round--
      }
      run.ended = Date.now()
      this.controller = null
    }
    return run
  }
}
module.exports = { TraceRunner, resolveTarget, decoded }
