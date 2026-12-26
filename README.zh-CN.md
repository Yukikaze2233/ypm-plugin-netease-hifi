# 网易云音乐 · Hi-Fi 混合源（YesPlayMusic 3.2+ 插件）

[English](README.md) | 简体中文

面向 **YesPlayMusic 3.2+** 的开源混合音乐源插件：保留完整的**网易云音乐账号、歌单、红心、每日推荐、云盘、逐字歌词与评论**体验，并在播放时支持**优先从你自己的私有 Hi-Fi 无损服务器（Navidrome / OpenSubsonic、Jellyfin / Emby 或 WebDAV）**——或合法公开的 **Internet Archive 现场无损档案**——精准匹配原始无损音频流；当未命中或服务器离线时，自动无缝回退到你登录的网易云官方音频流。

## 在网易云歌单中使用 GD 音乐台

1. 在 YesPlayMusic 的「设置 → 插件」中重新加载插件，打开「网易云音乐 · Hi-Fi 混合源」的设置。
2. 在「自定义音源」中选择「GD 音乐台（music.gdstudio.xyz）」。服务器地址、用户名和密码均可留空。点击「测试连接」后保存。测试只发送固定的搜索词，不检查单曲的可用性。
3. 从左下角头像切换到「网易云音乐 · Hi-Fi 混合源」。播放后右键歌曲，选择「查看无损匹配状态」即可看到最近解析出的音源和格式。

默认请求 24-bit 档位，可选 16-bit 或 320、192、128 kbps。使用有损档位时请关闭「仅用无损格式替换」。档位表示请求的目标，实际格式由接口返回。该选项关闭后，即使请求无损也可能收到有损格式。

### GD 与网易云音质选择

| 设置 | 选择方式 |
| --- | --- |
| 优先 GD（默认） | GD 返回符合格式要求的音频地址时使用 GD，否则使用官方流。 |
| 自动选较高音质 | 比较实际返回的格式、无损等级或同编码有损码率。同档或信息不足时优先 GD。 |
| 仅网易云官方 | 不请求 GD 播放地址，不匹配个人曲库。跨平台搜索仍可独立使用。 |

例如，同一首歌返回 GD 普通 FLAC 和网易云 Hi-Res FLAC，第一项选择 GD，第二项选择网易云。GD 返回 MP3 而「仅用无损格式替换」开启时，两种模式都会保留官方流。要尽量获得可比较的高规格结果，可把「网易云官方音质」和「GD 音乐台音质」都选为 Hi-Res。

播放提示和右键「查看无损匹配状态」会显示双方规格及最终选择。箭头指向所选来源，比较符号只代表接口报告的音频规格。两份无损文件的压缩码率不能用来判断母带好坏。插件不会把请求值当作实测位深，也不分析或下载音频来评分。

网易云确认整首可播后，插件按原始歌曲 ID 查询 GD 的 `netease` 源。插件不会把歌单、账号、Cookie 或私有服务器凭据发给 GD。接口无结果、格式不符、限流或超时时，使用本次已取得的网易云官方地址。GD 不改变变灰或仅试听歌曲的权限。匹配成功的链接在内存中保留 60 秒，未命中保留 15 秒。

