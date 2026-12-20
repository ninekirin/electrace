import { Resvg } from '@resvg/resvg-js'
import { readFile, writeFile, mkdir } from 'node:fs/promises'
const mark = await readFile('src/mark.svg', 'utf8')
const art = `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024">
<defs>
<linearGradient id="slate" x1="0" x2="0.5" y1="0" y2="1">
 <stop stop-color="#293c4c"/><stop offset="1" stop-color="#0d131b"/>
</linearGradient>
<linearGradient id="line" x1="0" x2="0" y1="0" y2="1">
 <stop stop-color="#566975"/><stop offset="1" stop-color="#131b24"/>
</linearGradient>
</defs>
<rect x="76" y="76" width="872" height="872" rx="204" fill="url(#slate)" stroke="url(#line)" stroke-width="10"/>
<g transform="translate(200 187) scale(17.7)">${mark.slice(mark.indexOf('>') + 1, mark.lastIndexOf('</svg>'))}</g>
</svg>`
await mkdir('assets', { recursive: true })
const png = (size) => new Resvg(art, { fitTo: { mode: 'width', value: size } }).render().asPng()
await writeFile('assets/icon.png', png(512))
function chunk(name, data) {
  const header = Buffer.alloc(8)
  header.write(name)
  header.writeUInt32BE(data.length + 8, 4)
  return Buffer.concat([header, data])
}
const entries = { icp4: 16, icp5: 32, icp6: 64, ic07: 128, ic08: 256, ic09: 512, ic10: 1024 }
await writeFile(
  'assets/icon.icns',
  chunk('icns', Buffer.concat(Object.entries(entries).map(([id, size]) => chunk(id, png(size))))),
)
const sizes = [16, 24, 32, 48, 64, 128, 256]
const ico = Buffer.alloc(6 + 16 * sizes.length)
ico.writeUInt16LE(1, 2)
ico.writeUInt16LE(sizes.length, 4)
let offset = ico.length
const images = sizes.map((size, index) => {
  const data = png(size)
  const pos = 6 + index * 16
  ico[pos] = ico[pos + 1] = size % 256
  ico.writeUInt16LE(1, pos + 4)
  ico.writeUInt16LE(32, pos + 6)
  ico.writeUInt32LE(data.length, pos + 8)
  ico.writeUInt32LE(offset, pos + 12)
  offset += data.length
  return data
})
await writeFile('assets/icon.ico', Buffer.concat([ico, ...images]))
