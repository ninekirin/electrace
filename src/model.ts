import { tr, getLanguage, describe } from '../desktop/locale.mjs'
import { visibleNode, nodePlace } from '../desktop/visible.mjs'
export type NodeInfo = {
  ip: string
  scope?: string
  code?: string
  country?: string
  region?: string
  city?: string
  lat?: number
  lon?: number
  isp?: string
  asn?: number
  org?: string
  block?: string
  geoError?: boolean
  asnError?: boolean
  addressLabel?: string
  hostname?: string
  ptr?: string[]
  recordedPtr?: boolean
  ptrState?: 'local' | 'pending' | 'ok' | 'missing' | 'timeout' | 'error' | 'private' | 'cancelled'
  localHostname?: string
  countryEn?: string
  cityEn?: string
  regionEn?: string
  ipinfoError?: boolean
  attempted?: string
  onlineError?: string
  onlinePending?: boolean
  online?: {
    source: string
    label: string
    anycast: boolean
    block?: string
    country?: string
    code?: string
    city?: string
    region?: string
    org?: string
    isp?: string
    asn?: number
    lat?: number
    lon?: number
  }
  coordinateSource?: string
  citySource?: string
  asnSource?: string
  regionError?: boolean
  alternative?: { country: string; region: string; city: string; isp: string; code: string }
  overlayError?: boolean
}
export type Hop = {
  hop: string
  ips: string[]
  times: string[]
  nodes: NodeInfo[]
  annotations?: string[]
}
export type Config = {
  family: 'auto' | '4' | '6'
  protocol: 'default' | 'icmp'
  maxHops: number
  timeout: number
  rounds: number
  engine: 'system' | 'nexttrace'
  probes: number
  duration: number
  iface: string
}
export type GeoDisplay = 'auto' | 'city' | 'ip2region'
export type Provider = 'offline' | 'nexttrace' | 'nextv4' | 'ipip' | 'ipsb'
export type TokenProvider = 'nextv4' | 'ipip'
export type Credentials = Record<TokenProvider, 'empty' | 'saved' | 'session'>
export type Language = 'zh-CN' | 'zh-TW' | 'en'
export type MapProvider = 'offline' | 'osm' | 'apple'
export type ApplePreview = {
  width: number
  height: number
  jpeg: string
  paths: { points: [number, number][]; gap: boolean }[]
  pins: { x: number; y: number; primary: boolean; hop: number; title: string }[]
}
export type AppleState = {
  previewStatus: number
  previewId: number
  preview?: ApplePreview
  onscreen: boolean
  frames: number
  loaded: number
  started: number
  selected: number
  rendered: number
  points: number
  lines: number
  visible: boolean
}
export type Preview = { paths: { path: string; sample: string }[]; values: Settings['templates'] }
export type Settings = {
  theme: 'dark' | 'light' | 'system'
  saveHistory: boolean
  locateOrigin: 'ask' | 'on' | 'local' | 'off'
  proxy: boolean
  language: Language
  provider: Provider
  ptr: 'off' | 'trace' | 'all'
  nextRegion: 'cn' | 'auto'
  geoDisplay: GeoDisplay
  asnDisplay: 'auto' | 'asn' | 'ipinfo'
  config: Config
  templates: Record<'address' | 'hostname' | 'asn' | 'org' | 'lat' | 'lon', string>
}
export type State =
  'resolving' | 'running' | 'reached' | 'failed' | 'incomplete' | 'stopped' | 'demo' | 'finished'
export type Run = {
  origin?: NodeInfo
  originMode?: Settings['locateOrigin']
  id: string
  host: string
  config: Config
  address?: string
  destination?: NodeInfo
  started: number
  ended?: number
  state: State
  hops: Hop[]
  lines: string[]
  error?: string
  warning?: string
  previous?: { hops: Hop[]; lines: string[]; state: State; at?: number; ended?: number }[]
  round?: number
  deadline?: number
  roundStart?: number
  checkedAt?: number
  libraries?: DataStatus
  waiting?: boolean
  geoProvider?: Provider
  enriching?: boolean
}
export type Entry = Pick<Run, 'id' | 'started' | 'ended' | 'host' | 'state' | 'address'> & {
  count: number
  starred: boolean
  times: string[]
  hostname?: string
  onlineLabel?: string
  asn?: number
  geoProvider?: Provider
  destination?: NodeInfo
}
export type EngineStatus = { ready: boolean; version: string; asset?: string; size?: number }
export type DatabaseKey = 'city' | 'asn' | 'overlay' | 'ipinfo' | 'v4' | 'v6'
export type ManagedKey = Exclude<DatabaseKey, 'overlay'>
export type Catalog = Record<
  ManagedKey,
  {
    state: 'manual' | 'unavailable' | 'current' | 'available' | 'changed'
    version?: string
    size?: number
  }
