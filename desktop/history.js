const { DatabaseSync } = require('node:sqlite')
const { options } = require('../trace')
const { templates } = require('./templates')
const { providers } = require('./lookups')
const { visibleNode } = require('./visible.mjs')

const defaults = {
  theme: 'dark',
  saveHistory: true,
  proxy: false,
  locateOrigin: 'ask',
  language: 'zh-CN',
  provider: 'offline',
  nextRegion: 'auto',
  ptr: 'trace',
  geoDisplay: 'auto',
  asnDisplay: 'auto',
  config: options(),
  templates: templates(),
}
function preferences(value) {
  if (
    !['dark', 'light', 'system'].includes(value?.theme) ||
    typeof value.saveHistory !== 'boolean' ||
    typeof value.proxy !== 'boolean' ||
    !['ask', 'on', 'local', 'off'].includes(value.locateOrigin ?? 'ask') ||
    !['auto', 'city', 'ip2region'].includes(value.geoDisplay ?? 'auto') ||
    !['auto', 'asn', 'ipinfo'].includes(value.asnDisplay ?? 'auto') ||
    !['zh-CN', 'zh-TW', 'en'].includes(value.language ?? defaults.language) ||
    !providers.includes(value.provider ?? defaults.provider) ||
    !['auto', 'cn'].includes(value.nextRegion ?? defaults.nextRegion) ||
    !['off', 'trace', 'all'].includes(value.ptr ?? defaults.ptr)
  )
    throw Error('设置无效')
  return {
    theme: value.theme,
    saveHistory: value.saveHistory,
    proxy: value.proxy,
    locateOrigin: value.locateOrigin ?? 'ask',
    language: value.language ?? defaults.language,
    provider: value.provider ?? defaults.provider,
    nextRegion: value.nextRegion ?? defaults.nextRegion,
    ptr: value.ptr ?? defaults.ptr,
    geoDisplay: value.geoDisplay ?? 'auto',
    asnDisplay: value.asnDisplay ?? 'auto',
    config: options(value.config),
    templates: templates(value.templates),
  }
}

class History {
  constructor(file) {
    this.db = new DatabaseSync(file)
    this.db.exec(`
      PRAGMA secure_delete=ON;
      PRAGMA busy_timeout=2000;
      CREATE TABLE IF NOT EXISTS traces(
        id TEXT PRIMARY KEY, started INTEGER NOT NULL, starred INTEGER NOT NULL DEFAULT 0,
        body TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS by_time ON traces(started DESC);
      CREATE TABLE IF NOT EXISTS settings(id INTEGER PRIMARY KEY,body TEXT NOT NULL);
    `)
  }
  getSettings() {
    const row = this.db.prepare('SELECT body FROM settings WHERE id=1').get()
    if (!row) return { ...defaults }
    try {
      return preferences({ ...defaults, ...JSON.parse(row.body) })
    } catch {
      return { ...defaults }
    }
  }
  setSettings(input) {
    const value = preferences(input)
    this.db.prepare('INSERT OR REPLACE INTO settings VALUES (1,?)').run(JSON.stringify(value))
    return value
  }
  trim() {
    this.db.exec(
      'DELETE FROM traces WHERE id IN (SELECT id FROM traces WHERE starred=0 ORDER BY started DESC,rowid DESC LIMIT -1 OFFSET 100)',
    )
  }
  add(run) {
    if (!run.hops.length || !this.getSettings().saveHistory) return false
    this.db.exec('BEGIN IMMEDIATE')
    try {
      this.db
        .prepare('INSERT INTO traces(id,started,body) VALUES(?,?,?)')
        .run(run.id, run.started, JSON.stringify(run))
      this.trim()
      this.db.exec('COMMIT')
      return true
    } catch (e) {
      this.db.exec('ROLLBACK')
      throw e
    }
  }
  list() {
    return this.db
      .prepare(
        `SELECT id, started, starred, body ->> 'host' AS host,
      body ->> 'address' AS address, body ->> 'state' AS state, body ->> 'ended' AS ended,
      json_array_length(body, '$.hops') AS count, body ->> '$.hops[#-1].times' AS times,
      body -> '$.destination' AS snapshot, body ->> '$.geoProvider' AS geoProvider
      FROM traces ORDER BY started DESC,rowid DESC`,
      )
      .all()
      .map(({ snapshot, ...row }) => {
        const raw = snapshot ? JSON.parse(snapshot) : undefined
        // Retain offline alternatives for language/preference changes. For older online
        // snapshots, discard any pre-filled offline fields before search and tooltips.
        const destination = raw?.online || raw?.onlinePending ? visibleNode(raw) : raw
        return {
          ...row,
          destination,
          hostname: destination?.hostname,
          asn: destination?.asn,
          onlineLabel: destination?.online?.label,
          starred: !!row.starred,
          times: JSON.parse(row.times || '[]'),
        }
      })
  }
  get(id) {
    const row = this.db.prepare('SELECT body FROM traces WHERE id=?').get(id)
    return row ? JSON.parse(row.body) : null
  }
  change(action, id) {
    if (action === 'star') {
      this.db.prepare('UPDATE traces SET starred=1-starred WHERE id=?').run(id)
      this.trim()
    } else if (action === 'remove') {
      this.db.prepare('DELETE FROM traces WHERE id=?').run(id)
    } else if (action === 'clear') {
      this.db.exec('DELETE FROM traces WHERE starred=0')
    } else throw Error('未知历史记录操作')
    return this.list()
  }
  close() {
    this.db.close()
  }
}
module.exports = { History, preferences }
