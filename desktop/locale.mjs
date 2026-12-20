import english from './locales/en.json' with { type: 'json' }
import traditional from './locales/zh-TW.json' with { type: 'json' }

const catalogs = { 'zh-CN': {}, en: english, 'zh-TW': traditional }
let language = 'zh-CN'
export function setLanguage(value) {
  language = Object.hasOwn(catalogs, value) ? value : 'zh-CN'
}
export function getLanguage() {
  return language
}

// Use stable source phrases. Interpolation is one pass so a hostname or interface
// name that looks like another placeholder is never substituted or translated.
export function tr(key, values) {
  if (key == null) return ''
  const catalog = catalogs[language]
  const phrase = Object.hasOwn(catalog, key) ? catalog[key] : key
  if (!values) return phrase
  return phrase.replace(/\{(\w+)\}/g, (token, name) =>
    Object.hasOwn(values, name) ? String(values[name]) : token,
  )
}

// Older history snapshots contain human-readable errors. Translate only known
// diagnostics, leaving third party errors, user input and raw terminal output intact.
export function describe(message) {
  if (!message || language === 'zh-CN') return message || ''
  const exact = tr(message)
  if (exact !== message) return exact
  let m
  if ((m = /^无法解析域名，请检查输入和 IP 版本（([A-Z_0-9]+)）$/.exec(message)))
    return tr('无法解析域名，请检查输入和 IP 版本（{code}）', { code: m[1] })
  if ((m = /^系统命令退出，代码 ([\w-]+)$/.exec(message)))
    return tr('系统命令退出，代码 {code}', { code: m[1] })
  if ((m = /^所选接口没有可用 IPv([46]) 地址$/.exec(message)))
    return tr('所选接口没有可用 IPv{version} 地址', { version: m[1] })
  if ((m = /^本地数据库未收录 AS(\d+)$/.exec(message)))
    return tr('本地数据库未收录 AS{asn}', { asn: m[1] })
  return message
}
