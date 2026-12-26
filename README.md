# NetEase Cloud Music · Hi-Fi Hybrid (YesPlayMusic 3.2+ Plugin)

English | [简体中文](README.zh-CN.md)

An open-source hybrid music source plugin for **YesPlayMusic 3.2+**. It preserves the complete **NetEase Cloud Music** experience (playlists, liked songs, daily recommendations, cloud drive, word-level YRC lyrics, comments, and play history reporting) while allowing playback to **prefer bit-exact lossless audio streams from your own self-hosted Hi-Fi server (Navidrome / OpenSubsonic, Jellyfin / Emby, or WebDAV)** — or the legal public **Internet Archive Live Music Archive** — with seamless fallback to your official NetEase account stream whenever a track is not matched or your server is offline.

## Using GD Studio with NetEase playlists

1. Reload plugins in **Settings → Plugins**. Open settings for **NetEase Cloud Music · Hi-Fi Hybrid**.
2. Under **Custom audio source**, select **GD Studio (music.gdstudio.xyz)**. Leave the server and credentials blank. Test the connection and save. This test sends a fixed search term and checks API availability only.
3. Select the hybrid source from the sidebar avatar. After playback, right-click the track and choose **Check Hi-Fi match status** to see the last resolved source and format.

The default request targets 24-bit audio. Other options include 16-bit and 320, 192 or 128 kbps. Turn off **Lossless formats only** to accept lossy formats. Actual quality depends on the response.

Under **GD and NetEase quality selection**, choose **Prefer GD** (default), **Prefer higher quality**, or **NetEase only**. Auto mode compares returned formats, lossless tiers and bit rates within the same lossy codec. GD wins ties and inconclusive comparisons. The lossless-only filter still applies. NetEase-only mode skips GD playback and personal-library matching while retaining optional catalog search.

The playback toast and track status show both reported specifications when available. The arrow points to the chosen source. This compares metadata only. Neither a requested tier nor a lossless file’s compressed bit rate measures mastering or perceived sound quality.

After NetEase confirms full playback, the plugin requests the same track ID from GD's `netease` source. It sends the ID and requested tier without your playlist, cookies, account or private server credentials. If the lookup fails, times out, hits a rate limit or returns an unsuitable format, the plugin uses the official URL already obtained. GD leaves unavailable and preview-only tracks restricted. Matches expire after 60 seconds and misses after 15 seconds.

