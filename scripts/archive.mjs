// Build and verify the three local release archives on the macOS packaging host.
import { execFileSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { writeFile, rename } from 'node:fs/promises'
import { join } from 'node:path'

if (process.platform !== 'darwin')
  throw Error('This archive script uses macOS ditto. Use npm run package for a native directory.')
import pkg from '../package.json' with { type: 'json' }
const cwd = join('release', pkg.version)
const call = (tool, args) =>
  execFileSync(tool, args, { cwd, stdio: 'inherit', env: { ...process.env, COPYFILE_DISABLE: '1' } })
const digests = []
for (const [folder, name] of [
  ['Electrace-darwin-arm64', 'Electrace-macOS-arm64.zip'],
  ['Electrace-win32-x64', 'Electrace-Windows-x64.zip'],
  ['Electrace-linux-x64', 'Electrace-Linux-x64.tar.gz'],
]) {
  console.log('Creating', name)
  const temp = randomUUID() + '-' + name
  if (name.endsWith('.zip')) {
    if (name.includes('macOS'))
      call('/usr/bin/ditto', ['-c', '-k', '--norsrc', '--keepParent', folder, temp])
    else call('/usr/bin/zip', ['-qr', temp, folder, '-x', '*/.DS_Store', '*/._*'])
    call('/usr/bin/unzip', ['-tq', temp])
  } else {
    call('/usr/bin/tar', [
      '--no-xattrs',
      '--uname',
      'root',
      '--gname',
      'root',
      '--uid',
      '0',
      '--gid',
      '0',
      '--exclude=.DS_Store',
      '--exclude=._*',
      '-czf',
      temp,
      folder,
    ])
    call('/usr/bin/gzip', ['-t', temp])
  }
  await rename(join(cwd, temp), join(cwd, name))
  const digest = createHash('sha256')
  for await (const bytes of createReadStream(join(cwd, name))) digest.update(bytes)
  digests.push(digest.digest('hex') + '  ' + name)
}
await writeFile(join(cwd, 'SHA256SUMS'), digests.join('\n') + '\n')
call('/usr/bin/shasum', ['-a', '256', '-c', 'SHA256SUMS'])
