const { test } = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')
const fs = require('node:fs/promises')
const { existsSync } = require('node:fs')
const os = require('node:os')
const { createHash } = require('node:crypto')
const { gzipSync } = require('node:zlib')
const { DatabaseUpdates, dbip, xdb, ipinfo, download } = require('../desktop/updates')
const { Geo, bundled } = require('../desktop/geo')
const digest = (bytes, algorithm = 'sha256') => createHash(algorithm).update(bytes).digest('hex')
const blob = (bytes) =>
  digest(Buffer.concat([Buffer.from('blob ' + bytes.length + '\0'), bytes]), 'sha1')
const region = (key, bytes) => ({
  name: 'ip2region_' + key + '.xdb',
  type: 'file',
  size: bytes.length,
  sha: blob(bytes),
})
const ipMeta = (bytes) => ({
  tag_name: '2.0.0-2026-12-19',
  assets: [{ name: 'ipinfo-lite.mmdb', size: bytes.length, digest: 'sha256:' + digest(bytes) }],
})
const html = (key, sum) =>
  '<dt>SHA1SUM</dt><dd class="small">' +
  sum +
  '</dd></dl><a href="https://download.db-ip.com/free/dbip-' +
  key +
  '-lite-2026-12.mmdb.gz">'
const temp = async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'electrace-check-'))
  t.after(() => fs.rm(dir, { recursive: true, force: true }))
  return dir
}
test('database links, digests, dates and sizes are constrained independently of feed URLs', () => {
  const bytes = Buffer.alloc(2048, 37)
  const list = [{ ...region('v4', bytes), download_url: 'file:///tmp/untrusted' }]
  const meta = ipMeta(bytes)
  meta.assets[0].browser_download_url = 'https://example.test/unsafe'
  assert.match(ipinfo(meta).url, /^https:\/\/github\.com\/Alice39s\/ipinfo-csv-lite\//)
  assert.match(xdb('v4', list).url, /^https:\/\/raw\.githubusercontent\.com\/lionsoul2014\/ip2region\//)
  assert.throws(() => xdb('v6', list))
  assert.throws(() => xdb('v4', [{ ...list[0], size: 200 * 1024 * 1024 }]))
  assert.throws(() => ipinfo({ ...meta, tag_name: '2.0.0-2026-12-18/../../file' }))
  assert.throws(() => ipinfo({ ...meta, prerelease: true }))
  const page = html('asn', 'a'.repeat(40))
  assert.equal(dbip('asn', page).version, '2026-12')
  assert.throws(() => dbip('city', page))
  assert.throws(() => dbip('asn', page.replace('https://', 'http://')))
  assert.throws(() => dbip('asn', page.replace('SHA1SUM', 'MD5SUM')))
  assert.throws(() => dbip('asn', page.replace('2026-12', '2026-15')))
})
test('download validates decompressed DB-IP content, exact byte counts and expansion limits', async (t) => {
  const dir = await temp(t)
  const payload = Buffer.alloc(4096, 97)
  const entry = dbip('asn', html('asn', digest(payload, 'sha1')))
  const get = () => new Response(gzipSync(payload))
  const signal = new AbortController().signal
  const file = path.join(dir, 'asn')
  const progress = []
  await download(entry, get, file, signal, (update) => progress.push(update))
  assert.deepEqual(await fs.readFile(file), payload)
  assert.equal(progress.at(-1).total, gzipSync(payload).length)
  for (const [i, changes] of [
    { limit: 200 },
    { digest: 'a'.repeat(40) },
    { size: 12 },
    { size: 65536 },
  ].entries()) {
    await assert.rejects(download({ ...entry, ...changes }, get, file + i, signal, () => {}))
  }
})
test('a canceled update and a damaged payload leave no staged files or active database changes', async (t) => {
  const root = await temp(t)
  const geo = new Geo('data', root)
  const contents = Buffer.alloc(2048, 23)
  const start = Promise.withResolvers()
  const task = new DatabaseUpdates(
    geo,
    (_url, opts) =>
      new Promise((_, reject) => {
        start.resolve()
        opts.signal.addEventListener('abort', () => reject(Error('cancelled')))
      }),
  )
  const entry = ipinfo(ipMeta(contents))
  task.checkedAt = Date.now()
  task.entries.set('ipinfo', entry)
  const result = task.install('ipinfo')
  await start.promise
  await assert.rejects(task.check(), /正在更新/)
  task.cancel()
  assert.equal(await result, undefined)
  assert.deepEqual(await fs.readdir(root), [])
  task.fetch = async () => new Response(Buffer.alloc(contents.length, 99))
  await assert.rejects(task.install('ipinfo'), /校验失败/)
  assert.deepEqual(await fs.readdir(root), [])
  assert.equal(geo.ipinfo, undefined)
  assert.equal(task.busy, false)
})
test('metadata has no target addresses and independent provider outages do not prevent other checks', async () => {
  const queries = []
  const service = new DatabaseUpdates(new Geo(), async (url, opts) => {
    queries.push(url)
    assert.equal(opts.credentials, 'omit')
    assert.equal(opts.redirect, 'error')
    if (url.includes('city')) return new Response(html('city', 'a'.repeat(40)))
    if (url.includes('asn')) return new Response('Access denied', { status: 429 })
    if (url.includes('Alice39s')) return Response.json(ipMeta(Buffer.alloc(2000)))
    return new Response('bad json')
  })
  const entries = await service.check()
  assert.equal(queries.length, 4)
  assert.equal(
    queries.some((url) => url.includes('1.2.4.8') || url.includes('download.')),
    false,
  )
  assert.equal(entries.city.state, 'available')
  assert.equal(entries.asn.state, 'unavailable')
  assert.equal(entries.ipinfo.state, 'available')
  assert.equal(entries.v4.state, 'unavailable')
  assert.equal(entries.v6.state, 'unavailable')
  assert.equal(JSON.stringify(entries).includes('https:'), false)
  await assert.rejects(service.install('../city'))
})

test(
  'managed XDB is activated, loaded after restart, protected against downgrade and reset to bundled data',
  { skip: !existsSync('data/ip2region_v4.xdb') },
  async (t) => {
    const root = await temp(t)
    const geo = new Geo('data', root)
    await geo.region(4)
    const data = await fs.readFile('data/ip2region_v4.xdb')
    const original = geo.regions[4]
    assert.equal(original, bundled.v4)
    const newer = Buffer.from(data)
    newer.writeUInt32LE(data.readUInt32LE(4) + 86400, 4)
    const service = new DatabaseUpdates(geo, async (url) => {
      if (url.includes('contents/data')) return Response.json([region('v4', newer), region('v6', data)])
      if (url.includes('raw.github')) return new Response(newer)
      return new Response(null, { status: 404 })
    })
    const catalog = await service.check()
    assert.equal(catalog.v4.state, 'changed')
    const result = await service.install('v4')
    assert.equal(result.updated.v4, true)
    assert.ok(result.regions[4] > original)
    const restarted = new Geo('data', root)
    assert.equal(await restarted.loadUpdate('v4'), true)
    assert.equal(restarted.regions[4], result.regions[4])
    assert.equal(restarted.lookup('1.2.4.8').alternative.code, 'CN')
    await assert.rejects(restarted.activateUpdate('v4', 'data/ip2region_v4.xdb'), /版本没有更新/)
    await restarted.install('v4')
    assert.equal(restarted.updated.v4, undefined)
    assert.equal(restarted.regions[4], original)
    const updatedCopy = new Geo('data', root)
    assert.equal(await updatedCopy.loadUpdate('v4'), false)
    await geo.install('v4', 'data/ip2region_v4.xdb')
    assert.equal((await service.check()).v4.state, 'manual')
    await assert.rejects(service.install('v4'), /自定义库/)
    assert.equal(geo.regions[4], original)
    assert.equal(geo.custom.v4, true)
  },
)
test(
  'MMDB candidate must match the expected date and the exact reader type before activation',
  { skip: !existsSync('data/ipinfo.mmdb') },
  async (t) => {
    const root = await temp(t)
    const geo = new Geo('data', root)
    await assert.rejects(geo.activateUpdate('ipinfo', 'data/ipinfo.mmdb', '2026-12-18'), /校验失败/)
    await assert.rejects(geo.activateUpdate('ipinfo', 'data/asn.mmdb', bundled.ipinfo), /IPinfo/)
    await geo.activateUpdate('ipinfo', 'data/ipinfo.mmdb', bundled.ipinfo)
    assert.equal(geo.lookup('1.2.4.8').asn, 24151)
    const restart = new Geo('data', root)
    assert.equal(await restart.loadUpdate('ipinfo'), true)
    assert.equal(restart.dataStatus().updated.ipinfo, true)
    assert.equal(restart.custom.ipinfo, false)
    assert.equal(restart.ipinfoDate, bundled.ipinfo)
    await restart.install('ipinfo')
    assert.equal(restart.updated.ipinfo, undefined)
    assert.equal(existsSync(restart.updatePath('ipinfo')), false)
  },
)

test('startup migration accepts known files once without overwriting current data or importing links', async (t) => {
  const { databaseFolder } = require('../desktop/data-dir')
  const profile = await temp(t)
  const old = path.join(profile, 'databases')
  await fs.mkdir(path.join(old, 'updates'), { recursive: true })
  const prior = path.join(profile, 'electrace-data', 'geo')
  await fs.mkdir(prior, { recursive: true })
  await fs.writeFile(path.join(old, 'v6.xdb'), 'old')
  await fs.writeFile(path.join(prior, 'v6.xdb'), 'preferred')
  await fs.writeFile(path.join(old, 'ignored'), 'unknown')
  await fs.writeFile(path.join(old, 'asn.mmdb'), 'manual')
  await fs.writeFile(path.join(old, 'updates', 'city.mmdb'), 'download')
  if (process.platform !== 'win32') await fs.symlink(path.join(old, 'ignored'), path.join(old, 'v4.xdb'))
  const { dest, errors } = databaseFolder(profile)
  assert.deepEqual(errors, {})
  assert.notEqual(dest, old)
  assert.equal(await fs.readFile(path.join(dest, 'v6.xdb'), 'utf8'), 'preferred')
  assert.equal(await fs.readFile(path.join(dest, 'asn.mmdb'), 'utf8'), 'manual')
  assert.equal(await fs.readFile(path.join(dest, 'updates', 'city.mmdb'), 'utf8'), 'download')
  for (const key of ['v4.xdb', 'ignored']) assert.equal(existsSync(path.join(dest, key)), false)
  await fs.unlink(path.join(dest, 'asn.mmdb'))
  databaseFolder(profile)
  assert.equal(existsSync(path.join(dest, 'asn.mmdb')), false)
})