Provided by [GD音乐台(music.gdstudio.xyz)](https://music.gdstudio.xyz/). Follow the [API terms](https://music-api.gdstudio.xyz/api.php). Use only authorized content for personal study. No downloading, redistribution or commercial use.

## Save external discoveries to NetEase

Like a song or add it to your NetEase playlist. The plugin checks for a unique recording in the NetEase catalog and then your personal NetEase cloud library. It checks the full title, artist credits, album and available duration, allowing up to three seconds of difference. Only NetEase IDs are submitted. A batch with an unresolved item is not submitted.

Unresolved tracks appear in **Pending matches** for the current account on this device. This is a local list. If you have an authorized copy, upload it via the NetEase client and retry. For ambiguous editions, right-click the external result, choose **Link a NetEase track manually**, then right-click the matching catalog or cloud track within ten minutes and confirm the link. Return to **Pending matches** and like the track or add it to a playlist again.

Automatic lookup checks up to 50 catalog results and ten cloud pages. A partial cloud listing cannot trigger an automatic match. Removing a local link leaves remote likes and playlists unchanged. Site search shortcuts cannot be saved as tracks. No external recordings or playback links are uploaded.

## Upload a local FLAC on Windows

Sign in to the hybrid source in YesPlayMusic. From the source package, run `scripts/Upload-FLAC.cmd` with Node.js 24 and Windows PowerShell 5.1. Check the account, choose a local FLAC you have permission to store, and click Upload. The default action only adds it to your NetEase cloud. The dropdown also offers a heart or one of your own playlists.

The standalone helper reads the active plugin session locally, verifies the account with NetEase and sends the original file over HTTPS using a separate upload token. It leaves the plugin login and local files unchanged. It accepts no third-party URLs. The selected playlist action runs only after matching the cloud ID, filename and size. If verification fails, check the cloud and playlist before retrying. Service behavior may change.

Search for `cloud: title`. Clear the Hi-Fi matching cache from the track menu if needed. FLAC filenames take priority among equally relevant personal results. The playback status shows available stream specifications. These do not prove mastering quality.

When the heart endpoint returns application code 400 for a personal upload, the plugin verifies the cloud file and the owner's special playlist. It updates that playlist with the exact same ID and checks the result.

## Cross-platform song search

Personal cloud labels can include a `searchTitle` alias for a separate edition such as a music video. A native exact match by the same artist stays ahead of the alternate edition. Each result keeps its own playback, heart and playlist ID. A NetEase `-110` response triggers the remaining quality checks. If no full stream is available, the plugin shows the error code.

When signed in, regular mixed search and `gd:` prioritize matching personal cloud tracks. Double-click to play the cloud file in YesPlayMusic. Likes and playlist additions use the uploaded song ID. No audio is uploaded from discovery links. Lyrics use the service's timed text or embedded cloud lyrics where available. For missing album IDs, the album page lists personal tracks with the same album and artists.

The plugin indexes up to 5,000 cloud records per account in memory for five minutes. It skips automatic substitution for ambiguous matches and incomplete listings. Unmatched discovery links stay gray.

Enable **Cross-platform song search** and enter a song, artist or `song - artist`. The plugin queries NetEase and [GD Studio](https://music-api.gdstudio.xyz/api.php) (JOOX, Bilibili and NetEase). Matches from other catalogs appear in the first five songs on **All**. Use **Load more** on **Songs** for additional results. Each batch includes up to 30 discoveries. The count shows loaded rows when the full total is unknown.

**International catalog search** sends submitted song queries to Apple Music US and Japan and to Deezer. Queries containing Han characters also search Apple Music Hong Kong and Taiwan. Both search options are independent.

| Example | Catalogs |
| --- | --- |
| `gd: Beethoven` | GD Studio’s three supported sources and personal cloud matches |
| `cloud: Beethoven` | Personal NetEase cloud only. No search term is sent to external catalogs. |
| `gdn:`, `joox:`, `bili:` followed by a query | Only NetEase, JOOX or Bilibili via GD Studio |
| `ext: Beethoven` | JOOX, Bilibili and the international catalogs, excluding NetEase |
| `netease: Beethoven` | Official NetEase search only |
| `apple:`, `jp:`, `hk:`, `tw:` followed by a query | Apple Music US, Japan, Hong Kong or Taiwan |
| `deezer: Beethoven` | Deezer only |
| `qq:`, `kuwo:`, `spotify:`, `yt:`, `tidal:`, `qobuz:` followed by a query | Right-click to open the provider's search page |

Explicit prefixes work even with mixed search disabled. Regular suggestions, albums, artists and playlists still come from NetEase. Catalog responses are cached in memory for five minutes. Provider availability, page limits and rate limits affect coverage. Other providers can still return results when GD is unavailable.

Search compares song and artist names across common simplified and traditional Chinese variants while preserving original spelling and version tags. Mixed search favors playable NetEase matches. Gray entries with a platform label are discovery links. Right-click to open the original site or copy its link. Listening is subject to that platform’s permissions.

If you own a separate copy, choose **Personal library in GD mode** and configure your Subsonic, Jellyfin or WebDAV server. With the unavailable-track option enabled, the plugin can match your files when NetEase returns only a preview or no stream. This library is optional and disabled by default. These restricted tracks generate no GD playback requests.

---

## Highlights

- **Full NetEase Cloud Music Support**: Built on top of [lymzzyh/ypm-plugin-netease](https://github.com/lymzzyh/ypm-plugin-netease) (MIT) with QR login, playlists, liked tracks, daily mix, personal FM, heartbeat mode, cloud drive, word-by-word YRC lyrics, comments, scrobbling, and 9-locale localization (`de`, `en`, `es`, `fr`, `ja`, `ko`, `ru`, `zh-CN`, `zh-TW`).
- **Complete Official Quality Tiers**: Supports `standard`, `high` (`exhigh`), `lossless`, `hires`, plus official `sky` (Spatial) and `jymaster` (Hi-Res Master) tiers with graceful downgrade according to your account privileges.
- **Multi-Backend Hi-Fi Lossless Resolver (`hifi-backend.js`, `hifi-webdav.js`)**:
  - **Navidrome / OpenSubsonic (`subsonic`)**: Standard Subsonic API v1.16.1 (`ping`, `search3`, `stream?format=raw`) with salted MD5 tokens, optional plain-password compatibility mode, and OpenSubsonic ReplayGain pass-through.
  - **Jellyfin / Emby (`jellyfin`)**: Supports username/password auth or direct API Key via `X-Emby-Token` headers and `/Audio/{id}/stream?static=true` zero-transcode streaming.
  - **WebDAV (`webdav`)**: Connects directly to your NAS, Nextcloud, AList, or OpenList library using UTF-8 Basic Auth via the `Authorization` header (credentials are never embedded in URLs or logged). Uses bounded recursive `PROPFIND` indexing (max depth 3, max 1,500 entries, 5s timeout, 10-minute in-memory index cache), heuristic filename/directory metadata extraction, lossless format matching (`.flac`, `.wav`, `.alac`, `.aiff`, `.ape`, `.wv`, `.dsf`, `.dff`; plus `.mp3`/`.m4a` when `hifiLosslessOnly` is disabled), and `PROPFIND Depth: 0` / `OPTIONS` connection testing.
  - **Internet Archive Live Music Archive (`archive`)**: Connects to the official `archive.org` `collection:etree` API for legal, artist-authorized 16/24-bit public live FLAC recordings only (not commercial studio catalogs). Requires zero local server setup — convenient for immediately verifying lossless playback.
- **Strict Anti-Mismatch Scoring**: Matches candidates by normalized title, artist overlap, album bonus, duration tolerance (±15s), and version-flag consistency (prevents studio tracks from matching Live / Instrumental / Remix / TV-Size editions), while prioritizing 24-bit / high-sample-rate Hi-Res lossless files.
- **Lossless-Only Guard & Owned Delisted Tracks**:
  - `hifiLosslessOnly` (enabled by default) ensures only true lossless files replace official streams.
  - `hifiTryUnavailable` allows clicking grayed-out NetEase tracks to play your own lossless copy from your private server; falls back cleanly to `unavailable` if not owned.
- **Track Context Menu & Diagnostics**:
  - **Check Hi-Fi match status (`hifi-status`)**: Right-click any track to show a toast confirming whether it last played from your Hi-Fi backend (with audio format badge) or fell back to the official NetEase stream.
  - **Clear Hi-Fi match cache (`hifi-clear-cache`)**: Clears match, WebDAV directory index, and playback status caches, and invalidates host stream cache (`host.cache.invalidate("stream")`) when available.
  - Built-in **Test Connection** button (`testConnection`), optional playback badge toast (`hifiShowToast`), and resilient 4.5s timeout fallback to official NetEase streaming.

---

## Installation

Requires **YesPlayMusic 3.2.0 or newer**:

### Option 1: Install from GitHub or Release Zip
1. Open YesPlayMusic → **Settings → Plugins → Install Plugin**.
2. Paste `https://github.com/Yukikaze2233/ypm-plugin-netease-hifi` (or download `ypm-plugin-netease-hifi-v*.zip` from [GitHub Releases](https://github.com/Yukikaze2233/ypm-plugin-netease-hifi/releases)).
3. Click the bottom-left avatar to switch the active music source to **NetEase Cloud Music · Hi-Fi Hybrid** and sign in via QR code.

### Option 2: One-Click Local Deployment on Windows (Development / Testing)
Use [scripts/install-local.ps1](scripts/install-local.ps1) (Windows PowerShell 5.1 compatible) to cleanly sync ONLY the runtime plugin files (`plugin.json`, `*.js`, `icon.jpg`, `LICENSE`, `THIRD_PARTY_NOTICES.md`, `README.md`, `README.zh-CN.md`, `locales/`) into `%APPDATA%\YesPlayMusic-go\plugins\yukikaze.netease-hifi` (excluding `.git`, `test`, `scripts`, `docs`, `.github`):

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\install-local.ps1
```

Pass `-DryRun` to preview the exact runtime file list before copying.

---

## One-Click Local Navidrome Setup (Windows)

Need a lightweight, open-source local lossless server? Run [scripts/setup-navidrome.ps1](scripts/setup-navidrome.ps1) (Windows PowerShell 5.1 compatible) to automatically fetch the latest official Windows x64 [Navidrome](https://github.com/navidrome/navidrome) release, verify its SHA256 checksum against the official checksums file, extract `navidrome.exe`, generate a lossless-friendly `navidrome.toml` (`TranscodingCacheSize = "0"`), and create `start-navidrome.cmd` + `stop-navidrome.cmd`:

```powershell
# Preview planned configuration without downloading or writing files
powershell -ExecutionPolicy Bypass -File .\scripts\setup-navidrome.ps1 -DryRun

# Default installation (InstallDir: D:\软件\Navidrome, MusicFolder: D:\Music, Port: 4533)
powershell -ExecutionPolicy Bypass -File .\scripts\setup-navidrome.ps1

# Custom paths and optional curl.exe proxy
powershell -ExecutionPolicy Bypass -File .\scripts\setup-navidrome.ps1 `
    -InstallDir 'D:\软件\Navidrome' `
    -MusicFolder 'D:\Music' `
    -Port 4533 `
    -Proxy 'socks5h://127.0.0.1:7890'
```

### Configuring a Hi-Fi Backend in Plugin Settings

| Backend (`hifiBackend`) | Example `hifiServer` | Credentials (`hifiUsername` / `hifiPassword`) |
| :--- | :--- | :--- |
| **Navidrome / OpenSubsonic** (`subsonic`) | `http://127.0.0.1:4533` | Navidrome / Subsonic username & password |
| **Jellyfin / Emby** (`jellyfin`) | `http://127.0.0.1:8096` | Username & password, or leave username blank and put API Key in password |
| **WebDAV** (`webdav`) | `http://127.0.0.1:5244/dav/Music` | Optional Basic Auth username & password (sent via `Authorization` header) |
| **Internet Archive Live Music Archive** (`archive`) | *(Not required)* | *(Not required — public authorized live FLAC archive only)* |
| **GD Studio** (`gdstudio`) | None | None. Uses NetEase track IDs. |

Click **Test Connection** in plugin settings to verify connectivity before saving.

---

## Legal Lossless Library & Windows USB DAC Guide

Read our comprehensive Chinese guide [docs/LEGAL_LOSSLESS_SOURCES.md](docs/LEGAL_LOSSLESS_SOURCES.md) covering:
- **DRM-Free Legal Hi-Res / Lossless Stores**: OTOTOY, mora, BOOTH (Japanese / ACG / Doujin), Qobuz Download Store, Bandcamp, Presto Music (Western / Indie / OST / Classical), plus bit-exact CD ripping with Exact Audio Copy (EAC).
- **Legal Free Lossless Test Sources**: Internet Archive Live Music Archive (16/24-bit live FLAC) and 2L HiRes Classical Test Bench.
- **Step-by-Step Workflow**: Organizing `D:\Music` → running `scripts/setup-navidrome.ps1` → configuring YesPlayMusic plugin.
- **Windows USB DAC / Dongle Hi-Fi Tips**: Keeping Windows shared mode at `24-bit / 48kHz` for compatibility with older games (such as *Company of Heroes 2*) while using WASAPI Exclusive / ASIO for bit-perfect music playback.

---

## Permissions

Declared in `plugin.json` using least privilege (zero `*` wildcards):
- `music.163.com`, `interfacepc.music.163.com`, `clientlog.music.163.com`: Official NetEase Cloud Music endpoints.
- `archive.org`: Official Internet Archive API for the optional legal Live Music Archive (`archive`) backend.
- `music-api.gdstudio.xyz` handles GD Studio connection tests and stream lookups.
- `itunes.apple.com` and `api.deezer.com` provide catalog metadata. The plugin discards audio preview links.
- `{setting:hifiServer}`: Only the self-hosted server address configured by the user.

---

## Testing, CI & Automated Releases

Run the full unit test suite locally on Node.js 22+:

```bash
node --experimental-vm-modules --test test/*.test.mjs
```

- **CI ([.github/workflows/ci.yml](.github/workflows/ci.yml))**: Runs on every push and pull request (`ubuntu-latest`, Node 22) to validate `plugin.json` schema/security rules (including enforcing no `*` wildcards) and execute `test/*.test.mjs`.
- **Release ([.github/workflows/release.yml](.github/workflows/release.yml))**: Triggered by pushing a `v*` tag. Runs the full test suite, packages ONLY the clean runtime plugin files (`plugin.json`, `*.js`, `icon.jpg`, `LICENSE`, `THIRD_PARTY_NOTICES.md`, `README.md`, `README.zh-CN.md`, `locales/*.json`) into `ypm-plugin-netease-hifi-${GITHUB_REF_NAME}.zip` (with SHA256 checksum), and publishes a GitHub Release compatible with YesPlayMusic 3.2+ one-click install and updates.

---

## Credits & License

- Derived from [lymzzyh/ypm-plugin-netease](https://github.com/lymzzyh/ypm-plugin-netease) (MIT).
- Subsonic API integration pattern inspired by [qier222/ypm-plugin-subsonic](https://github.com/qier222/ypm-plugin-subsonic).
- Licensed under [MIT](LICENSE). See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) for upstream attributions.
