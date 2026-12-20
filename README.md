# Electrace

Electrace 是一个基于 Electron 的桌面路由追踪工具，支持 macOS、Windows 和 Linux。可追踪域名、IPv4 和 IPv6，查看逐跳延迟、路由地图、网络归属和历史变化。首次启动使用系统探测工具和离线地图。应用内的位置、ASN 查询可完全离线使用。

![使用文档示例地址绘制的模拟路线](docs/demo.png)

## 开始使用

- **macOS Apple 芯片**　打开 `release/1.3.2/Electrace-darwin-arm64/Electrace.app`。本地构建使用临时签名，未做 Apple 公证。
- **Windows x64**　完整解压压缩包，运行文件夹中的 `Electrace.exe`。保留旁边的运行库和资源目录。此构建没有发行者签名。
- **Linux x64**　解压 tar.gz，运行 `./Electrace-linux-x64/Electrace`。需要图形桌面、Electron 运行依赖和可用的 Chromium 沙箱。系统引擎需要安装 traceroute。
- 进入“偏好设置 → 通用 → 界面语言”选择简体中文、繁體中文或 English，点击保存立即生效。系统命令原文和数据源原值保留原始语言。
- 当前提供桌面客户端，暂未发布 Android 或 iOS 应用。

点击“查看示例路线”可体验地图与节点联动。示例使用虚构的地址、地点和延迟，不发送探测或写入历史。真实测试可先输入 `127.0.0.1` 或 `::1`，确认本机回环可用。回环和局域网节点不标在公网地图上。

## 追踪和监测

1. 在“路由追踪”填入 IP、域名或链接。粘贴 HTTP、HTTPS、WS、WSS 等链接时自动提取主机名或 IP。自动模式优先 IPv4，也可指定地址族。域名通过系统解析，选中的 IP 在本次多轮追踪期间保持不变。
2. 点击“追踪参数”设置 1 至 64 跳、1 至 5 秒等待时间、每跳 1 或 3 次探测及 1、3、5 轮采样。默认最多 30 跳、每跳 3 次、单次等待 2 秒。“快速参数”可减少等待。Windows 系统工具每跳固定 3 次。
3. 选择 **MTR** 可以限定 30 秒、1 分钟、3 分钟或 5 分钟。Electrace 逐轮运行当前 traceroute 引擎，前一轮结束后间隔 3 秒，时间到自动停止。慢链路上最后一轮可能不完整。点“稳定性”查看每跳的应答数、超时率、平均和极值延迟、标准差、逐轮走势、相邻轮次的应答地址变化。标准差只统计成功应答的精确延迟，不足两次或含有小于号时不计算。它采用串行多轮采样，与原生 mtr 的发包时序不同。
4. 点击节点、延迟柱或地图标记查看详细信息。相邻的地图标记可能合并，点击可切换对应的跳。多路径时显示同跳的不同应答地址，连线使用每跳首个有坐标的节点，虚线跨过没有坐标的跳。曲线仅供示意。
5. 历史页支持搜索、收藏、回放、重测、清理。可对比同一目标 IP 的早期记录，也可以对比相邻轮次。节点列表标出恢复应答、转为超时和地址变化。只有应答地址集合相同且延迟值可精确计算时才显示平均延迟差。多轮结果可在“节点列表”与“原始输出”选择轮次。导出支持 TXT、CSV、JSON 和复制，包含各轮和使用中的定位结果。
6. 快捷键使用 macOS 的 ⌘ 或其他平台的 Ctrl，配合数字 1、2、3 切换页面，L 选中输入框，逗号打开设置。Esc 按当前层级关闭弹窗、退出大地图、取消选择或停止追踪。

## 星号、出口和常见故障

点击右上角“网络诊断”查看网卡、默认路由、到目标的路由、系统代理、DNS 和工具状态。输入数字地址时会在本机检查路由。输入域名时，仅在发起追踪或主动诊断时解析。IP 地址无需 DNS。诊断不自动探测第三方站点，也不会修改路由表。

