const { tr } = require('./locale.mjs')
const { visibleNode, nodePlace } = require('./visible.mjs')
const source =
  'IPinfo Lite · https://ipinfo.io/ · CC BY-SA 4.0 (https://creativecommons.org/licenses/by-sa/4.0/) | ' +
  'IP Geolocation by DB-IP · https://db-ip.com · CC BY 4.0 | ip2region · https://github.com/lionsoul2014/ip2region'
function csvField(value) {
  let text = String(value ?? '')
  if (typeof value === 'string' && /^\s*[=+@-]/.test(text)) text = "'" + text
  return '"' + text.replaceAll('"', '""') + '"'
}

function report(run, format, hide = 0, display = 'auto') {
  if (!Number.isInteger(hide) || hide < 0 || hide > 64) throw Error(tr('隐藏跳数无效'))
  // Whitelist the exported fields. Raw output and target metadata can also contain masked IPs.
  const rounds = [...(run.previous || []), run].map(({ state, hops, at, roundStart }, index) => ({
    state,
    round: index + 1,
    started: new Date(at || roundStart || run.started).toISOString(),
    hops: hops.map(({ hop, nodes, times, annotations }) =>
      +hop <= hide
        ? { hop, hidden: true }
        : { hop, nodes: nodes.map((n) => visibleNode(n, display)), times, annotations },
    ),
  }))
  const meta = {
    started: new Date(run.started).toISOString(),
    state: run.state,
    config: hide && run.config ? { ...run.config, iface: undefined } : run.config,
    libraries: run.libraries,
    geoProvider: run.geoProvider,
    checkedAt: run.checkedAt && new Date(run.checkedAt).toISOString(),
  }
  const title = hide ? tr('[目标已隐藏]') : run.host + ' (' + run.address + ')'
  if (format === 'json')
    return JSON.stringify(
      {
        ...meta,
        ...(hide ? {} : { host: run.host, address: run.address }),
        previous: rounds.slice(0, -1),
        roundStarted: rounds.at(-1).started,
        hops: rounds.at(-1).hops,
        source,
      },
      null,
      2,
    )
  if (format === 'csv') {
    const rows = [
      [
        tr('目标'),
        tr('时间'),
        tr('轮次'),
        tr('状态'),
        tr('跳数'),
        'IP',
        tr('国家或地区'),
        tr('省州'),
        tr('城市'),
        'ASN',
        tr('组织'),
        tr('纬度'),
        tr('经度'),
        tr('探测 1 (ms)'),
        tr('探测 2 (ms)'),
        tr('探测 3 (ms)'),
        tr('标记'),
        tr('地理位置来源'),
        tr('地理位置'),
        tr('运营商'),
        tr('主机名'),
        tr('坐标来源'),
        tr('ASN 来源'),
        tr('匹配网段'),
        tr('在线查询状态'),
        'PTR',
        tr('主机名来源'),
        tr('数据库主机名'),
        tr('PTR 状态'),
        tr('数据来源'),
      ],
    ]
    for (const r of rounds)
      for (const h of r.hops) {
        const nodes = h.hidden
          ? [{ scope: tr('已隐藏') }]
          : h.nodes.length
            ? h.nodes
            : [{ scope: tr('无响应') }]
        for (const node of nodes)
          rows.push([
            title,
            r.started,
            r.round,
            r.state,
            h.hop,
            node.ip,
            tr(node.scope) || node.country,
            node.region,
            node.city,
            node.asn ? 'AS' + node.asn : '',
            node.org,
            node.lat,
            node.lon,
            h.times?.[0],
            h.times?.[1],
            h.times?.[2],
            h.annotations?.join(' '),
            tr(node.citySource),
            node.ip ? nodePlace(node, true) : '',
            node.isp,
            node.hostname,
            tr(node.coordinateSource),
            tr(node.asnSource),
            node.block,
            node.onlineError || (node.online ? 'ok' : ''),
            node.ptr?.join(' '),
            node.ptrState === 'ok'
              ? 'PTR'
              : node.ptrState === 'local'
                ? tr('本机')
                : node.hostname
                  ? 'MMDB'
                  : '',
            node.localHostname,
            node.ptrState,
            source,
          ])
      }
    return '\ufeff' + rows.map((row) => row.map(csvField).join(',')).join('\r\n')
  }
  if (format !== 'txt') throw Error(tr('不支持的格式'))
  return [
    'Electrace · ' + title,
    meta.started,
    ...(meta.checkedAt ? [tr('定位重查 ') + meta.checkedAt] : []),
    ...rounds.flatMap((r) => [
      tr('第 {n} 轮', { n: r.round }) + ' · ' + r.state + ' · ' + r.started,
      ...r.hops.map((h) => {
        if (h.hidden) return h.hop + tr('\t[已隐藏]')
        const locations = h.nodes
          .map((n) => {
            const label = nodePlace(n, true)
            return [
              n.ip,
              n.citySource ? '[' + tr(n.citySource) + '] ' + label : label,
              n.hostname,
              n.ptr?.length > 1 ? '[PTR] ' + n.ptr.join(', ') : '',
              n.localHostname ? '[MMDB] ' + n.localHostname : '',
              n.onlineError && '[' + n.attempted + '] ' + n.onlineError,
              n.asn ? 'AS' + n.asn : '',
              n.org,
              n.online?.isp && n.online.isp !== n.org ? n.online.isp : '',
            ]
              .filter(Boolean)
              .join(' ')
          })
          .join(' / ')
        return [
          h.hop,
          locations || tr('无响应'),
          h.times.map((t) => (t === '*' ? t : t + ' ms')).join('  '),
          h.annotations?.join(' '),
        ]
          .filter(Boolean)
          .join('\t')
      }),
    ]),
    source,
  ].join('\n')
}
module.exports = { report }
