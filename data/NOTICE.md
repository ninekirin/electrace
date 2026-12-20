## IP Geolocation by DB-IP

Electrace includes IP to City Lite and IP to ASN Lite (December 2026) by
[DB-IP](https://db-ip.com/), distributed under
[Creative Commons Attribution 4.0 International](https://creativecommons.org/licenses/by/4.0/).

The original [City MMDB](https://db-ip.com/db/download/ip-to-city-lite) and
[ASN MMDB](https://db-ip.com/db/download/ip-to-asn-lite) are decompressed without
alteration. The ASN name index and IPv4/IPv6 range counts are derived from
the corresponding ASN CSV by grouping address ranges by AS number.

The offline map uses public domain Natural Earth geography via world-atlas.
A compact local name index derived from [Natural Earth Populated Places 5.1.2](https://www.naturalearthdata.com/downloads/10m-cultural-vectors/10m-populated-places/)
positions unambiguous city names returned by ip2region on the map.
The [public domain source](https://github.com/nvkelso/natural-earth-vector/blob/v5.1.2/geojson/ne_10m_populated_places.geojson)
is processed by scripts/places.cjs. No personal locations are collected.
Online tiles are optional, © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright).
No OpenStreetMap tiles are shipped. No endorsement is implied.

## ip2region

The unmodified IPv4/IPv6 XDB files from [ip2region](https://github.com/lionsoul2014/ip2region/tree/cbedc5162f6f6731ce94ce9b11af3205f5ccbe0d/data)
are included under the MIT option of the upstream dual license.
Copyright (c) 2015 Lionsoul. See ip2region-LICENSE.md for the license text.
The files supply region and ISP estimates without map coordinates.

## IPinfo Lite

This app includes the unmodified IPinfo Lite country and ASN database by
[IPinfo](https://ipinfo.io/) under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/).
The database remains available under that license. The [official data description](https://ipinfo.io/developers/ipinfo-lite-database)
explains its coverage and terms. The original MMDB was built on 2026-12-19
and distributed via the [Alice39s mirror, 2.0.0-2026-12-19](https://github.com/Alice39s/ipinfo-csv-lite/releases/tag/2.0.0-2026-12-19).
It has been renamed to ipinfo.mmdb. SHA-256
`d9cbd8df1f0d44e4b53c4bd2bb8aab96513c7919dbd632c8429869eff49e20cb`.

No proprietary NextTrace API database, commercial IPIP.NET data, Apple map
imagery or API credentials are bundled. Apple Maps is an optional system service
provided by MapKit on macOS.

