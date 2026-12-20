// Fixed snapshot. Verify the uncompressed payload so compression changes are harmless.
const fs = require('node:fs/promises')
const { createReadStream, createWriteStream } = require('node:fs')
const { createHash } = require('node:crypto')
const { pipeline } = require('node:stream/promises')
const { createGunzip } = require('node:zlib')
const { parse } = require('csv-parse')
const { setDefaultResultOrder } = require('node:dns')
const release = '2026-12'
const regionVersion = 'cbedc5162f6f6731ce94ce9b11af3205f5ccbe0d'
const ipinfoVersion = '2.0.0-2026-12-19'
const expected = {
  'places.json': 'e85995dea3e9f805e464b0e519f43d0734df55e125a7c65fd8decf32f9a2b8c1',
  'ipinfo.mmdb': 'd9cbd8df1f0d44e4b53c4bd2bb8aab96513c7919dbd632c8429869eff49e20cb',
  'ip2region_v4.xdb': 'b2a4513fb7f0a2fb4c7e17f47cb6628f5c7bf9a701678ebd49d09636ec861996',
  'ip2region_v6.xdb': 'ff19d609aed160428dc1070af2a9bcd1ddefbb2e74704086f6da701e4ef586f4',
  'city.mmdb': 'dc396b232a99182db699de768ac8348556b8c6a4c7c5b2bd50620c521560a9dd',
  'asn.mmdb': 'c9d3c3f57a9dc394e754094f5ff8d596857066efd4a5a862afe817bc97b98f66',
  'asn.csv': 'c11cbfb6425e145282381000e6800a49eacd09ea51a5db09857525c0ef8397f5',
  'networks.json': '3dae194dd7e6863f6a1c99996665168ca2a3c040dd6d561c55e15eb203925eac',
}
async function matches(path, name) {
  const sha = createHash('sha256')
  try {
    for await (const chunk of createReadStream(path)) sha.update(chunk)
    return sha.digest('hex') === expected[name]
  } catch (e) {
    if (e.code === 'ENOENT') return false
    throw e
  }
}
async function prepare(name) {
  const [type, ext] = name.split('.')
  const target = ext === 'csv' ? '.cache/asn.csv' : 'data/' + name
  if (await matches(target, name)) return target
  const source = '.cache/' + release + '-' + name + '.gz'
  const tmp = target + '.tmp'
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      if (!(await fs.stat(source).catch(() => false))) {
        console.log('Downloading DB-IP Lite', release, name)
        const response = await fetch(
          'https://download.db-ip.com/free/dbip-' + type + '-lite-' + release + '.' + ext + '.gz',
          { signal: AbortSignal.timeout(600000) },
        )
        if (!response.ok) throw Error('HTTP ' + response.status)
        await pipeline(response.body, createWriteStream(source))
      }
      await pipeline(createReadStream(source), createGunzip(), createWriteStream(tmp))
      if (!(await matches(tmp, name))) throw Error('SHA-256 mismatch: ' + name)
      await fs.rename(tmp, target)
      return target
    } catch (e) {
      await fs.rm(source, { force: true })
      await fs.rm(tmp, { force: true })
      if (attempt === 2) throw e
      console.warn('Retrying:', e.message)
    }
  }
}
async function prepareRaw(name, url) {
  const file = 'data/' + name
  if (await matches(file, name)) return
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(360000) })
    if (!response.ok) throw Error(name + ' HTTP ' + response.status)
    await pipeline(response.body, createWriteStream(file + '.tmp'))
    if (!(await matches(file + '.tmp', name))) throw Error(name + ' SHA-256 mismatch')
    await fs.rename(file + '.tmp', file)
  } finally {
    await fs.rm(file + '.tmp', { force: true })
  }
}
async function verify() {
  for (const name of Object.keys(expected).filter((n) => !n.endsWith('.csv'))) {
    if (!(await matches('data/' + name, name)))
      throw Error('Invalid offline data: ' + name + '. Run npm run geo first.')
  }
}
async function main() {
  setDefaultResultOrder('ipv4first')
  await fs.mkdir('data', { recursive: true })
  await fs.mkdir('.cache', { recursive: true })
  if (!(await matches('data/places.json', 'places.json'))) await require('./places.cjs').preparePlaces()
  if (!(await matches('data/places.json', 'places.json')))
    throw Error('Natural Earth index verification failed')
  for (const name of ['ip2region_v4.xdb', 'ip2region_v6.xdb'])
    await prepareRaw(
      name,
      'https://raw.githubusercontent.com/lionsoul2014/ip2region/' + regionVersion + '/data/' + name,
    )
  await prepareRaw(
    'ipinfo.mmdb',
    'https://github.com/Alice39s/ipinfo-csv-lite/releases/download/' +
      ipinfoVersion +
      '/ipinfo-lite.mmdb',
  )
  await prepare('city.mmdb')
  await prepare('asn.mmdb')
  if (await matches('data/networks.json', 'networks.json')) {
    console.log('Offline snapshot verified:', release, regionVersion, ipinfoVersion)
    return
  }
  const csv = await prepare('asn.csv')
  const networks = Object.create(null)
  const parser = createReadStream(csv).pipe(parse({ bom: true }))
  for await (const [first, , number, name] of parser) {
    if (!/^\d+$/.test(number)) throw Error('Invalid ASN')
    const entry = (networks[number] ??= { org: name, v4: 0, v6: 0 })
    entry[first.includes(':') ? 'v6' : 'v4']++
  }
  await fs.writeFile('data/networks.json.tmp', JSON.stringify({ release, networks }))
  if (!(await matches('data/networks.json.tmp', 'networks.json')))
    throw Error('ASN index digest mismatch')
  await fs.rename('data/networks.json.tmp', 'data/networks.json')
  console.log('DB-IP Lite', release, 'ready:', Object.keys(networks).length, 'ASNs')
}
if (require.main === module)
  (process.argv.includes('--verify') ? verify : main)().catch((e) => {
    console.error(e)
    process.exitCode = 1
  })
module.exports = { verify }
