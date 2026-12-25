# 网易云音乐 · Hi-Fi 混合源（YesPlayMusic 3.2+ 插件）

[English](README.md) | 简体中文

面向 **YesPlayMusic 3.2+** 的开源混合音乐源插件：保留完整的**网易云音乐账号、歌单、红心、每日推荐、云盘、逐字歌词与评论**体验，并在播放时支持**优先从你自己的私有 Hi-Fi 无损服务器（Navidrome / OpenSubsonic 或 Jellyfin / Emby）精准匹配原始无损音频流**；当私有库未命中或离线时，自动无缝回退到你登录的网易云官方音频流。

> **合规声明**：本插件仅连接你自己的网易云官方账号及你自行部署并拥有访问权限的私有音乐服务器。严格遵循账号会员、地区与版权权限，**不提供任何破解会员、解锁变灰盗链或下载功能**。

---

## 核心特性

- **完整继承网易云生态**：基于 [lymzzyh/ypm-plugin-netease](https://github.com/lymzzyh/ypm-plugin-netease)（MIT），支持扫码登录、歌单管理、红心、每日推荐、私人 FM、心动模式、云盘、逐字歌词（YRC）、评论与听歌记录上报。
- **官方音质全档位支持**：除标准、高音质、无损、Hi-Res 外，补充支持网易云官方的 **沉浸环绕声 (`sky`)** 与 **超清母带 (`jymaster`)**（视你的账号会员权限自动降级）。
- **私有 Hi-Fi 无损后端自动替换 (`hifi-backend.js`)**：
  - 支持 **Navidrome / OpenSubsonic**（`search3` + `stream?format=raw` 原始无损直通，支持 MD5 令牌鉴权、明文密码兼容及 OpenSubsonic `replayGain` 字段透传）。
  - 支持 **Jellyfin / Emby**（账号密码或 API Key 鉴权，通过 `X-Emby-Token` 请求头安全传递凭据，`/Audio/{id}/stream?static=true` 零转码直通）。
  - **严格防误配评分引擎**：综合标题归一化、多歌手交集、专辑匹配、时长容差（±15 秒内）以及版本标签校验（防止原版误匹配到 Live / 伴奏 / Remix / TV Size），并优先挑选 24-bit / 高采样率 Hi-Res 无损文件。
  - **可选「仅无损替换」**：默认开启，确保只匹配 `FLAC / WAV / ALAC / AIFF / APE / WV / DSD` 等真无损格式，避免被有损文件替代。
  - **可选「变灰曲目尝试私有库」**：配置私有库后，允许点击网易云变灰曲目以播放你私有库中合法收藏的无损文件；未命中时仍按官方规则提示不可播放。
  - **零中断容错回退**：私有服务器超时（4.5 秒）或离线时静默回退网易云官方流，不影响正常听歌。
  - **内置「测试连接」与命中提示**：支持在插件设置页一键测试私有服务器连通性，命中私有无损时可弹出规格 Toast（如 `Navidrome/Subsonic Hi-Res (FLAC 24bit 96kHz)`）。

---

## 安装与配置

### 1. 安装插件
要求 **YesPlayMusic 3.2.0 或更新版本**：
1. 打开 YesPlayMusic → **设置 → 插件 → 安装插件**；
2. 粘贴本仓库地址 `https://github.com/Yukikaze2233/ypm-plugin-netease-hifi`（或下载 Release 压缩包 / 选择本地文件夹导入）；
3. 安装后点击客户端左下角头像，将音乐源切换为 **「网易云音乐 · Hi-Fi 混合源」** 并扫码登录你的网易云账号。

### 2. 配置私有 Hi-Fi 无损后端（可选）
如果你在电脑或 NAS 上运行了 **Navidrome**（推荐）或 **Jellyfin / Emby**：
1. 进入 **设置 → 插件 → 网易云音乐 · Hi-Fi 混合源 → 设置**；
2. **私有 Hi-Fi 无损后端**：选择 `Navidrome / OpenSubsonic` 或 `Jellyfin / Emby`；
3. **私有服务器地址**：填写地址（如本机 Navidrome：`http://127.0.0.1:4533`，Jellyfin：`http://127.0.0.1:8096`）；
4. 填写对应用户名与密码（Jellyfin / Emby 若留空用户名，可直接将 API Key 填在密码栏）；
5. 点击 **「测试连接」** 确认成功并保存。

---

## 权限说明

在 `plugin.json` 中仅申请最小必要网络权限：
- `music.163.com`、`interfacepc.music.163.com`、`clientlog.music.163.com`：网易云音乐官方接口。
- `{setting:hifiServer}`：仅访问你在设置中亲自填写的私有音乐服务器地址，不申请通配符 `*`。

---

## 开发与测试

本插件在 Node.js 22+ 环境下可通过内置测试运行器执行单元测试（需启用 ESM VM 模块标志）：

```bash
node --experimental-vm-modules --test test/*.test.mjs
```

---

## 致谢与许可

- 本项目基于 [lymzzyh/ypm-plugin-netease](https://github.com/lymzzyh/ypm-plugin-netease) 衍生开发，Subsonic 鉴权模式参考官方 [qier222/ypm-plugin-subsonic](https://github.com/qier222/ypm-plugin-subsonic)。
- 本项目采用 [MIT](LICENSE) 许可发布，上游署名与说明详见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。
