// Only geographic names are indexed. The map has no IP ranges or query service.
const { createHash } = require('node:crypto')
const fs = require('node:fs/promises')
const url =
  'https://raw.githubusercontent.com/nvkelso/natural-earth-vector/v5.1.2/geojson/ne_10m_populated_places.geojson'
const expected = '9b8e3de09048ef00dfc70357dbb9fa324493f214b5e0ae4daf1aa79a8d10116b'

function build(features) {
  const names = new Map()
  for (const { properties: p, geometry } of features) {
    const code = p.ISO_A2
    if (!/^[A-Z]{2}$/.test(code) || geometry.type !== 'Point') continue
    const [x, y] = geometry.coordinates
    if (!Number.isFinite(x) || Math.abs(x) > 180 || !Number.isFinite(y) || Math.abs(y) > 90) continue
    const aliases = [p.NAME, p.NAMEASCII, p.NAME_EN]
    if (['CN', 'TW', 'HK', 'MO'].includes(code)) aliases.push(p.NAME_ZH, p.NAME_ZHT)
    const keys = new Set(
      aliases
        .filter((v) => typeof v === 'string' && v.trim())
        .map((v) => code + '/' + v.trim().toLowerCase().replace(/市$/, '').replace(/臺/g, '台')),
    )
    for (const key of keys) {
      // Do not pick one of several same-named places, even if one is much larger.
      names.set(key, names.has(key) ? null : [+y.toFixed(4), +x.toFixed(4)])
    }
  }
  return Object.fromEntries([...names].filter(([, v]) => v))
}

async function preparePlaces(file) {
  let bytes
  if (file) bytes = await fs.readFile(file)
  else {
    const response = await fetch(url, { signal: AbortSignal.timeout(180000) })
    if (!response.ok) throw Error('Natural Earth HTTP ' + response.status)
    bytes = Buffer.from(await response.arrayBuffer())
  }
  if (createHash('sha256').update(bytes).digest('hex') !== expected)
    throw Error('Natural Earth file verification failed')
  const places = build(JSON.parse(bytes).features)
  await fs.writeFile('data/places.json.tmp', JSON.stringify(places) + '\n')
  await fs.rename('data/places.json.tmp', 'data/places.json')
}
if (require.main === module)
  preparePlaces(process.argv[2]).catch((e) => {
    console.error(e)
    process.exitCode = 1
  })
module.exports = { preparePlaces, build }
