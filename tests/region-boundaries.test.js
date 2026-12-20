const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const ipaddr = require('ipaddr.js')
const { RegionIndex } = require('../desktop/region')

// Compare the searcher's output with the raw range record. This uses the endpoints
// directly, so it does not rely on the same directory or binary search for the reference.
for (const version of [4, 6]) {
  const file = 'data/ip2region_v' + version + '.xdb'
  test(
    'IPv' + version + ' XDB range endpoints agree with the stored region records',
    { skip: !fs.existsSync(file) },
    () => {
      const bytes = fs.readFileSync(file)
      const reader = new RegionIndex(bytes, version)
      const start = bytes.readUInt32LE(8),
        end = bytes.readUInt32LE(12)
      const width = version === 4 ? 4 : 16,
        size = width * 2 + 6
      for (let pos = start; pos <= end; pos += size * 251) {
        const n = bytes.readUInt16LE(pos + 2 * width),
          ptr = bytes.readUInt32LE(pos + 2 * width + 2)
        const [country, region, city, isp, code] = bytes
          .toString('utf8', ptr, ptr + n)
          .split('|')
          .map((z) => (z === '0' ? '' : z.trim()))
        const expected = country || isp ? { country, region, city, isp, code } : undefined
        for (const offset of [pos, pos + width]) {
          const raw = Buffer.from(bytes.subarray(offset, offset + width))
          if (width === 4) raw.reverse()
          const ip = ipaddr.fromByteArray(raw).toString()
          assert.deepEqual(reader.get(ip), expected, ip)
        }
      }
    },
  )
}
