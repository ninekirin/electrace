import { tr } from '../desktop/locale.mjs'
import type { NodeInfo, Run, Hop } from './model'

// Documentation-only IPs and AS numbers. No public host is contacted.
export function example(): Run {
  const hop = (i: number, ip: string, times: string[], node?: Omit<NodeInfo, 'ip'>): Hop => ({
    hop: String(i),
    times,
    ips: ip ? [ip] : [],
    nodes: node ? [{ ip, ...node }] : [],
  })
  const east = { country: tr('中国'), code: 'CN', asn: 64496, org: tr('示例接入网络') }
  const transit = { asn: 64497, org: tr('示例国际骨干网') }
  const west = { country: tr('美国'), code: 'US', asn: 64498, org: tr('示例数据中心') }
  const hops = [
    hop(1, '192.168.1.1', ['0.52', '0.49', '0.54'], { scope: tr('局域网') }),
    hop(2, '192.0.2.1', ['3.42', '3.15', '3.91'], {
      ...east,
      city: tr('杭州'),
      lat: 30.27,
      lon: 120.16,
    }),
    hop(3, '192.0.2.8', ['8.29', '8.62', '9.13'], {
      ...east,
      city: tr('上海'),
      lat: 31.23,
      lon: 121.47,
    }),
    hop(4, '', ['*', '*', '*']),
    hop(5, '198.51.100.27', ['37.23', '*', '39.35'], {
      ...transit,
      country: tr('日本'),
      code: 'JP',
      city: tr('东京'),
      lat: 35.68,
      lon: 139.69,
    }),
    hop(6, '198.51.100.49', ['118.18', '121.44', '119.37'], {
      ...transit,
      country: tr('美国'),
      code: 'US',
      city: tr('西雅图'),
      lat: 47.61,
      lon: -122.33,
    }),
    hop(7, '203.0.113.8', ['131.69', '128.56', '129.10'], {
      ...west,
      city: tr('旧金山'),
      lat: 37.77,
      lon: -122.42,
    }),
    hop(8, '203.0.113.42', ['142.06', '141.72', '140.22'], {
      ...west,
      city: tr('洛杉矶'),
      lat: 34.05,
      lon: -118.24,
    }),
  ]
  return {
    id: 'demo',
    host: 'example.test',
    address: '203.0.113.42',
    started: 0,
    ended: 0,
    config: {
      family: '4',
      maxHops: 30,
      timeout: 2,
      protocol: 'default',
      rounds: 1,
      probes: 3,
      engine: 'system',
      duration: 0,
      iface: '',
    },
    state: 'demo',
    hops,
    destination: hops.at(-1)!.nodes[0],
    lines: hops.map((h) =>
      [h.hop, ...h.ips, ...h.times.map((t) => (t === '*' ? t : t + ' ms'))].join('   '),
    ),
  }
}