- **连续星号**　`*` 表示探测在等待时间内没有收到回复。即使中间节点不回应，后续节点也可能可达。检查目标与默认出口是否一致。经过 utun、tun 等虚拟接口时，VPN 或代理 TUN 可能隐藏逐跳响应。单纯存在虚拟网卡不足以证明流量走了隧道。仅配置 HTTP 代理通常不会接管系统探测。
- **切换协议重试**　如果全程无响应，追踪结束后可以手动换协议重试一次。macOS 和 Linux 可在 UDP 与 ICMP 间切换，Windows 可以切换到已安装的 NextTrace 或系统 tracert。沿用目标 IP 和出口选择，不改动默认参数。网络断开或工具不可用时优先提示修复。多轮监测会结合此前轮次判断间歇超时。
- **目标第一跳就到达**　隧道或代理可能代为应答。请核对出口，在网络策略允许的环境里交叉验证。单跳结果不能证明真实路径只有一跳。
- **域名解析失败**　检查拼写、指定的 IP 版本及系统 DNS。若解析到 `198.18.0.0/15`，检查代理的 Fake IP 模式。这个测试地址段也可能有其他用途。
- **无网络或默认网关**　检查 Wi-Fi、网线、DHCP 及静态路由。直连网段可能无需默认网关。读不到路由表时应用会标注无法确认。Linux 需安装 iproute2 才能通过 ip 命令读取路由。
- **权限不足**　切回系统默认协议或联系管理员为受信任的工具配置必要权限。不要以 root 或管理员身份运行整个图形应用。Windows 如缺少系统 tracert，请检查 System32 中的系统组件。macOS 通常提供 /usr/sbin/traceroute 和 traceroute6。
- **Linux 缺少工具**　按发行版选择安装命令。Debian / Ubuntu 使用 `sudo apt install traceroute iproute2`，Fedora 使用 `sudo dnf install traceroute iproute`，Arch 使用 `sudo pacman -S traceroute iproute2`。

### 引擎和出口

在“偏好设置 → 追踪引擎”选择引擎及出口。“智能选择”让操作系统按目标的路由策略选取出口。手动选择会检查接口是否存在、是否有相应地址。指定接口或源地址仍受实际路由、权限及隧道策略影响。