>
export type DownloadStatus = { received: number; total: number }
export type DataStatus = {
  updated?: Partial<Record<ManagedKey, boolean>>
  databases: { city: string; asn: string; networks: string }
  regions: Record<number, string>
  ipinfoDate?: string
  asnDisplay?: Settings['asnDisplay']
  custom: Record<DatabaseKey, boolean>
  fallbacks: Partial<Record<DatabaseKey, boolean>>
}
export type Boot = DataStatus & {
  settings: Settings
  history: Entry[]
  version: string
  platform: string
  storeError: string
  next: EngineStatus
  credentials: Credentials
  appleMaps: boolean
}
export type Adapter = { name: string; addresses: string[]; tunnel: boolean }
export type Check = {
  id: string
  title: string
  detail: string
  level: 'ok' | 'info' | 'warn' | 'error'
}
export type NetworkRoute = { name: string; gateway?: string }
export type Diagnosis = {
  adapters: Adapter[]
  checks: Check[]
  base?: NetworkRoute
  target?: NetworkRoute
  ip?: string
  selected?: string
  version: number
  proxy?: boolean
  dnsServers: number
}
export type Origins = { prefix: string; asns: number[]; at: number } | { error: string }
export type Result =
  | { type: 'ip'; node: NodeInfo }
  | { type: 'asn'; asn: number; org: string; v4: number; v6: number }
  | { error: string }
export type Page = 'trace' | 'lookup' | 'history'
export type Action = 'star' | 'remove' | 'clear'
export type Format = 'txt' | 'json' | 'csv'
declare global {
  interface Window {
    electrace: {
      boot(): Promise<Boot>
      settings(input: Settings): Promise<Settings>
      start(input: { host: string; config: Config }, sequence: number): Promise<Run>
      stop(): Promise<void>
      onProgress(fn: (sequence: number, run: Run) => void): () => void
      list(): Promise<Entry[]>
      load(id: string): Promise<Run | null>
      relocalize(id: string, restore: boolean): Promise<Run>
      change(action: Action, id?: string): Promise<Entry[]>
      query(input: string, sequence?: number): Promise<Result>
      onQueryProgress(cb: (sequence: number, result: Result) => void): () => void
      cancelRecheck(): Promise<void>
      cancelQuery(): Promise<void>
      appleMap(payload: Record<string, unknown> | null): Promise<AppleState | undefined>
      onSettings(cb: () => void): () => void
      onAppleState(cb: (state: AppleState) => void): () => void
      bgp(ip: string): Promise<Origins>
      ptr(ip: string): Promise<Pick<NodeInfo, 'hostname' | 'ptr' | 'ptrState'>>
      credential(
        provider: TokenProvider,
        action: 'save' | 'session' | 'forget',
        value?: string,
      ): Promise<Credentials>
      testCredential(provider: TokenProvider, value?: string): Promise<string>
      preview(ip: string, mapping: Settings['templates']): Promise<Preview>
      link(
        which:
          | 'db'
          | 'cc'
          | 'natural'
          | 'osm'
          | 'issue'
          | 'next'
          | 'ip2region'
          | 'nextv4'
          | 'ipip'
          | 'ipsb'
          | 'ipinfo'
          | 'nextdata'
          | 'sharealike'
          | 'ipinfoHome'
          | 'appleLegal'
          | 'mirror'
          | 'dbipAsn'
          | 'dbipCity',
      ): Promise<void>
      diagnose(input: {
        host: string
        address?: string
        dnsFailed?: boolean
        resolveDNS?: boolean
        config: Config
      }): Promise<Diagnosis>
      engine(mode: 'import' | 'download'): Promise<EngineStatus | undefined>
      database(which: DatabaseKey, restore: boolean): Promise<DataStatus | undefined>
      checkDatabases(): Promise<Catalog | undefined>
      updateDatabase(key: ManagedKey): Promise<DataStatus | undefined>
      onDataProgress(fn: (info: DownloadStatus) => void): () => void
      cancelUpdate(): Promise<void>
      onDownload(fn: (progress: number) => void): () => void
      copy(text: string): Promise<void>
      export(
        id: string,
        format: Format,
        hide: number,
        copy: boolean,
        checkedAt?: number,
      ): Promise<boolean>
    }
  }
}

export const api = window.electrace
export const stateLabels: Record<State, string> = {
  resolving: '正在解析',
  running: '追踪中',
  reached: '已到达',
  failed: '追踪失败',
  incomplete: '未确认到达',
  stopped: '已停止',
  demo: '示例路线',
  finished: '监测结束',
}
export function entryLocation(entry: Entry, display: GeoDisplay = 'auto') {
  const n = entry.destination
  if (!n) return entry.onlineLabel || ''
  return nodePlace(visibleNode(n, display))
}
export function timeLabel(start: number) {
  return new Date(start).toLocaleString(getLanguage(), {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  })
}
export { average, ms } from './routeStats.mts'
export function place(n: NodeInfo, full = false) {
  return nodePlace(n, full)
}
export function mapPlace(n: NodeInfo) {
  return n.city || n.region || n.country || n.addressLabel || n.online?.label || tr('估算坐标')
}
export function visibleHops(hops: Hop[], display: GeoDisplay) {
  return hops.map((h) => ({ ...h, nodes: h.nodes.map((n) => visibleNode(n, display)) }))
}
export const errorMessage = (error: unknown) =>
  error instanceof Error ? describe(error.message) : tr('操作失败')
