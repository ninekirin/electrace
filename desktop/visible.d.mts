import type { GeoDisplay, Language, NodeInfo } from '../src/model'
export function visibleNode(n: NodeInfo, display?: GeoDisplay, lang?: Language): NodeInfo
export function nodePlace(n: NodeInfo, full?: boolean): string
export function visibleHostname(n: NodeInfo): string | undefined
