// ip2region XDB v3. The /16 directory points into a sorted list of address ranges.
const ipaddr = require('ipaddr.js')
const directoryEnd = 256 + 65536 * 8
class RegionIndex {
  constructor(buffer, expected) {
    if (buffer.length < directoryEnd || buffer.readUInt16LE(0) !== 3 || buffer.readUInt16LE(18) !== 4)
      throw Error('请选择 ip2region v3 的 XDB 文件')
    this.version = buffer.readUInt16LE(16)
    if (![4, 6].includes(this.version) || (expected && this.version !== expected))
      throw Error('XDB 的 IP 版本不匹配')
    const size = this.version === 4 ? 14 : 38
    const start = buffer.readUInt32LE(8),
      last = buffer.readUInt32LE(12)
    const invalid = () => {
      throw Error('XDB 索引损坏或文件不完整')
    }
    if (start < directoryEnd || last < start || last + size !== buffer.length || (last - start) % size)
      invalid()
    let maxEnd = 0
    for (let i = 256; i < directoryEnd; i += 8) {
      const first = buffer.readUInt32LE(i),
        end = buffer.readUInt32LE(i + 4)
      if (!first && !end) continue
      if (
        first < start ||
        first > last ||
        end < first ||
        end > buffer.length ||
        (first - start) % size ||
        (end - first) % size
      )
        invalid()
      maxEnd = Math.max(maxEnd, end)
    }
    if (!maxEnd) invalid()
    // The current maker writes an exclusive directory end (including EOF for the last bucket).
    // Some writers use the start of the final record instead.
    this.exclusive = maxEnd === buffer.length
    for (let i = start; i <= last; i += size) {
      const n = buffer.readUInt16LE(i + size - 6),
        ptr = buffer.readUInt32LE(i + size - 4)
      if (!n || ptr < directoryEnd || ptr + n > start) invalid()
    }
    this.created = new Date(buffer.readUInt32LE(4) * 1000).toISOString().slice(0, 10)
    this.buffer = buffer
  }
  get(ip) {
    const key = Buffer.from(ipaddr.parse(ip).toByteArray())
    const b = this.buffer
    const width = key.length
    if (width !== (this.version === 4 ? 4 : 16)) return
    const offset = 256 + key.readUInt16BE() * 8
    const begin = b.readUInt32LE(offset),
      end = b.readUInt32LE(offset + 4)
    if (!begin) return
    const size = 2 * width + 6
    const compare =
      width === 4
        ? (pos) => key.readUInt32BE() - b.readUInt32LE(pos)
        : (pos) => key.compare(b, pos, pos + width)
    let lo = 0,
      hi = (end - begin) / size - (this.exclusive ? 1 : 0)
    while (lo <= hi) {
      const mid = (lo + hi) >>> 1
      const pos = begin + mid * size
      if (compare(pos) < 0) hi = mid - 1
      else if (compare(pos + width) > 0) lo = mid + 1
      else {
        const n = b.readUInt16LE(pos + 2 * width),
          ptr = b.readUInt32LE(pos + 2 * width + 2)
        if (!n || ptr + n > b.length) return
        const [country, region, city, isp, code] = b
          .toString('utf8', ptr, ptr + n)
          .split('|', 5)
          .map((v) => (v === '0' ? '' : v.trim().slice(0, 120)))
        if (!country && !isp) return
        return { country, region, city, isp, code }
      }
    }
  }
}
module.exports = { RegionIndex }
