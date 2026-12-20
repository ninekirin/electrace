// Verify what a recipient actually extracts. This runs on the macOS packaging host.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { readFile, readdir, mkdtemp, rm, stat } from 'node:fs/promises'
import path from 'node:path'
import { strict as assert } from 'node:assert'
import { listPackage, extractFile, uncache } from '@electron/asar'
import pkg from '../package.json' with { type: 'json' }

const release = path.resolve('release', pkg.version)
const sourceFiles = [
  'main.js',
  'preload.js',
  'trace.js',
  'data/NOTICE.md',
  'data/ip2region-LICENSE.md',
  'data/ipinfo.mmdb',
  'data/asn.mmdb',
  'data/city.mmdb',
  'data/ip2region_v4.xdb',
  'data/ip2region_v6.xdb',
  'data/networks.json',
]
for (const folder of ['desktop', 'dist']) {
  for (const name of await readdir(folder, { recursive: true })) {
    const file = folder + '/' + name
    if ((await stat(file)).isFile()) sourceFiles.push(file)
  }
}
async function sha(file) {
  const digest = createHash('sha256')
  for await (const part of createReadStream(file)) digest.update(part)
  return digest.digest('hex')
}
async function contents(root, platform) {
  const isMac = platform === 'darwin'
  const resources = isMac ? 'Electrace.app/Contents/Resources' : 'resources'
  const file = path.join(root, resources, 'app.asar')
  const paths = new Set(listPackage(file))
  for (const name of paths)
    assert.ok(
      !/\/(?:\.cache|\.git|release|tests|credentials|history\.sqlite|accuracy\.js)(?:\/|$)/i.test(name),
      name,
    )
  const manifest = JSON.parse(extractFile(file, 'package.json'))
  assert.equal(manifest.version, pkg.version)
  assert.equal(manifest.main, 'main.js')
  for (const name of sourceFiles) {
    assert.ok(paths.has('/' + name), name + ' missing on ' + platform)
    assert.ok(extractFile(file, name).equals(await readFile(name)), name + ' stale on ' + platform)
  }
  for (const name of Object.keys(pkg.dependencies))
    assert.ok(paths.has('/node_modules/' + name + '/package.json'))
  for (const name of [
    'README.md',
    'docs/demo.png',
    'data/NOTICE.md',
    'data/ip2region-LICENSE.md',
    'dist/bundled-licenses.md',
  ])
    assert.equal(await sha(path.join(root, name)), await sha(name))
  if (isMac) {
    const app = path.join(root, 'Electrace.app')
    const binary = path.join(root, resources, 'ElectraceMap.node')
    execFileSync('/usr/bin/codesign', ['--verify', '--deep', '--strict', app])
    const arch = execFileSync('/usr/bin/lipo', ['-archs', binary], { encoding: 'utf8' })
    assert.match(arch, /arm64/)
    assert.match(arch, /x86_64/)
    assert.ok(
      (
        await stat(path.join(root, resources, 'electron.icns')).catch(() =>
          stat(path.join(root, resources, 'icon.icns')),
        )
      ).size > 1000,
    )
  } else if (platform === 'linux') {
    assert.ok((await stat(path.join(root, 'Electrace'))).mode & 0o111)
  } else {
    assert.ok((await stat(path.join(root, 'Electrace.exe'))).size > 1000000)
  }
  uncache(file)
}
const archives = !process.argv.includes('--folders')
if (archives)
  execFileSync('/usr/bin/shasum', ['-a', '256', '-c', 'SHA256SUMS'], { cwd: release, stdio: 'inherit' })
for (const [platform, arch, name] of [
  ['darwin', 'arm64', 'Electrace-macOS-arm64.zip'],
  ['win32', 'x64', 'Electrace-Windows-x64.zip'],
  ['linux', 'x64', 'Electrace-Linux-x64.tar.gz'],
]) {
  const folder = ['Electrace', platform, arch].join('-')
  if (!archives) await contents(path.join(release, folder), platform)
  else {
    const temp = await mkdtemp(path.resolve('.cache/extract-'))
    try {
      const file = path.join(release, name)
      if (platform === 'darwin') execFileSync('/usr/bin/ditto', ['-x', '-k', file, temp])
      else if (platform === 'win32') execFileSync('/usr/bin/unzip', ['-q', file, '-d', temp])
      else execFileSync('/usr/bin/tar', ['-xzf', file, '-C', temp])
      await contents(path.join(temp, folder), platform)
    } finally {
      await rm(temp, { recursive: true, force: true })
    }
  }
  console.log('Verified', archives ? name : folder, pkg.version, sourceFiles.length, 'application files')
}