来源为 [GD音乐台(music.gdstudio.xyz)](https://music.gdstudio.xyz/)，请遵守 [API 使用说明](https://music-api.gdstudio.xyz/api.php)。仅限个人学习和有权使用的内容，禁止下载、传播或商用。

## 把外站歌曲加入网易云歌单或红心

1. 在外站的**歌曲结果**上点红心，或右键选择加入自己的网易云歌单。插件按完整歌名、艺人和可用的专辑、时长信息查找同版歌曲，先查网易云曲库，再查「我的云盘」。时长已知时最多允许相差 3 秒。
2. 只有确认唯一匹配才会提交网易云编号。红心状态取自网易云，解除本机关联不会删除已经收藏的歌曲。多选时只要有一首未能匹配，整批都不会提交。
3. 未能确定版本时，插件在当前账号的本机「待匹配」中保留条目。该列表不代表已经收藏。可以在网易云官方客户端将你有权上传的音频加入「我的音乐云盘」，再回来重试。
4. 若歌曲名称不同、有多个版本或云盘较大，右键外站歌曲，选择「手动关联网易云歌曲」。在 10 分钟内右键网易云曲库或「我的云盘」里的目标歌曲，选择「关联到…」并确认。回到「待匹配」再次点红心或加入歌单。确认关联本身不会修改网易云账号里的内容。

自动匹配每次检查前 50 个搜索结果和最多 10 页云盘记录。若列表尚未读完，不会从部分云盘结果猜测版本。网络错误和网易云拒绝写入会直接报告。外站搜索入口没有具体歌曲信息，不能直接收藏。插件不会向网易云上传外站音频或第三方播放链接。

## 本地 FLAC 一键入云盘（Windows）

在 YesPlayMusic 的混合源里登录网易云后，从源码包双击 `scripts/Upload-FLAC.cmd`（Windows PowerShell 5.1，Node.js 24）。核对窗口里的账号，选择你有权保存的本地 FLAC，然后点击「上传到云盘」。默认只上传。下拉框还可以选择点红心，或加入一个自建歌单。助手独立运行，无需给播放器新增文件或进程权限。

- 助手只在本机读取此插件当前登录状态，向网易云核对账号和歌单。它会读取 FLAC 音频头与标签，将原文件通过 HTTPS 提交给网易云。音频上传使用独立的上传令牌。助手不写回插件登录信息，不读取外站链接，不转码或删除旧版本。
- 网易云确认文件编号、文件名和大小后，才执行选定的歌单操作。若上传后提示未确认，先查看云盘和歌单再重试。接口可能随平台更新而变化。
- 用 `cloud: 歌名` 查找文件。遇到缓存时右键歌曲清除 Hi-Fi 匹配缓存，再搜索。相关性相同的云盘结果中，扩展名为 FLAC 的排在前面。实际播放的格式、码率和采样率按接口返回值显示，文件格式无法证明母带质量。
- 在播放器内给个人云盘文件点红心时，若网易云红心接口返回 400，插件会核实文件归属和本人红心歌单，使用同一编号更新并回读结果。不会改用同名的其他歌曲。

## 跨平台找歌

原声和云盘中的 MV 可以分开显示。给已有的本机云盘标签增加 `searchTitle` 时，这个别名只用于查找。若歌名和艺人都匹配，原声排在 MV 前面。两个版本分别保留播放、红心和歌单编号。网易云返回 `-110` 时，插件会尝试后续音质，仍未取得完整音频时显示实际错误码。

登录后，普通跨平台搜索和 `gd:` 也会把「我的云盘」里的匹配歌曲排到前面。双击云盘版本即可在 YesPlayMusic 里播放。右键「查看无损匹配状态」可确认是否为个人云盘。红心和加入歌单使用云盘的歌曲编号，复用已上传文件。外站目录链接不能作为音频上传。

云盘搜索会读取当前账号最多 5,000 条文件信息，在内存中缓存 5 分钟。索引不完整或有多个候选时不会把外站条目自动替换成猜测的版本。可用歌词包括平台歌词和云盘文件内嵌歌词。专辑缺少公共编号时，专辑页列出云盘里同歌手、同专辑的歌曲。曲库和云盘均无可用版本时，外站歌曲仍为灰色。

在插件设置中开启「跨平台歌曲搜索」，直接输入歌手名、歌名或 `歌名 - 歌手`。插件同时查询网易云和 [GD 音乐台公开目录](https://music-api.gdstudio.xyz/api.php)中的 JOOX、哔哩哔哩和网易云。外站有匹配时，「全部」页的前五首也会显示带平台标记的结果。在「歌曲」页点「加载更多」可继续查看，每批最多补入 30 条。

开启「国际曲库搜索」后，插件还会将提交的歌曲搜索词发给 Apple Music 美区、日区及 Deezer。搜索词含汉字时还会查 Apple Music 港区和台湾地区。两个开关可以单独关闭。

| 在搜索框输入 | 查询范围 |
| --- | --- |
| `gd: 周杰伦` | GD 的三个来源和个人云盘匹配项，不查其他公共曲库 |
| `cloud: 歌名 歌手` | 只查用户自己的网易云云盘，不向外站发送关键词 |
| `gdn: 贝多芬` | 仅 GD 的网易云目录 |
| `joox: Beethoven`、`bili: 贝多芬 音乐会` | 仅 GD 的 JOOX 或哔哩哔哩目录 |
| `ext: 晴天 - 周杰伦` | 跳过网易云，查询 JOOX、哔哩哔哩和国际曲库 |
| `netease: 贝多芬` | 仅网易云官方搜索 |
| `apple:`、`jp:`、`hk:`、`tw:` 后接搜索词 | 分别搜索 Apple Music 美区、日区、港区或台湾地区 |
| `deezer: Beethoven` | 仅 Deezer |
| `qq:`、`kuwo:`、`spotify:`、`yt:`、`tidal:`、`qobuz:` 后接搜索词 | 生成原站搜索入口，右键打开。插件不从这些站点拉取曲目。 |

指定平台的前缀独立于设置开关。普通搜索建议、专辑、艺人和歌单仍由网易云提供。只在提交歌曲搜索时向外站发送关键词，目录响应在内存中缓存 5 分钟。GD 限流时，普通搜索保留其他平台的可用结果。跨平台总数未知时，「歌曲」显示已加载条数。各站收录、页面长度及访问频率会影响最终结果。

插件用歌名和歌手匹配搜索词，比较时会归并常见简繁字形，保留平台原文和不同版本标记。普通搜索优先保留网易云可播放条目。带平台标记的灰色结果是目录链接，右键选择「在原平台打开」或「复制歌曲链接」。播放权限由原平台决定。

如果已有 Navidrome、Jellyfin 或 WebDAV 曲库，可在「GD 模式下的个人曲库」中选择并填写对应的私有服务器配置。开启「允许尝试匹配网易云变灰曲目」后，网易云只提供试听或没有可用地址时，插件会查找你个人曲库里的对应文件。默认不启用个人曲库。GD 不接收这些受限曲目的播放请求。

---

## 核心特性

- **完整继承网易云生态**：基于 [lymzzyh/ypm-plugin-netease](https://github.com/lymzzyh/ypm-plugin-netease)（MIT），支持扫码登录、歌单管理、红心、每日推荐、私人 FM、心动模式、云盘、逐字歌词（YRC）、评论、听歌记录上报与 9 种语言本地化（`de`、`en`、`es`、`fr`、`ja`、`ko`、`ru`、`zh-CN`、`zh-TW`）。
- **官方音质全档位支持**：除标准、高音质、无损、Hi-Res 外，补充支持网易云官方的 **沉浸环绕声 (`sky`)** 与 **超清母带 (`jymaster`)**（视你的账号会员权限自动降级）。
- **多后端私有 Hi-Fi 无损解析引擎（`hifi-backend.js`、`hifi-webdav.js`）**：
  - **Navidrome / OpenSubsonic (`subsonic`)**：标准 Subsonic API v1.16.1（`ping`、`search3`、`stream?format=raw` 原始无损直通），支持 MD5 令牌鉴权、明文密码兼容及 OpenSubsonic `replayGain` 字段透传。
  - **Jellyfin / Emby (`jellyfin`)**：支持账号密码或 API Key 鉴权，通过 `X-Emby-Token` 请求头安全传递凭据，`/Audio/{id}/stream?static=true` 零转码直通。
  - **WebDAV (`webdav`)**：直连个人 NAS / Nextcloud / AList / OpenList 曲库，通过 `Authorization` 请求头发送 UTF-8 Basic 鉴权（绝不在 URL 或日志中泄露凭据）；内置受限递归 `PROPFIND` 扫描（最大深度 3、最多 1500 条目、5 秒超时、10 分钟内存索引缓存）、路径与文件名启发式元数据解析、真无损格式匹配（`.flac` / `.wav` / `.alac` / `.aiff` / `.ape` / `.wv` / `.dsf` / `.dff`，关闭「仅无损替换」时可放行 `.mp3` / `.m4a`），以及 `PROPFIND Depth: 0` + `OPTIONS` 连接测试。
  - **Internet Archive 合法现场无损档案 (`archive`)**：接入官方 `archive.org` `collection:etree` 接口，仅用于检索合法授权公开的 16/24-bit 现场 FLAC 录音（不含商业录音室曲库）；无需自建服务器即可一键体验无损流播放。
- **严格防误配评分引擎**：综合标题归一化、多歌手交集、专辑匹配、时长容差（±15 秒内）以及版本标签校验（防止原版误匹配到 Live / 伴奏 / Remix / TV Size），并优先挑选 24-bit / 高采样率 Hi-Res 无损文件。
- **无损保护与变灰曲目自有备份播放**：
  - **仅用无损格式替换 (`hifiLosslessOnly`)**：默认开启，避免被有损文件替代。
  - **允许尝试匹配网易云变灰曲目 (`hifiTryUnavailable`)**：配置私有库后，允许点击网易云变灰曲目以播放你私有库中合法收藏的无损文件；未命中时仍按官方规则提示不可播放。
- **右键曲目菜单与诊断工具**：
  - **查看无损匹配状态 (`hifi-status`)**：右键歌曲即可弹窗查看该曲目最近一次播放是否命中私有 Hi-Fi 无损（含音频格式徽章），还是使用了网易云官方音频流。
  - **清除 Hi-Fi 匹配缓存 (`hifi-clear-cache`)**：一键清空匹配缓存、WebDAV 目录索引和播放状态记录，并在宿主支持时调用 `host.cache.invalidate("stream")` 刷新音频流缓存。
  - 内置 **「测试连接」**（`testConnection`）、可选命中规格 Toast 提示（`hifiShowToast`）及 4.5 秒超时静默回退机制。

---

## 安装与本地部署

要求 **YesPlayMusic 3.2.0 或更新版本**：

### 方式一：通过 YesPlayMusic 客户端安装（推荐）
1. 打开 YesPlayMusic → **设置 → 插件 → 安装插件**；
2. 粘贴本仓库地址 `https://github.com/Yukikaze2233/ypm-plugin-netease-hifi`（或从 [GitHub Releases](https://github.com/Yukikaze2233/ypm-plugin-netease-hifi/releases) 下载 `ypm-plugin-netease-hifi-v*.zip` 导入）；
3. 安装后点击客户端左下角头像，将音乐源切换为 **「网易云音乐 · Hi-Fi 混合源」** 并扫码登录你的网易云账号。

### 方式二：Windows 一键同步干净运行时文件到本地（开发 / 测试）
本仓库提供兼容 Windows PowerShell 5.1 的 [scripts/install-local.ps1](scripts/install-local.ps1)，仅复制插件运行时必需文件（`plugin.json`、`*.js`、`icon.jpg`、`LICENSE`、`THIRD_PARTY_NOTICES.md`、`README.md`、`README.zh-CN.md`、`locales/`）至 `%APPDATA%\YesPlayMusic-go\plugins\yukikaze.netease-hifi`，自动排除 `.git`、`test`、`scripts`、`docs`、`.github`：

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\install-local.ps1
```

附加 `-DryRun` 参数可先预览将同步的文件列表而不改动目标目录。

---

## 一键部署本地 Navidrome 私有 Hi-Fi 服务器（Windows）

如果你希望在本机快速搭建私有无损流媒体后端，可直接运行 [scripts/setup-navidrome.ps1](scripts/setup-navidrome.ps1)（严格兼容 Windows PowerShell 5.1）。脚本会自动拉取官方开源 [Navidrome](https://github.com/navidrome/navidrome) 最新 Windows x64 Release、**校验官方 SHA256 哈希**、解压 `navidrome.exe`、生成无损直通友好的 `navidrome.toml`（`TranscodingCacheSize = "0"`），并创建 `start-navidrome.cmd` 与 `stop-navidrome.cmd`：

```powershell
# 干跑预览配置与 navidrome.toml（不下载、不写入文件）
powershell -ExecutionPolicy Bypass -File .\scripts\setup-navidrome.ps1 -DryRun

# 默认安装（安装目录 D:\软件\Navidrome，音乐目录 D:\Music，端口 4533）
powershell -ExecutionPolicy Bypass -File .\scripts\setup-navidrome.ps1

# 自定义目录、端口与可选 curl.exe 代理
powershell -ExecutionPolicy Bypass -File .\scripts\setup-navidrome.ps1 `
    -InstallDir 'D:\软件\Navidrome' `
    -MusicFolder 'D:\Music' `
    -Port 4533 `
    -Proxy 'socks5h://127.0.0.1:7890'
```

### 插件设置页后端配置速查

进入 **设置 → 插件 → 网易云音乐 · Hi-Fi 混合源 → 设置**，按需选择后端并点击 **「测试连接」**：

| 自定义音源（`hifiBackend`） | `hifiServer` 示例地址 | 凭据说明（`hifiUsername` / `hifiPassword`） |
| :--- | :--- | :--- |
| **Navidrome / OpenSubsonic** (`subsonic`) | `http://127.0.0.1:4533` | 填写 Navidrome / Subsonic 用户名与密码 |
| **Jellyfin / Emby** (`jellyfin`) | `http://127.0.0.1:8096` | 填账号密码；或留空用户名、在密码栏直接填 API Key |
| **WebDAV** (`webdav`) | `http://127.0.0.1:5244/dav/Music` | 按服务器要求选填 Basic 鉴权用户名与密码（仅经 `Authorization` 请求头发送） |
| **Internet Archive 合法现场无损档案** (`archive`) | *（无需填写）* | *（无需填写，仅公开合法授权现场 FLAC 录音）* |
| **GD 音乐台** (`gdstudio`) | 无需填写 | 无需填写，按网易云歌曲 ID 匹配 |

---

## 正版无损曲库构建与 Windows USB DAC 指南

详见中文实战文档 [docs/LEGAL_LOSSLESS_SOURCES.md](docs/LEGAL_LOSSLESS_SOURCES.md)，涵盖：
- **正版无 DRM 无损 / Hi-Res 购买商店**：OTOTOY、mora、BOOTH（日音 / ACG / 同人）、Qobuz Download Store、Bandcamp、Presto Music（欧美 / 独立 / 原声 / 古典）以及 Exact Audio Copy (EAC) 实体 CD 无损抓轨与标签整理建议。
- **合法免费无损测试音源**：Internet Archive Live Music Archive（16/24-bit 现场 FLAC）与 2L HiRes 古典基准测试库。
- **完整部署流程**：将 FLAC 放入 `D:\Music` → 运行 `scripts/setup-navidrome.ps1` → 在 YesPlayMusic 插件中填写 `http://127.0.0.1:4533` 并测试连接。
- **Windows USB DAC / 小尾巴调校**：日常共享模式推荐设为 `24-bit / 48kHz` 以兼顾经典老游戏（如 *Company of Heroes 2 / 英雄连 2*）兼容性，听歌时使用 WASAPI 独占或官方 ASIO 实现原生采样率直通。

---

## 权限说明

在 `plugin.json` 中严格遵循最小权限原则（无任何 `*` 通配符）：
- `music.163.com`、`interfacepc.music.163.com`、`clientlog.music.163.com`：网易云音乐官方接口。
- `archive.org`：可选合法公开现场无损档案后端（Internet Archive Live Music Archive）官方接口。
- `music-api.gdstudio.xyz` 用于 GD 音乐台的连接测试和播放地址查询。
- `itunes.apple.com` 和 `api.deezer.com` 仅用于目录搜索。插件只提取曲名、艺人、专辑、封面、时长和 ID，不使用试听文件。
- `{setting:hifiServer}`：仅访问你在设置中亲自填写的私有音乐服务器地址。

---

## 开发、CI 与自动发版

本插件在 Node.js 22+ 环境下通过内置测试运行器执行单元测试：

```bash
node --experimental-vm-modules --test test/*.test.mjs
```

- **持续集成（[.github/workflows/ci.yml](.github/workflows/ci.yml)）**：每次 push / PR 在 `ubuntu-latest` + Node 22 上自动校验 `plugin.json` Schema 与安全约束（确保无 `*` 通配符）并执行全量单元测试。
- **自动发版（[.github/workflows/release.yml](.github/workflows/release.yml)）**：推送 `v*` 标签后自动跑完测试套件，仅打包干净的运行时文件（`plugin.json`、`*.js`、`icon.jpg`、`LICENSE`、`THIRD_PARTY_NOTICES.md`、`README.md`、`README.zh-CN.md`、`locales/*.json`）生成 `ypm-plugin-netease-hifi-${GITHUB_REF_NAME}.zip` 与 `.sha256` 校验文件，并自动创建 GitHub Release（兼容 YesPlayMusic 3.2+ 一键安装与更新）。

---

## 致谢与许可

- 本项目基于 [lymzzyh/ypm-plugin-netease](https://github.com/lymzzyh/ypm-plugin-netease) 衍生开发，Subsonic 鉴权模式参考官方 [qier222/ypm-plugin-subsonic](https://github.com/qier222/ypm-plugin-subsonic)。
- 本项目采用 [MIT](LICENSE) 许可发布，上游署名与说明详见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。
