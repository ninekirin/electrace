import { packager } from '@electron/packager'
import { createReadStream, existsSync } from 'node:fs'
import { cp, mkdir, mkdtemp, rm, writeFile, readFile, readdir } from 'node:fs/promises'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { verify } from './geo.cjs'
const require = createRequire(import.meta.url)
const pkg = require('../package.json')
const electronVersion = require('electron/package.json').version
const checksums = require('electron/checksums.json')
const [platform = process.platform, arch = process.arch] = process.argv.slice(2)
await verify()
if (!['win32', 'linux', 'darwin'].includes(platform) || !['arm64', 'x64'].includes(arch))
  throw Error('Use darwin, win32 or linux and arm64 or x64')
const archive = 'electron-v' + electronVersion + '-' + platform + '-' + arch + '.zip'
const cache = path.resolve('.cache/electron')
const zip = path.join(cache, archive)
if (existsSync(zip)) {
  const digest = createHash('sha256')
  for await (const part of createReadStream(zip)) digest.update(part)
  if (digest.digest('hex') !== checksums[archive]) throw Error('Electron checksum mismatch: ' + archive)
}
await mkdir('.cache', { recursive: true })
const dir = await mkdtemp(path.resolve('.cache/app-'))
const out = path.resolve('release', pkg.version)
try {
  // Restrict the application payload to the runtime and the packaged databases.
  const files = [
    'dist',
    'main.js',
    'trace.js',
    'preload.js',
    'desktop',
    'assets/icon.png',
    'data/asn.mmdb',
    'data/ipinfo.mmdb',
    'data/city.mmdb',
    'data/networks.json',
    'data/NOTICE.md',
    'data/ip2region_v4.xdb',
    'data/ip2region_v6.xdb',
    'data/ip2region-LICENSE.md',
  ]
  for (const name of Object.keys(pkg.dependencies)) {
    const moduleDir = 'node_modules/' + name
    const manifest = JSON.parse(await readFile(path.join(moduleDir, 'package.json'), 'utf8'))
    if (Object.keys(manifest.dependencies ?? {}).length)
      throw Error('Review new transitive dependencies: ' + name)
    files.push(moduleDir)
  }
  for (const file of files) await cp(file, path.join(dir, file), { recursive: true })
  const { name, productName, description, main, version, type, dependencies } = pkg
  await writeFile(
    path.join(dir, 'package.json'),
    JSON.stringify({ name, productName, description, main, version, type, dependencies }),
  )
  const [folder] = await packager({
    dir,
    out,
    name: productName,
    platform,
    arch,
    appBundleId: 'app.electrace.desktop',
    appCategoryType: 'public.app-category.utilities',
    electronVersion,
    electronZipDir: existsSync(zip) ? cache : undefined,
    download: { checksums },
    icon: platform === 'linux' ? undefined : path.resolve('assets/icon'),
    extraResource: platform === 'darwin' ? [path.resolve('.cache/native/ElectraceMap.node')] : undefined,
    asar: true,
    prune: false,
    overwrite: true,
  })
  for (const file of [
    'README.md',
    'docs/demo.png',
    'data/NOTICE.md',
    'data/ip2region-LICENSE.md',
    'dist/bundled-licenses.md',
  ]) {
    await cp(file, path.join(folder, file))
  }
  if (platform === 'darwin' && process.platform === 'darwin') {
    const app = path.join(folder, productName + '.app')
    // macOS requests a sandbox extension for the helper's Resources directory on launch.
    const frameworks = path.join(app, 'Contents', 'Frameworks')
    for (const helper of await readdir(frameworks)) {
      if (helper.startsWith(productName + ' Helper') && helper.endsWith('.app'))
        await mkdir(path.join(frameworks, helper, 'Contents', 'Resources'), { recursive: true })
    }
    execFileSync('codesign', ['--force', '--deep', '--sign', '-', app], { stdio: 'inherit' })
    execFileSync('codesign', ['--verify', '--deep', '--strict', app], { stdio: 'inherit' })
  }
  console.log('Packaged', folder)
} finally {
  await rm(dir, { recursive: true, force: true })
}
