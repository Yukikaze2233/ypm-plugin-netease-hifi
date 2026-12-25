# 正版无损 / Hi-Res 个人音乐库构建与本地 Hi-Fi 实战指南

本指南面向 **网易云音乐 · Hi-Fi 混合源（`yukikaze.netease-hifi`）** 用户，帮助你完全合法、合规地建立属于自己的本地无损 / Hi-Res 音乐库，并通过本地自建私有媒体服务器（推荐开源的 **Navidrome**）实现与 YesPlayMusic 3.2+ 的无缝联动。

> **合规原则声明**：本插件及本文档仅推荐**100% 正版合法、受版权方授权或公版开源**的音频来源，以及你自行部署管理的私有媒体服务器。坚决不支持、不推荐、不涉及任何破解会员、盗链聚合或未授权下载渠道。

---

## 目录

1. [正版无 DRM 无损 / Hi-Res 音乐购买渠道与 CD 抓轨](#1-正版无-drm-无损--hi-res-音乐购买渠道与-cd-抓轨)
2. [合法免费的开源 / 官方测试无损音源（即刻验收链路）](#2-合法免费的开源--官方测试无损音源即刻验收链路)
3. [从零部署指南：本地曲库 → Navidrome → YesPlayMusic 插件](#3-从零部署指南本地曲库--navidrome--yesplaymusic-插件)
4. [Windows USB DAC / 解码耳放（小尾巴）Hi-Fi 实战调校](#4-windows-usb-dac--解码耳放小尾巴hi-fi-实战调校)

---

## 1. 正版无 DRM 无损 / Hi-Res 音乐购买渠道与 CD 抓轨

要让私有无损服务器长期稳定工作，核心在于拥有**无 DRM（Digital Rights Management）加密的原始无损文件**（推荐 `FLAC`、`WAV`、`ALAC`、`AIFF` 或 `DSD`）。以下均为行业公认的正版合法获取渠道：

### 1.1 日音 / ACG / 同人 / 游戏原声（OST）

| 平台 | 官网 | 音频规格 | 特点与适用场景 |
| :--- | :--- | :--- | :--- |
| **OTOTOY** | https://ototoy.jp | 16-bit/44.1kHz FLAC/ALAC/WAV，最高 24-bit/192kHz 及 DSD | 日系发烧与独立音乐首选，支持无 DRM 直接下载；覆盖大量 J-Pop、动漫 OST、游戏原声与独立厂牌，支持国际信用卡与 PayPal 结账（部分日本区限定曲目受地区版权限制）。 |
| **mora** | https://mora.jp | FLAC 最高 24-bit/96kHz、192kHz（无 DRM） | Sony Music 旗下日本正版高解析度商店，主流日音、动画 OP/ED/OST 更新最及时、曲库最全，购买后可直接下载标准无加密 FLAC 文件。 |
| **BOOTH** | https://booth.pm | 创作者直供 FLAC / WAV（无 DRM） | pixiv 旗下同人与独立创作者直售平台，适合购买同人社团、VOCALOID、东方 Project、独立游戏 OST 等数字无损专辑，直接支持原作者。 |

### 1.2 欧美 / 独立音乐 / 影视游戏原声 / 古典与爵士

| 平台 | 官网 | 音频规格 | 特点与适用场景 |
| :--- | :--- | :--- | :--- |
| **Qobuz Download Store** | https://www.qobuz.com | 16-bit/44.1kHz CD 级至 24-bit/192kHz Hi-Res FLAC / ALAC / WAV / AIFF | 全球顶级正版 Hi-Res 购买商店；无需长期订阅流媒体也可按单曲或整专购买无 DRM 的母带级无损文件，覆盖欧美流行、摇滚、古典、爵士与电影原声。 |
| **Bandcamp** | https://bandcamp.com | 无 DRM FLAC / ALAC / WAV / AIFF（随专辑规格最高支持 24-bit） | 独立音乐人、后摇、电子、金属、爵士与独立游戏 OST 宝库；一次购买可不限次数重新下载任意无损格式，且绝大部分收益直接归创作者所有。 |
| **Presto Music** | https://www.prestomusic.com | 16-bit 至 24-bit/192kHz FLAC / ALAC（无 DRM） | 古典与爵士乐迷常用正版数字商店，提供完整的高解析度古典唱片下载与官方 Booklet 电子册。 |

### 1.3 自购实体正版 CD 无损抓轨（个人备份）

如果你收藏了实体正版 CD，可以将其精确抓轨备份到本地无损库（请仅限个人合法备份使用）：

1. **推荐工具**：**Exact Audio Copy (EAC)**（官网：https://www.exactaudiocopy.de ，Windows 免费个人使用）。
2. **关键设置**：
   - 使用 **Secure Mode（安全模式）** 并配置光驱偏移校正（Drive Offset）。
   - 开启 **AccurateRip** 校验，确保抓轨结果与全球正版光盘校验库逐比特一致（Bit-Exact）。
   - 外挂官方 **FLAC** 编码器（推荐压缩等级 `-5` 至 `-8`，完全无损），输出 `16-bit / 44.1kHz` FLAC 文件。
3. **规范整理元数据标签（重要）**：
   - 推荐使用开源工具 **MusicBrainz Picard**（https://picard.musicbrainz.org ）或 **Mp3tag**（https://www.mp3tag.de ）补齐标准的 `Title`、`Artist`、`Album`、`TrackNumber` 和内嵌封面。
   - **提升本插件匹配命中率的小技巧**：本插件的防误配评分引擎会综合比对「歌曲标题、歌手交集、专辑名、时长容差（±15 秒内）以及版本标签（如 Live / Instrumental / Remix / TV Size）」。确保音频文件的标签规范、不混写额外广告后缀，能显著提高精准命中率。

---

## 2. 合法免费的开源 / 官方测试无损音源（即刻验收链路）

如果你刚搭好环境、手头暂时还没有购入 FLAC 曲库，可以先使用以下**100% 合法免费**的无损音源验证 Navidrome 扫描、本插件连接测试以及 USB DAC 解码链路：

### 2.1 Internet Archive · Live Music Archive（合法授权现场 FLAC）
- **官网**：https://archive.org/details/etree
- **说明**：Internet Archive 维护的开源非商业现场音乐档案库，收录了大量经乐队与演出方明确授权允许自由非商业传播的演出录音，提供免费下载的 **16-bit / 24-bit FLAC** 无损母带。
- **注意**：该档案库主打**合法授权的现场演出与公版资源**，并非商业录音室专辑；你既可以下载整场演出的 FLAC 放入 `D:\Music` 测试本地 Navidrome，也可以直接在插件设置中将后端选为 **「Internet Archive 合法现场无损档案（仅公开现场录音）」** 零配置直接体验。

### 2.2 2L The Nordic Sound — HiRes Test Bench（发烧古典 Hi-Res 基准测试库）
- **官网**：https://www.2l.no/hires/
- **说明**：挪威格莱美提名发烧古典录音厂牌 **2L** 官方免费开放的高解析度音频测试平台。同一首录音提供从 **CD 级（16-bit/44.1kHz）** 到 **24-bit/96kHz、24-bit/192kHz、DXD 352.8kHz 及 DSD64/128/256** 的多种官方样本。
- **用途**：非常适合用来验收：
  1. Navidrome 是否真正输出原始未转码 FLAC 流（`format=raw`）；
  2. YesPlayMusic 播放时是否正常解码并展示 Hi-Res 规格；
  3. 你的 USB DAC / 小尾巴在 WASAPI 独占或 ASIO 下能否正确点亮对应采样率指示灯（44.1k / 96k / 192k）。

---

## 3. 从零部署指南：本地曲库 → Navidrome → YesPlayMusic 插件

### 第一步：整理本地无损音乐目录（`D:\Music`）

建议采用清晰的三级目录结构存放你的正版无损音乐，例如：

```text
D:\Music\
├── Artist Name\
│   └── Album Name\
│       ├── 01 - Track One.flac
│       ├── 02 - Track Two.flac
│       └── cover.jpg
└── 2L-Test-Bench\
    └── 2L-125_stereo-96k-24b_04.flac
```

### 第二步：一键部署本地 Navidrome 私有 Hi-Fi 服务器

本仓库内置了兼容 Windows PowerShell 5.1 的一键安装脚本 [scripts/setup-navidrome.ps1](../scripts/setup-navidrome.ps1)，它会自动从官方 GitHub Releases（https://github.com/navidrome/navidrome ）拉取最新 Windows x64 版本、**强制校验官方 SHA256 哈希**、生成无损直通友好的 `navidrome.toml`（关闭转码缓存 `TranscodingCacheSize = "0"`），并创建启停脚本。

在仓库根目录打开 **Windows PowerShell** 执行：

```powershell
# 1. （可选）先干跑预览配置，不下载也不改动磁盘
powershell -ExecutionPolicy Bypass -File .\scripts\setup-navidrome.ps1 -DryRun

# 2. 使用默认路径安装（安装到 D:\软件\Navidrome，曲库目录 D:\Music，端口 4533）
powershell -ExecutionPolicy Bypass -File .\scripts\setup-navidrome.ps1

# 3. 如需通过本地代理下载 GitHub Release，或自定义目录与端口：
powershell -ExecutionPolicy Bypass -File .\scripts\setup-navidrome.ps1 `
    -InstallDir 'D:\软件\Navidrome' `
    -MusicFolder 'D:\Music' `
    -Port 4533 `
    -Proxy 'socks5h://127.0.0.1:7890'
```

### 第三步：启动 Navidrome 并初始化管理员账号

1. 双击（或在终端运行）安装目录下的 `start-navidrome.cmd`（停止服务可运行 `stop-navidrome.cmd`）。
2. 浏览器访问 `http://127.0.0.1:4533`，首次打开会提示创建管理员用户名和密码（请妥善记住，稍后填进插件设置）。
3. 登录后等待右上角扫描完成，确认 `D:\Music` 里的无损专辑已经出现在曲库中。

### 第四步：在 YesPlayMusic 3.2+ 中配置插件

1. 如果你在本地开发/测试本仓库，可先一键同步干净的运行时文件到 YesPlayMusic 插件目录：
   ```powershell
   powershell -ExecutionPolicy Bypass -File .\scripts\install-local.ps1
   ```
2. 重启 YesPlayMusic 3.2+，进入 **设置 → 插件 → 网易云音乐 · Hi-Fi 混合源 → 设置**：
   - **私有 Hi-Fi 无损后端**：选择 `Navidrome / OpenSubsonic`（如你使用 NAS 上的 Jellyfin / Emby 或 WebDAV，也可选择对应后端）；
   - **私有服务器地址**：填写 `http://127.0.0.1:4533`；
   - **私有服务器用户名 / 密码**：填写第三步创建的 Navidrome 账号密码；
   - **仅用无损格式替换**：建议保持开启（确保仅用 `FLAC / WAV / ALAC / AIFF / APE / WV / DSD` 替换）；
   - **命中私有无损时提示**：建议开启，方便确认是否已切换到私有无损流。
3. 点击 **「测试连接」**，确认提示连接成功后保存即可。

此后你在 YesPlayMusic 中像往常一样浏览网易云歌单、日推或红心并点击播放时：
- 若私有库中存在精准匹配的合法无损文件，将**自动优先直通播放原始无损流**并弹出规格提示（如 `Navidrome/Subsonic Hi-Res (FLAC 24bit 96kHz)`）；
- 若私有库未收录该曲目或 Navidrome 未启动，插件会自动无缝回退到你的网易云官方音频流，完全不打断听歌体验；
- 右键任意歌曲还可使用 **「查看无损匹配状态」** 确认最近一次播放来源与音质规格，或在新增本地无损曲目后点击 **「清除 Hi-Fi 匹配缓存」** 立即刷新匹配。

---

## 4. Windows USB DAC / 解码耳放（小尾巴）Hi-Fi 实战调校

在 Windows 上搭配外置 USB DAC、桌面解码耳放或便携小尾巴听无损与 Hi-Res 时，既要保证音乐播放的原生比特流质量，也要避免影响日常游戏与语音软件的兼容性：

### 4.1 共享模式（Shared Mode）设为 24-bit / 48kHz 兼顾老游戏兼容性
- 打开 `Win + R` → 输入 `mmsys.cpl` → 在 **「播放」** 选项卡选中你的 USB DAC / 小尾巴 → **属性 → 高级**。
- **推荐设置默认格式为 `24 位，48000 Hz（录音室音质）`**（不要把系统共享模式盲目拉高到 32-bit / 384kHz）：
  - Windows 日常系统音效、浏览器视频、Discord / 语音与大多数游戏音频原生均为 48kHz；
  - 许多经典老游戏（例如 ***Company of Heroes 2（英雄连 2）*** 等基于旧版音频引擎的游戏）在系统共享模式采样率高于 48kHz 时，极易出现**进游戏无声、爆音、音频初始化失败甚至闪退**。固定共享模式为 `24-bit / 48kHz` 是最稳妥的日常黄金配置。
- 在同一属性面板中建议：
  - **勾选**「允许应用程序独占控制该设备」与「给独占模式应用程序优先权」；
  - 在「增强 / 信号增强」中**关闭**所有系统音频增强与空间音效（Windows Sonic / 响度均衡等），避免无谓的二次 DSP 处理。

### 4.2 听音乐时使用 WASAPI 独占模式或官方 ASIO 驱动
- 共享模式负责日常网页、语音和游戏；当你专注聆听 16-bit/44.1kHz CD 无损或 24-bit/96kHz、192kHz Hi-Res 音频时，在支持输出模式切换的播放器（或系统音频输出选项）中启用 **WASAPI Exclusive（独占模式）** 或使用 DAC 厂商提供的官方 **ASIO** 驱动：
  - 独占模式会绕过 Windows 系统混音器（WASAPI Shared / CAudioLimiter）与强制 SRC 重采样；
  - 硬件 DAC 会根据当前播放的无损文件真实采样率自动切换（44.1kHz → 96kHz → 192kHz），实现真正的 **Bit-Perfect（逐比特无损输出）**；
  - 退出音乐播放后，设备立即交还给 Windows 共享模式（24-bit/48kHz），老游戏与系统提示音完全不受影响。

### 4.3 音量管理与听感保护
- **数字满电平 + 硬件模拟音量**：如果 DAC / 耳放带独立物理音量旋钮或硬件步进衰减，建议将系统和应用侧音量保持在 100%（避免低位深数字衰减损失动态），用硬件音量调节聆听声压；对于仅依赖数字音量的小尾巴，确保播放链路由 24-bit/32-bit 浮点高精度路径输出即可。
- **利用 ReplayGain 防止切歌爆音**：如果曲库中既有老版动态范围极大的古典/原盘（响度较低），又有现代高响度流行曲，可以用工具写入无损的 ReplayGain 元数据标签（不改动音频采样本身），Navidrome / OpenSubsonic 支持将该信息透传给播放器进行无损响度平衡。
