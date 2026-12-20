import { existsSync, statSync, mkdirSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import path from 'node:path'

if (process.platform === 'darwin') {
  const output = path.resolve('.cache/native/ElectraceMap.node')
  const source = path.resolve('native/ElectraceMap.m')
  const includes = [
    process.env.NODE_INCLUDE_DIR,
    path.resolve(path.dirname(process.execPath), '../include/node'),
    '/opt/homebrew/include/node',
    '/usr/local/include/node',
  ]
  const include = includes.find((p) => p && existsSync(path.join(p, 'node_api.h')))
  if (!include) throw Error('Missing node_api.h. Set NODE_INCLUDE_DIR to the Node.js include directory.')
  if (
    !existsSync(output) ||
    [source, 'scripts/mapkit.mjs'].some((p) => statSync(p).mtimeMs > statSync(output).mtimeMs)
  ) {
    mkdirSync(path.dirname(output), { recursive: true })
    execFileSync(
      '/usr/bin/xcrun',
      [
        'clang',
        '-O2',
        '-bundle',
        '-undefined',
        'dynamic_lookup',
        '-fobjc-arc',
        '-arch',
        'arm64',
        '-arch',
        'x86_64',
        '-mmacosx-version-min=12.0',
        '-I',
        include,
        '-framework',
        'AppKit',
        '-framework',
        'CoreLocation',
        '-framework',
        'MapKit',
        '-framework',
        'QuartzCore',
        '-o',
        output,
        source,
      ],
      { stdio: 'inherit' },
    )
    console.log('Built Apple Maps support', output)
  }
}
