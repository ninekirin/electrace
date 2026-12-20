const fs = require('node:fs/promises')
const path = require('node:path')
const { randomUUID } = require('node:crypto')

const providers = ['nextv4', 'ipip']
function checkProvider(provider) {
  if (!providers.includes(provider)) throw Error('不支持此令牌类型')
}
function tokenValue(value) {
  if (typeof value !== 'string' || !/^[\x21-\x7e]{1,1024}$/.test(value.trim()))
    throw Error('请填写有效的 API Token')
  return value.trim()
}

// The renderer receives only storage state. Tokens never enter settings, history or a subprocess.
class CredentialStore {
  constructor(folder, storage) {
    this.folder = folder
    this.storage = storage
    this.memory = new Map()
  }
  file(provider) {
    checkProvider(provider)
    return path.join(this.folder, provider + '.bin')
  }
  async status() {
    const state = {}
    for (const provider of providers) {
      if (this.memory.has(provider)) state[provider] = 'session'
      else {
        try {
          state[provider] = (await fs.stat(this.file(provider))).isFile() ? 'saved' : 'empty'
        } catch {
          state[provider] = 'empty'
        }
      }
    }
    return state
  }
  async available() {
    const storage = this.storage
    if (!storage || !(await storage.isAsyncEncryptionAvailable())) return false
    if (
      process.platform === 'linux' &&
      ['basic_text', 'unknown'].includes(storage.getSelectedStorageBackend())
    )
      return false
    return true
  }
  async read(provider) {
    const file = this.file(provider)
    if (this.memory.has(provider)) return this.memory.get(provider)
    try {
      const bytes = await fs.readFile(file)
      if (!(await this.available())) throw Error()
      return tokenValue((await this.storage.decryptStringAsync(bytes)).result)
    } catch (error) {
      if (error.code === 'ENOENT') return undefined
      throw Error('无法解锁已保存的 Token，请重新填写或改用仅本次运行')
    }
  }
  async change(provider, action, value) {
    const file = this.file(provider)
    if (action === 'forget' || action === 'session') {
      const temporary = action === 'session' ? tokenValue(value) : undefined
      await fs.rm(file, { force: true })
      this.memory.delete(provider)
      if (temporary) this.memory.set(provider, temporary)
    } else if (action === 'save') {
      const token = tokenValue(value)
      const temp = file + '.' + randomUUID() + '.tmp'
      try {
        if (!(await this.available())) throw Error()
        const encrypted = await this.storage.encryptStringAsync(token)
        await fs.mkdir(this.folder, { recursive: true, mode: 0o700 })
        await fs.writeFile(temp, encrypted, { flag: 'wx', mode: 0o600 })
        await fs.rename(temp, file)
        this.memory.delete(provider)
      } catch {
        throw Error('系统安全存储不可用，请选择仅本次运行')
      } finally {
        await fs.rm(temp, { force: true }).catch(() => {})
      }
    } else throw Error('未知令牌操作')
    return this.status()
  }
}
module.exports = { CredentialStore, tokenValue, checkProvider }
