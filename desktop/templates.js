// OpenTrace-style field paths, including array indexes. Never evaluate templates as code.
const fields = ['address', 'org', 'asn', 'lat', 'lon', 'hostname']
const defaults = {
  address: '{.country.names.zh-CN} {.subdivisions.0.names.en} {.city.names.en}',
  org: '{.autonomous_system_organization}',
  asn: '{.autonomous_system_number}',
  lat: '{.location.latitude}',
  lon: '{.location.longitude}',
  hostname: '{.hostname}',
}
function templates(input) {
  return Object.fromEntries(
    fields.map((key) => {
      const value = input?.[key] ?? defaults[key]
      if (typeof value !== 'string' || value.length > 300) throw Error('字段模板不正确')
      return [key, value]
    }),
  )
}
function render(template, row) {
  let found = false
  const value = template
    .replace(/\{\.?([\p{L}\p{N}_.-]+)\}/gu, (_, key) => {
      let v = row
      for (const segment of key.split('.')) {
        if (!v || typeof v !== 'object' || !Object.hasOwn(v, segment)) return ''
        v = v[segment]
      }
      if (!['string', 'number', 'bigint'].includes(typeof v) || !String(v).trim()) return ''
      found = true
      return String(v)
    })
    .trim()
  return found ? value.slice(0, 240) : ''
}
function mappedFields(row, mapping) {
  return Object.fromEntries(fields.map((key) => [key, render(mapping[key], row)]))
}
function preview(row, mapping) {
  const paths = []
  function collect(value, prefix, depth) {
    if (paths.length >= 128 || depth > 10 || value == null || Buffer.isBuffer(value)) return
    if (typeof value === 'object') {
      for (const key of Object.keys(value).slice(0, 128)) {
        if (/^[\p{L}\p{N}_-]{1,100}$/u.test(key)) collect(value[key], prefix + '.' + key, depth + 1)
      }
    } else if (['string', 'number', 'bigint'].includes(typeof value)) {
      paths.push({ path: '{' + prefix + '}', sample: String(value).slice(0, 160) })
    }
  }
  collect(row, '', 0)
  return { paths, values: mappedFields(row, templates(mapping)) }
}
function overlay(node, row, mapping) {
  const values = mappedFields(row, mapping)
  if (values.address) node.addressLabel = values.address
  if (values.hostname) node.hostname = values.hostname
  if (values.org) node.org = values.org
  const asn = Number(values.asn.replace(/^AS\s*/i, ''))
  if (Number.isInteger(asn) && asn > 0 && asn <= 4294967295) {
    delete node.block
    if (!values.org) delete node.org
    node.asn = asn
    node.asnSource = '自定义模板'
  }
  if (
    values.lat &&
    values.lon &&
    Math.abs(Number(values.lat)) <= 90 &&
    Math.abs(Number(values.lon)) <= 180
  ) {
    node.lat = Number(values.lat)
    node.lon = Number(values.lon)
    node.coordinateSource = '自定义模板'
  }
}
module.exports = { render, templates, overlay, preview }
