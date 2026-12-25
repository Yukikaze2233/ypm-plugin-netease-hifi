# NetEase Cloud Music · Hi-Fi Hybrid (YesPlayMusic 3.2+ Plugin)

English | [简体中文](README.zh-CN.md)

An open-source hybrid music source plugin for **YesPlayMusic 3.2+**. It keeps the full **NetEase Cloud Music** experience (playlists, liked songs, daily recommendations, cloud drive, word-level YRC lyrics, comments, and play history reporting) while allowing playback to **prefer bit-exact lossless audio streams from your own self-hosted Hi-Fi server (Navidrome / OpenSubsonic or Jellyfin / Emby)**, with seamless fallback to your official NetEase account stream whenever a track is not found locally or your server is offline.

> **Compliance Notice**: This plugin connects exclusively to your official NetEase Cloud Music account and your own self-hosted media server. It strictly respects subscription, region, and copyright rules and **does not provide any VIP unlock, piracy aggregation, or downloading**.

---

## Highlights

- **Full NetEase Cloud Music Support**: Built on top of [lymzzyh/ypm-plugin-netease](https://github.com/lymzzyh/ypm-plugin-netease) (MIT) with QR login, playlists, liked tracks, daily mix, personal FM, heartbeat mode, cloud drive, word-by-word lyrics, comments, and scrobbling.
- **Complete Official Quality Tiers**: Supports `standard`, `high` (`exhigh`), `lossless`, `hires`, plus official `sky` (Spatial) and `jymaster` (Hi-Res Master) tiers with graceful downgrade according to your account privileges.
- **Self-Hosted Hi-Fi Lossless Resolver (`hifi-backend.js`)**:
  - **Navidrome / OpenSubsonic**: Standard Subsonic API v1.16.1 (`ping`, `search3`, `stream?format=raw`) with salted MD5 tokens, optional plain-password mode, and OpenSubsonic ReplayGain pass-through.
  - **Jellyfin / Emby**: Supports username/password auth or direct API Key via `X-Emby-Token` headers and `/Audio/{id}/stream?static=true` zero-transcode streaming.
  - **Strict Anti-Mismatch Scoring**: Matches by normalized title, artist overlap, album bonus, duration tolerance (±15s), and version-flag consistency (prevents studio tracks from matching Live / Instrumental / Remix / TV-Size editions), while prioritizing 24-bit / high-sample-rate Hi-Res lossless files.
  - **Lossless-Only Guard**: Enabled by default so only true lossless formats (`FLAC / WAV / ALAC / AIFF / APE / WV / DSD`) replace official streams.
  - **Play Your Own Copy of Delisted Tracks**: When a private server is configured, allows clicking grayed-out NetEase tracks to play your own lossless copy from your private server; falls back cleanly to `unavailable` if not owned.
  - **Resilient Fallback & Connection Test**: Includes a built-in **Test Connection** button (`testConnection`) and optional playback badge toast, with a 4.5s timeout fallback to official NetEase streaming.

---

## Installation

Requires **YesPlayMusic 3.2.0 or newer**:

1. Open YesPlayMusic → **Settings → Plugins → Install Plugin**.
2. Paste `https://github.com/Yukikaze2233/ypm-plugin-netease-hifi` (or install from a local folder / release zip).
3. Click the bottom-left avatar to switch the active music source to **NetEase Cloud Music · Hi-Fi Hybrid** and sign in via QR code.
4. *(Optional)* Open the plugin's Settings, select **Navidrome / OpenSubsonic** or **Jellyfin / Emby**, enter your server URL and credentials, and click **Test Connection**.

---

## Permissions

Declared in `plugin.json` using least privilege:
- `music.163.com`, `interfacepc.music.163.com`, `clientlog.music.163.com`: Official NetEase endpoints.
- `{setting:hifiServer}`: Only the self-hosted server address configured by the user (no `*` wildcard).

---

## Testing

```bash
node --experimental-vm-modules --test test/*.test.mjs
```

---

## Credits & License

- Derived from [lymzzyh/ypm-plugin-netease](https://github.com/lymzzyh/ypm-plugin-netease) (MIT).
- Subsonic API integration pattern inspired by [qier222/ypm-plugin-subsonic](https://github.com/qier222/ypm-plugin-subsonic).
- Licensed under [MIT](LICENSE). See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) for upstream attributions.
