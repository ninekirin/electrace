const fs = require('node:fs')
const path = require('node:path')

// Chromium cleans up a directory named "databases" at session startup.
// Adopt only known Electrace files, synchronously before app.ready. Keep
// Chromium's own profile (and any OS-backed encryption state) untouched.
function databaseFolder(profile) {
  const dest = path.join(profile, 'electrace-data', 'geo')
  const legacy = path.join(profile, 'databases')
  const marker = path.join(dest, '.migrated')
  const errors = {}
  if (fs.existsSync(marker) || !fs.existsSync(legacy)) return { dest, errors }
  const types = { city: 'mmdb', asn: 'mmdb', ipinfo: 'mmdb', overlay: 'mmdb', v4: 'xdb', v6: 'xdb' }
  for (const subdir of ['', 'updates']) {
    const root = path.join(legacy, subdir)
    if (
      !fs.lstatSync(legacy, { throwIfNoEntry: false })?.isDirectory() ||
      !fs.lstatSync(root, { throwIfNoEntry: false })?.isDirectory()
    )
      continue
    for (const [name, extension] of Object.entries(types)) {
      if (subdir && name === 'overlay') continue
      const filename = name + '.' + extension
      const source = path.join(root, filename)
      const target = path.join(dest, subdir, filename)
      try {
        const file = fs.lstatSync(source, { throwIfNoEntry: false })
        if (!file || !file.isFile() || fs.existsSync(target)) continue
        if (file.size > (extension === 'xdb' ? 128 : 512) * 1024 * 1024) {
          errors[name] = true
          continue
        }
        fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 })
        fs.copyFileSync(source, target, fs.constants.COPYFILE_EXCL | fs.constants.COPYFILE_FICLONE)
        fs.chmodSync(target, 0o600)
      } catch (e) {
        if (e.code !== 'EEXIST') errors[name] = true
      }
    }
  }
  if (!Object.keys(errors).length) {
    fs.mkdirSync(dest, { recursive: true, mode: 0o700 })
    fs.writeFileSync(marker, '1', { mode: 0o600 })
  }
  return { dest, errors }
}
module.exports = { databaseFolder }