| 平台 | 默认探测 | 手动选择出口 |
| --- | --- | --- |
| macOS | traceroute / traceroute6，UDP 或 ICMP | IPv4 使用 -i，IPv6 使用 -s 指定源地址 |
| Linux | traceroute -4 或 -6，UDP 或 ICMP | 使用 -i |
| Windows | 系统 tracert，ICMP | [系统仅支持 IPv6 指定源地址](https://learn.microsoft.com/windows-server/administration/windows-commands/tracert)，使用 -S |
| 可选 NextTrace | 并行 ICMP | 使用 --dev 指定接口 |

设置中可一键下载 [NextTrace v1.7.7](https://github.com/nxtrace/NTrace-core/releases/tag/v1.7.7)，也可导入同版本、相应平台和架构的官方可执行文件。只在用户数据目录中放置通过固定大小及 SHA-256 校验的副本。启动探测前会再次校验。此组件独立于随应用分发的文件。

探测进程关闭 NextTrace 的在线定位、反向解析和在线路线图。定位和主机名查询由“数据源”设置独立控制。在 Windows 上固定使用 [ICMP Socket 模式](https://github.com/nxtrace/NTrace-core#readme)，不传非零 TOS，不启用 TCP、UDP 或 WinDivert 驱动安装。第三方可执行文件可能仍触发安全软件提示。若不便使用，可保留系统引擎。

## IP 数据源和主机名

在“偏好设置 → 数据源”中选择。默认使用本地库。选择在线服务后，追踪、IP 查询和主动重查会将相应公网 IP 提交给所选服务，可能消耗查询额度。每个地址仅显示选中数据源的结果。在线查询等待期间可取消，失败或取消时显示离线结果。每次追踪对同一个地址只查一次，MTR 多轮复用结果。应用不会将回环、局域网、测试地址或域名直接传给定位服务。

| 选项 | 数据和使用方式 |
| --- | --- |
| 仅离线数据库 | IPinfo Lite、DB-IP、ip2region、可选自定义 MMDB，首次使用无需注册或下载 |
| NextTrace API v3 | 通过校验过的官方 CLI 的 `--nali` 查询，免 Token。可以保留系统探测引擎。返回文本标注和 ASN，地图在本地匹配城市 |
| NextTrace API v4 | 通过[官方 HTTP 接口](https://github.com/nxtrace/NTrace-core/blob/v1.7.7/ipgeo/nexttrace_api_v4.go)查询，可返回地名、ASN、网段和坐标。需要[个人 Token](https://api.nxtrace.org/v4/api-tokens) |
| IPIP.NET | 使用[官方城市查询 API](https://www.ipip.net/document/api_city.html)的 `/query/{ip}` 和 `Token` 请求头。BestTrace 客户端凭据与该 API 的兼容性未得到确认。可在本机粘贴有权使用的 Token，点击“验证 Token”查询 `1.2.4.8`，成功后再保存 |
| IP.SB | [公开地理位置 API](https://ip.sb/api/)，无需 Token。应用限制查询频率，超过配额会提示 |

[NextTrace 数据说明](https://github.com/nxtrace/NTrace-core/blob/main/README_zh_CN.md#ip-数据以及精准度说明)介绍了社区校准和第三方数据来源，官方 API 的完整骨干网数据并未作为离线城市库发布。[OpenTrace 的封装](https://github.com/Archeb/opentrace/blob/dev/Services/NextTraceWrapper.cs)调用 NextTrace，另支持下方的 MMDB 字段覆盖。Electrace 通过公开接口、官方 CLI 和可再分发的离线库实现相应功能。

主机名通过反向 DNS 查询 PTR 记录。默认仅追踪时自动查询，可改为“追踪、查询和重查”或“仅手动”。在节点详情或 IP 详情也可点击“查询主机名”，并复制主机名。离线重查保留追踪时已有的 PTR。反向查询会向 DNS 服务器发送公网地址。回环使用本机标签 `localhost`，私有地址跳过，普通公网地址可能没有 PTR 记录。结果会区分 DNS 缺失、超时和故障。PTR 名称不代表地址所有权。

### 查看 BGP 路由起源

IP 详情页的“查询 BGP 起源”会打开独立窗口。点击“联网查询”后，应用才会将当前公网 IP 发送给 [RIPEstat](https://stat.ripe.net/docs/data-api/api-endpoints/network-info.html)，显示路由前缀、起源 ASN 和查询时间。关闭窗口返回原来的 IP 查询结果。

## 离线位置和 ASN

- 内置 [IPinfo Lite](https://ipinfo.io/developers/ipinfo-lite-database) 2026-12-19 完整 MMDB，提供国家、组织和 ASN，兼容 [NextTrace IPInfoLocal](https://github.com/nxtrace/NTrace-core/blob/main/ipgeo/ipinfoLocal.go) 使用的离线格式。文件来自[固定版本的公开镜像](https://github.com/Alice39s/ipinfo-csv-lite/releases/tag/2.0.0-2026-12-19)，已校验原始数据摘要。可选导入新版 IPinfo Lite 或旧版 Country + ASN 文件。自动选择 ASN 时优先使用自定义 ASN 库、IPinfo、DB-IP，可手动调整。

- 内置 [DB-IP Lite](https://db-ip.com/db/download/ip-to-city-lite) 2026 年 12 月城市库与 [ASN 库](https://db-ip.com/db/download/ip-to-asn-lite)，提供估算坐标、自治系统、组织及匹配网段。AS 编号反查使用同月 ASN CSV 派生索引。地址范围数量和匹配网段均不等于实时 BGP 宣告。
- 内置 [ip2region](https://github.com/lionsoul2014/ip2region) IPv4 / IPv6 XDB，提供中文归属地和运营商信息。自动模式会优先显示国内中文地名。可在“偏好设置 → 离线数据库”选择 City MMDB 或 ip2region 优先。详情只显示选用的归属地。选择 ip2region 时显示其提供的中文地名和运营商。
- “IP / ASN 查询”支持独立查找 IPv4、IPv6、AS13335 或纯数字 AS 编号，不会向所填地址发起网络探测。内网、回环和保留地址按本地规则分类。
- 追踪结束或历史回放时，可在表格底部按当前数据源重查并导出结果，点击“还原快照”切回原始记录。重查不会重新探测或改写历史。启用在线数据源或自动重查主机名后，按钮会显示“联网重查”。
- 授权和数据来源见 [数据说明](data/NOTICE.md)。IPinfo Lite 采用 [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/)，DB-IP 采用 CC BY 4.0。ip2region 的许可文本见 [上游许可](data/ip2region-LICENSE.md)。

### 更新本地数据库

在“偏好设置 → 离线数据库”点击“检查更新”，可查看 DB-IP City、DB-IP ASN、IPinfo Lite 和 ip2region IPv4 / IPv6 的版本。检查会访问 DB-IP 和 GitHub，只读取发布信息。点击某个库的下载按钮才获取文件，不发送查询目标或追踪历史。

下载完成后会校验数据源公布的文件摘要、文件结构与版本。ip2region 按 Git 文件标识检查，文件有变化时还要核对生成日期。已下载的数据库在独立目录保存，重启后继续使用。手动导入的数据库会跳过更新。可随时取消下载，或使用“恢复内置”切回随应用分发的版本。更新 IP → ASN 库不会更换按 AS 编号查询的内置索引。

“偏好设置 → 离线数据库”支持导入已解压的 City、ASN 或 IPinfo MMDB（最大 512 MB），以及分地址族的 ip2region v3 XDB（最大 128 MB）。只使用可信来源。应用先校验再替换用户目录内的副本。点击“恢复内置”或“移除模板库”只移除应用保存的副本。替换 IP → ASN 库不会重建 AS 编号反查索引。

[OpenTrace 的本地加载实现](https://github.com/Archeb/opentrace/blob/dev/Services/IPDBLoader.cs)读取用户指定的 MMDB，通过字段模板覆盖地理位置、组织、ASN、主机名和经纬度。Electrace 兼容这套字段路径写法。可将已有的自定义 MMDB 导入“OpenTrace 风格字段模板”，填写测试 IP 查看可用字段和预览，再保存映射。例如地名可以使用 `{.country.names.zh-CN} {.city.names.en}`，数组下标可以使用 `{.subdivisions.0.names.en}`。未匹配的字段会保留其他可用数据。经纬度必须成对有效。模板仅进行字段替换。

## 路由地图

默认在公网追踪前定位一次出口。按目标 IP 版本和所选网卡确定本地源地址。公网源地址直接查本地库，内网源地址自动通过 [ipify](https://www.ipify.org/) 获取公网 IP，查询延迟或失败时尝试 [IP.SB](https://ip.sb/api/)。请求绑定源地址，不经过应用 HTTP 代理，不传目标地址。VPN 或分流会影响出口位置。

起点使用本地库的城市位置，与探测跳数分开。MTR 各轮共享起点。查询失败时，若目标地址、源地址和网卡状态未变，可复用本次运行中 90 秒内的起点。历史仅保存起点地名和坐标等地理字段，导出不包含起点。旧记录无起点，重新追踪可获取。

每次启动使用 Natural Earth 离线地图。地图左上角可选择 OpenStreetMap。macOS 版还可选原生 [Apple 地图](https://developer.apple.com/documentation/mapkit/mkmapview)，支持标准图、卫星图、节点选择、适配路线和大图。交互底图迟迟没有响应时，应用会尝试使用 MapKit 在内存中生成当前路线的预览，失败后退回离线地图。两种在线地图会请求视野所需的地图数据，不申请设备定位。Apple 地图使用 macOS 系统网络。

地图按当前数据源的坐标绘制。NextTrace v3、ip2region 或在线服务只给出地名时，地图用它返回的国家或地区和城市名匹配本地 [Natural Earth 城市点位](https://www.naturalearthdata.com/downloads/10m-cultural-vectors/10m-populated-places/)，用城市中心示意。城市点位只用于绘图。无法唯一匹配、没有可用位置或服务明确标记为任播时跳过该点。跨海、跨日期变更线的连线使用大圆弧示意，不能据此推断实际线路。

## 隐私与联网

- 两个在线 Token 可分别使用。默认只存在本次应用进程，退出应用后失效。开启“加密保存新 Token”时使用 [Electron safeStorage](https://www.electronjs.org/docs/latest/api/safe-storage)，系统加密不可用时拒绝持久化。Linux 不使用 basic_text 明文回退。令牌只发给对应的 HTTPS 端点，不写入设置、历史、命令行或导出。切换数据源不会删除此前保存的密钥，可点击“立即移除”。
- SQLite 历史和设置、用户导入的库与可选引擎均存放在 Electron 的用户数据目录中。导入和更新的库保存在其中的 `electrace-data/geo/` 下。升级时会复制旧 `databases/` 目录中仍存在的库文件，保留新目录中已有的文件。普通记录保留最近 100 条，收藏不受该限制。关闭保存历史不会自动删除旧记录。每条记录包含原始输出和当时的定位快照，文件未额外加密。
- 分享时可隐藏前几跳。这也会移除目标栏信息、接口名和原始输出。后续跳仍可能含目标 IP、组织或其他敏感信息，分享前请复核。
- 每次启动默认使用 Natural Earth 离线底图。主动打开 [OpenStreetMap](https://www.openstreetmap.org/copyright) 后，地图服务器会收到访问来源与当前视野的瓦片请求，视野可能反映大致区域。加载失败会切换回离线底图。
- 偏好设置中可让 OpenStreetMap、在线 IP 查询、RIPEstat、离线库更新和 NextTrace 下载使用 HTTP 代理 `http://127.0.0.1:7890`。关闭时，Electron 请求跟随系统，NextTrace 按其默认网络策略执行。此设置不会修改系统 DNS 和 traceroute 的网络出口。

## 开发与验证

使用 Node.js 24.5 或更新版本和 npm。macOS 构建还需 Xcode Command Line Tools 和 Node-API 头文件，必要时用 `NODE_INCLUDE_DIR` 指定 `node_api.h` 所在目录。在项目目录执行以下命令。

```sh
npm ci
npm run geo
npm start
```

首次安装依赖、获取缺失的数据库快照以及下载缺失的平台运行时需要联网。需要代理时可在当前终端配置 `HTTPS_PROXY=http://127.0.0.1:7890` 和 `HTTP_PROXY=http://127.0.0.1:7890`。离线数据准备脚本会校验固定快照并建立 ASN 索引。原始库文件和构建目录不纳入源代码版本控制，已打包应用可直接离线使用。

```sh
npm run check
npm run test:desktop
npm run test:features
npm run test:services
npm run test:routes
npm run test:apple
npm run package
npm run package -- win32 x64
npm run package -- linux x64
npm run package:all
npm run verify:release -- --folders
npm run archive
npm run verify:release
```

`npm run package:all` 在 `release/1.3.2/` 生成 macOS arm64、Windows x64 和 Linux x64 的目录。`npm run archive` 在 macOS 打包主机上为这三份构建生成压缩包和校验清单。`npm run verify:release` 校验摘要，解压并核对程序文件、随附数据、使用说明和 macOS 临时签名。单平台可直接使用 `npm run package`。跨平台打包需要另行在目标系统验证。

常规桌面测试使用独立临时配置，只用回环地址发起追踪。OpenStreetMap 和付费接口使用测试替身。`test:apple` 在 macOS 请求 Apple 底图。`test:live` 为主动联网验证，会检查数据库版本，需设置 `NEXTTRACE_TEST_FILE`，使用两个公开 DNS 地址查询 NextTrace、IP.SB、RIPEstat 和反向 DNS。设置 `TEST_LOCAL_PROXY=1` 让联网验证走本机代理，`IPINFO_SAMPLE_FILE` 可指定官方 MMDB 样本。设置 `FULL_MONITOR=1` 可跑完 30 秒的监测。设置 `NEXTTRACE_TEST_FILE` 可实测官方文件导入。设置 `TEST_DOWNLOAD=1` 会通过本机代理测试真实下载。设置 `ELECTRACE_BINARY` 可指定已打包的可执行文件。
