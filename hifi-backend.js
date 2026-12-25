// Optional audio sources for NetEase playlists.
import { t } from "./i18n.js";
import { chooseGdStream, resolveFromGdStudio, testGdStudioConnection } from "./hifi-gdstudio.js";
import { clearWebdavCache, resolveFromWebdav, testWebdavConnection } from "./hifi-webdav.js";

const SUBSONIC_API_VERSION = "1.16.1";
const SUBSONIC_CLIENT = "YesPlayMusic-HiFi";
const ARCHIVE_API_BASE = "https://archive.org";
const REQUEST_TIMEOUT_MS = 4500;
const TEST_TIMEOUT_MS = 8000;
const META_CACHE_LIMIT = 4000;
const RESOLVE_CACHE_LIMIT = 1000;
const STATUS_CACHE_LIMIT = 1000;
const HIT_TTL_MS = 10 * 60 * 1000;
const MISS_TTL_MS = 3 * 60 * 1000;
const TOKEN_TTL_MS = 30 * 60 * 1000;
const MAX_DURATION_DIFF_MS = 15000;
const MIN_MATCH_SCORE = 65;

export const LOSSLESS_EXTENSIONS = new Set([
  "flac", "wav", "alac", "aiff", "aif", "ape", "wv", "dsf", "dff", "pcm", "m4a_alac",
]);

const VERSION_TAGS = [
  ["live", /\b(live|concert|unplugged)\b|现场|ライブ/i],
  ["instrumental", /\b(instrumental|inst\.?|off\s*vocal|karaoke|minus\s*one|backing\s*track)\b|伴奏|纯音乐|カラオケ/i],
  ["acoustic", /\b(acoustic)\b|木吉他|不插电/i],
  ["remix", /\b(remix|mix|dj|bootleg|club\s*edit|vip\s*mix)\b|混音/i],
  ["tvsize", /\b(tv\s*size|tv\s*edit|short\s*ver\.?|radio\s*edit|game\s*size)\b/i],
  ["piano", /\b(piano\s*ver\.?|piano\s*version)\b|钢琴版/i],
  ["cover", /\b(cover)\b|翻唱/i],
];

const trackMetaCache = new Map();
const resolveCache = new Map();
const jellyfinTokenCache = new Map();
const lastStreamSourceMap = new Map();

function getSetting(key, override) {
  if (override && Object.prototype.hasOwnProperty.call(override, key)) {
    return String(override[key] ?? "").trim();
  }
  return typeof host !== "undefined" && typeof host.setting === "function"
    ? String(host.setting(key) ?? "").trim()
    : "";
}

function lruSet(map, key, value, limit) {
  if (map.has(key)) map.delete(key);
  map.set(key, value);
  if (map.size > limit) {
    const first = map.keys().next().value;
    if (first !== undefined) map.delete(first);
  }
}

export function rememberTrackMeta(songId, meta) {
  const id = String(songId ?? "").trim();
  if (!id || !meta?.name) return null;
  const artists = Array.isArray(meta.artists)
    ? meta.artists.map((a) => (typeof a === "string" ? a : a?.name || "")).filter(Boolean)
    : [];
  const entry = {
    id,
    name: String(meta.name || ""),
    artists,
    album: typeof meta.album === "string" ? meta.album : String(meta.album?.name || ""),
    duration: Math.max(0, Number(meta.duration) || 0),
  };
  lruSet(trackMetaCache, id, entry, META_CACHE_LIMIT);
  return entry;
}

export function getRememberedTrackMeta(songId) {
  const id = String(songId ?? "").trim();
  if (!id) return null;
  const hit = trackMetaCache.get(id) || null;
  if (hit) {
    trackMetaCache.delete(id);
    trackMetaCache.set(id, hit);
  }
  return hit;
}

export function recordStreamSource(songId, info) {
  const id = String(songId ?? "").trim();
  if (!id || !info?.source) return null;
  const entry = {
    source: String(info.source),
    backend: String(info.backend || ""),
    label: String(info.label || ""),
    quality: String(info.quality || ""),
    type: String(info.type || ""),
    at: Date.now(),
  };
  lruSet(lastStreamSourceMap, id, entry, STATUS_CACHE_LIMIT);
  return entry;
}

export function getTrackHiFiStatus(songId) {
  const id = String(songId ?? "").trim();
  if (!id) return null;
  return lastStreamSourceMap.get(id) || null;
}

export function clearCaches() {
  trackMetaCache.clear();
  resolveCache.clear();
  jellyfinTokenCache.clear();
  lastStreamSourceMap.clear();
  clearWebdavCache();
}

export function normalizeServerUrl(raw) {
  const s = String(raw || "").trim().replace(/\/+$/, "");
  if (!s) return "";
  const withScheme = /^https?:\/\//i.test(s) ? s : `http://${s}`;
  try {
    const u = new URL(withScheme);
    if (!["http:", "https:"].includes(u.protocol) || !u.hostname) return "";
    // Never retain inline credentials in URLs; auth is sent via headers or Subsonic salted tokens.
    u.username = "";
    u.password = "";
    u.hash = "";
    return u.toString().replace(/\/+$/, "");
  } catch (_) {
    return "";
  }
}

export function readBackendConfig(override) {
  const backend = getSetting("hifiBackend", override).toLowerCase();
  // YesPlayMusic applies manifest defaults, then stores an unchecked toggle as "".
  const losslessOnly = getSetting("hifiLosslessOnly", override) === "true";
  const showToast = getSetting("hifiShowToast", override) === "true";
  if (backend === "gdstudio") {
    const mode = getSetting("gdStrategy", override);
    const strategy = ["best", "official"].includes(mode) ? mode : "gd";
    const quality = getSetting("gdQuality", override);
    const gdQuality = ["128", "192", "320", "740", "999"].includes(quality) ? quality : "999";
    const selected = getSetting("gdLibrary", override);
    const library = ["subsonic", "jellyfin", "webdav"].includes(selected)
      ? readBackendConfig({ ...override, hifiBackend: selected })
      : null;
    const tryUnavailable = strategy !== "official" && isConfigActive(library) && library.tryUnavailable;
    return { backend, gdQuality, losslessOnly, showToast, library, tryUnavailable, strategy };
  }
  const server = normalizeServerUrl(getSetting("hifiServer", override));
  const username = getSetting("hifiUsername", override);
  const password = getSetting("hifiPassword", override);
  const plainPassword = getSetting("hifiPlainPassword", override) === "true";
  const tryUnavailable = getSetting("hifiTryUnavailable", override) === "true";
  return {
    backend,
    server,
    username,
    password,
    plainPassword,
    losslessOnly,
    tryUnavailable,
    showToast,
  };
}

export function isConfigActive(cfg) {
  if (!cfg?.backend || cfg.backend === "off") return false;
  if (cfg.backend === "archive" || cfg.backend === "gdstudio") return true;
  if (!cfg.server) return false;
  if (cfg.backend === "subsonic") return Boolean(cfg.username);
  if (cfg.backend === "jellyfin") return Boolean(cfg.password);
  if (cfg.backend === "webdav") return true;
  return false;
}

export function isHiFiConfigured(override) {
  return isConfigActive(readBackendConfig(override));
}

export function shouldAllowUnavailable(override) {
  const cfg = readBackendConfig(override);
  return isConfigActive(cfg) && cfg.tryUnavailable;
}

function configFingerprint(cfg) {
  if (cfg.backend === "gdstudio") return `gdstudio|${cfg.gdQuality}|${cfg.losslessOnly}`;
  return [
    cfg.backend,
    cfg.server,
    cfg.username,
    cfg.password ? host.crypto.md5(cfg.password) : "",
    cfg.plainPassword ? "1" : "0",
    cfg.losslessOnly ? "1" : "0",
  ].join("|");
}

// ── Text normalization & track matching ──

export function normalizeText(text) {
  return String(text || "")
    .normalize("NFKC")
    .toLowerCase()
    .replace(/['’`´]/g, "")
    .replace(/[‐‑‒–—―]/g, "-")
    .replace(/[（【［｛]/g, "(")
    .replace(/[）】］｝]/g, ")")
    .replace(/\s+/g, " ")
    .trim();
}

export function stripDecorations(text) {
  return normalizeText(text)
    .replace(/\([^)]*\)/g, " ")
    .replace(/\[[^\]]*\]/g, " ")
    .replace(/\s+-\s+(remaster(?:ed)?|single|album|deluxe|bonus|explicit|clean).*$/i, "")
    .replace(/\b(feat\.?|ft\.?|featuring)\b.*$/i, "")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function extractVersionFlags(text) {
  const normalized = normalizeText(text);
  const flags = new Set();
  for (const [name, re] of VERSION_TAGS) {
    if (re.test(normalized)) flags.add(name);
  }
  return flags;
}

export function splitArtists(input) {
  const list = Array.isArray(input) ? input : [input];
  const out = [];
  for (const raw of list) {
    const val = raw && typeof raw === "object" ? raw.name : raw;
    const s = normalizeText(val);
    if (!s) continue;
    for (const part of s.split(/\s*(?:\/|&|,|、|;|×|\bfeat\.?\b|\bft\.?\b|\bfeaturing\b|\bwith\b)\s*/i)) {
      const clean = part.replace(/[^\p{L}\p{N}\s]/gu, " ").replace(/\s+/g, " ").trim();
      if (clean && !out.includes(clean)) out.push(clean);
    }
  }
  return out;
}

function tokenSet(text) {
  const cleaned = stripDecorations(text);
  if (!cleaned) return new Set();
  const tokens = new Set();
  for (const word of cleaned.split(" ")) {
    if (!word) continue;
    // CJK characters rarely have spaces; add bigrams for Chinese/Japanese/Korean runs.
    if (/[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/.test(word) && word.length > 2) {
      for (let i = 0; i < word.length - 1; i++) tokens.add(word.slice(i, i + 2));
    } else {
      tokens.add(word);
    }
  }
  return tokens;
}

function jaccard(a, b) {
  if (!a.size || !b.size) return 0;
  let inter = 0;
  for (const x of a) if (b.has(x)) inter++;
  const union = a.size + b.size - inter;
  return union ? inter / union : 0;
}

export function isLosslessFormat(suffix, codec = "") {
  const s = String(suffix || "").toLowerCase().replace(/^\./, "");
  const c = String(codec || "").toLowerCase();
  if (LOSSLESS_EXTENSIONS.has(s)) return true;
  if (s === "m4a" && c.includes("alac")) return true;
  if (/(flac|alac|pcm|wav|aiff|ape|wavpack|dsd|dsf|dff)/i.test(c)) return true;
  return false;
}

export function isHiResCandidate(c) {
  if (!isLosslessFormat(c.suffix, c.codec)) return false;
  if ((Number(c.bitDepth) || 0) >= 24) return true;
  if ((Number(c.samplingRate) || 0) > 48000) return true;
  if (["dsf", "dff"].includes(String(c.suffix || "").toLowerCase())) return true;
  if ((Number(c.bitRateKbps) || 0) >= 1500) return true;
  return false;
}

export function scoreCandidate(target, candidate, { losslessOnly = true } = {}) {
  const lossless = isLosslessFormat(candidate.suffix, candidate.codec);
  if (losslessOnly && !lossless) return { ok: false, score: -1, baseScore: -1, reason: "not-lossless" };

  const tFull = normalizeText(target.name);
  const cFull = normalizeText(candidate.title);
  const tBase = stripDecorations(target.name);
  const cBase = stripDecorations(candidate.title);
  if (!tBase || !cBase) return { ok: false, score: -1, baseScore: -1, reason: "empty-title" };

  let titleScore = 0;
  if (tFull === cFull) {
    titleScore = 50;
  } else if (tBase === cBase) {
    titleScore = 44;
  } else if (cBase.includes(tBase) || tBase.includes(cBase)) {
    const ratio = Math.min(tBase.length, cBase.length) / Math.max(tBase.length, cBase.length);
    titleScore = ratio >= 0.6 ? Math.round(28 + ratio * 14) : 0;
  } else {
    const sim = jaccard(tokenSet(target.name), tokenSet(candidate.title));
    if (sim >= 0.55) titleScore = Math.round(sim * 40);
  }
  if (titleScore < 20) return { ok: false, score: -1, baseScore: -1, reason: "title-mismatch" };

  // Version tag consistency: prevent studio <-> live / instrumental / tv-size mismatches.
  const tFlags = extractVersionFlags(target.name);
  const cFlags = extractVersionFlags(candidate.title);
  let versionPenalty = 0;
  for (const flag of cFlags) {
    if (!tFlags.has(flag)) versionPenalty += 60;
  }
  for (const flag of tFlags) {
    if (!cFlags.has(flag)) versionPenalty += 35;
  }

  // Artist scoring
  const tArtists = splitArtists(target.artists);
  const cArtists = splitArtists(candidate.artists);
  let artistScore = 0;
  if (tArtists.length && cArtists.length) {
    let exactMatches = 0;
    let partialMatches = 0;
    for (const ta of tArtists) {
      if (cArtists.includes(ta)) {
        exactMatches++;
      } else if (cArtists.some((ca) => (ca.length >= 2 && ta.includes(ca)) || (ta.length >= 2 && ca.includes(ta)))) {
        partialMatches++;
      }
    }
    if (exactMatches === tArtists.length && exactMatches > 0) artistScore = 35;
    else if (exactMatches > 0) artistScore = Math.min(33, 25 + Math.round((exactMatches / tArtists.length) * 8));
    else if (partialMatches > 0) artistScore = 20;
  } else if (!tArtists.length) {
    artistScore = 15;
  }

  // Album bonus
  const tAlbum = stripDecorations(target.album);
  const cAlbum = stripDecorations(candidate.album);
  let albumScore = 0;
  if (tAlbum && cAlbum) {
    if (tAlbum === cAlbum) albumScore = 8;
    else if (tAlbum.includes(cAlbum) || cAlbum.includes(tAlbum)) albumScore = 4;
  }

  // Duration check
  let durationScore = 0;
  const tDur = Number(target.duration) || 0;
  const cDur = Number(candidate.duration) || 0;
  if (tDur > 0 && cDur > 0) {
    const diff = Math.abs(tDur - cDur);
    if (diff > MAX_DURATION_DIFF_MS) {
      return { ok: false, score: -1, baseScore: -1, reason: "duration-mismatch" };
    }
    if (diff <= 2000) durationScore = 15;
    else if (diff <= 5000) durationScore = 10;
    else if (diff <= 10000) durationScore = 4;
  }

  // Reject unrelated artist unless title + album + tight duration all match.
  if (tArtists.length && artistScore === 0) {
    const strongFallback = titleScore >= 44 && albumScore >= 8 && durationScore >= 15;
    if (!strongFallback) return { ok: false, score: -1, baseScore: -1, reason: "artist-mismatch" };
  }

  const baseScore = titleScore + artistScore + durationScore + albumScore - versionPenalty;
  if (baseScore < MIN_MATCH_SCORE) return { ok: false, score: baseScore, baseScore, reason: "below-threshold" };

  const hiRes = isHiResCandidate(candidate);
  const qualityBonus = hiRes ? 20 : lossless ? 12 : 0;
  const specTieBreak = Math.min(5, ((Number(candidate.samplingRate) || 0) / 192000) * 3 + ((Number(candidate.bitDepth) || 0) / 32) * 2);
  return {
    ok: true,
    baseScore,
    score: baseScore + qualityBonus + specTieBreak,
    hiRes,
    lossless,
  };
}

export function pickBestCandidate(target, candidates, options = {}) {
  let best = null;
  for (const candidate of candidates) {
    const scored = scoreCandidate(target, candidate, options);
    if (!scored.ok) continue;
    if (!best || scored.score > best.scored.score) {
      best = { candidate, scored };
    }
  }
  return best;
}

// ── Subsonic / Navidrome client ──

function randomSalt() {
  let s = "";
  for (let i = 0; i < 12; i++) s += Math.floor(Math.random() * 16).toString(16);
  return s;
}

function utf8Hex(text) {
  if (typeof TextEncoder !== "undefined") {
    return Array.from(new TextEncoder().encode(text), (b) => b.toString(16).padStart(2, "0")).join("");
  }
  const encoded = unescape(encodeURIComponent(String(text)));
  let hex = "";
  for (let i = 0; i < encoded.length; i++) hex += encoded.charCodeAt(i).toString(16).padStart(2, "0");
  return hex;
}

function buildSubsonicUrl(cfg, method, params = {}) {
  const q = new URLSearchParams();
  q.set("u", cfg.username);
  if (cfg.plainPassword) {
    q.set("p", `enc:${utf8Hex(cfg.password)}`);
  } else {
    const salt = randomSalt();
    q.set("t", host.crypto.md5(cfg.password + salt));
    q.set("s", salt);
  }
  q.set("v", SUBSONIC_API_VERSION);
  q.set("c", SUBSONIC_CLIENT);
  q.set("f", "json");
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null || v === "") continue;
    q.append(k, String(v));
  }
  return `${cfg.server}/rest/${method}?${q.toString()}`;
}

async function subsonicCall(cfg, method, params = {}, timeoutMs = REQUEST_TIMEOUT_MS) {
  const res = await fetch(buildSubsonicUrl(cfg, method, params), {
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) throw new Error(`Subsonic ${method}: HTTP ${res.status}`);
  const body = await res.json();
  const r = body?.["subsonic-response"];
  if (!r) throw new Error(t("服务器返回的不是有效的 Subsonic 响应"));
  if (r.status !== "ok") {
    const code = r.error?.code;
    if (code === 40) throw new Error(t("私有服务器用户名或密码错误"));
    if (code === 41) throw new Error(t("服务器不支持令牌登录，请在设置中开启明文密码"));
    throw new Error(r.error?.message || `Subsonic error ${code || ""}`.trim());
  }
  return r;
}

function normalizeSubsonicSong(s) {
  const artists = [];
  if (Array.isArray(s.artists)) {
    for (const a of s.artists) if (a?.name) artists.push(a.name);
  }
  if (!artists.length && s.artist) artists.push(s.artist);
  return {
    id: String(s.id ?? ""),
    title: String(s.title || ""),
    artists,
    album: String(s.album || ""),
    duration: (Number(s.duration) || 0) * 1000,
    suffix: String(s.suffix || "").toLowerCase(),
    codec: String(s.contentType || ""),
    bitRateKbps: Number(s.bitRate) || 0,
    samplingRate: Number(s.samplingRate) || 0,
    bitDepth: Number(s.bitDepth) || 0,
    size: Number(s.size) || 0,
    replayGain: s.replayGain || null,
  };
}

async function resolveFromSubsonic(cfg, target) {
  const queries = [];
  const primaryArtist = splitArtists(target.artists)[0] || "";
  const baseTitle = stripDecorations(target.name) || target.name;
  if (primaryArtist) queries.push(`${baseTitle} ${primaryArtist}`.trim());
  if (!queries.includes(baseTitle)) queries.push(baseTitle);

  const seen = new Map();
  for (const query of queries) {
    const r = await subsonicCall(cfg, "search3", {
      query,
      songCount: 25,
      albumCount: 0,
      artistCount: 0,
    });
    const songs = r.searchResult3?.song;
    const list = Array.isArray(songs) ? songs : songs ? [songs] : [];
    for (const raw of list) {
      const c = normalizeSubsonicSong(raw);
      if (c.id && !seen.has(c.id)) seen.set(c.id, c);
    }
    const interim = pickBestCandidate(target, [...seen.values()], { losslessOnly: cfg.losslessOnly });
    if (interim && interim.scored.baseScore >= 90) break;
  }

  const picked = pickBestCandidate(target, [...seen.values()], { losslessOnly: cfg.losslessOnly });
  if (!picked) return null;

  const { candidate, scored } = picked;
  const stream = {
    url: buildSubsonicUrl(cfg, "stream", { id: candidate.id, format: "raw" }),
    type: candidate.suffix || "flac",
    quality: scored.hiRes ? "hires" : scored.lossless ? "lossless" : "high",
    bitRate: candidate.bitRateKbps > 0 ? candidate.bitRateKbps * 1000 : 0,
    size: candidate.size || 0,
  };
  if (candidate.replayGain) {
    const rg = candidate.replayGain;
    if (Number.isFinite(rg.trackGain)) stream.gain = rg.trackGain;
    if (Number.isFinite(rg.trackPeak)) stream.peak = rg.trackPeak;
    if (Number.isFinite(rg.albumGain)) stream.albumGain = rg.albumGain;
    if (Number.isFinite(rg.albumPeak)) stream.albumPeak = rg.albumPeak;
  }
  return {
    stream,
    label: formatBadge("Navidrome/Subsonic", candidate, scored),
  };
}

// ── Jellyfin / Emby client ──

function jellyfinAuthHeader(token = "") {
  const base = `MediaBrowser Client="YesPlayMusic-HiFi", Device="Desktop", DeviceId="ypm-netease-hifi", Version="1.0.0"`;
  return token ? `${base}, Token="${token}"` : base;
}

async function resolveJellyfinToken(cfg, timeoutMs = REQUEST_TIMEOUT_MS) {
  // If username is empty, treat password field directly as an API Key.
  if (!cfg.username) return { token: cfg.password, userId: "" };

  const cacheKey = `${cfg.server}|${cfg.username}|${host.crypto.md5(cfg.password)}`;
  const cached = jellyfinTokenCache.get(cacheKey);
  if (cached && cached.until > Date.now()) return cached;

  const res = await fetch(`${cfg.server}/Users/AuthenticateByName`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Emby-Authorization": jellyfinAuthHeader(),
      "Authorization": jellyfinAuthHeader(),
    },
    body: JSON.stringify({ Username: cfg.username, Pw: cfg.password }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) throw new Error(t("Jellyfin/Emby 登录失败（HTTP {status}）", { status: res.status }));
  const data = await res.json();
  const token = String(data?.AccessToken || "");
  const userId = String(data?.User?.Id || "");
  if (!token) throw new Error(t("Jellyfin/Emby 未返回有效的访问令牌"));
  const entry = { token, userId, until: Date.now() + TOKEN_TTL_MS };
  lruSet(jellyfinTokenCache, cacheKey, entry, 8);
  return entry;
}

function normalizeJellyfinItem(item) {
  const source = Array.isArray(item.MediaSources) ? item.MediaSources[0] : null;
  const audioStream = Array.isArray(source?.MediaStreams)
    ? source.MediaStreams.find((m) => m.Type === "Audio") || source.MediaStreams[0]
    : null;
  const artists = Array.isArray(item.Artists) && item.Artists.length
    ? item.Artists
    : Array.isArray(item.ArtistItems)
      ? item.ArtistItems.map((a) => a.Name).filter(Boolean)
      : item.AlbumArtist
        ? [item.AlbumArtist]
        : [];
  const durationTicks = Number(item.RunTimeTicks) || Number(source?.RunTimeTicks) || 0;
  return {
    id: String(item.Id ?? ""),
    title: String(item.Name || ""),
    artists,
    album: String(item.Album || ""),
    duration: durationTicks > 0 ? Math.round(durationTicks / 10000) : 0,
    suffix: String(source?.Container || audioStream?.Codec || "").toLowerCase(),
    codec: String(audioStream?.Codec || ""),
    bitRateKbps: Math.round((Number(source?.Bitrate) || Number(audioStream?.BitRate) || 0) / 1000),
    samplingRate: Number(audioStream?.SampleRate) || 0,
    bitDepth: Number(audioStream?.BitDepth) || 0,
    size: Number(source?.Size) || 0,
  };
}

async function resolveFromJellyfin(cfg, target) {
  const auth = await resolveJellyfinToken(cfg);
  const baseTitle = stripDecorations(target.name) || target.name;
  const q = new URLSearchParams({
    SearchTerm: baseTitle,
    IncludeItemTypes: "Audio",
    Recursive: "true",
    Limit: "30",
    Fields: "MediaSources",
  });
  if (auth.userId) q.set("UserId", auth.userId);

  const res = await fetch(`${cfg.server}/Items?${q.toString()}`, {
    headers: {
      "X-Emby-Token": auth.token,
      "Authorization": jellyfinAuthHeader(auth.token),
    },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`Jellyfin Items: HTTP ${res.status}`);
  const data = await res.json();
  const items = Array.isArray(data?.Items) ? data.Items : [];
  const candidates = items.map(normalizeJellyfinItem).filter((c) => c.id);
  const picked = pickBestCandidate(target, candidates, { losslessOnly: cfg.losslessOnly });
  if (!picked) return null;

  const { candidate, scored } = picked;
  return {
    stream: {
      url: `${cfg.server}/Audio/${encodeURIComponent(candidate.id)}/stream?static=true`,
      headers: { "X-Emby-Token": auth.token },
      type: candidate.suffix || "flac",
      quality: scored.hiRes ? "hires" : scored.lossless ? "lossless" : "high",
      bitRate: candidate.bitRateKbps > 0 ? candidate.bitRateKbps * 1000 : 0,
      size: candidate.size || 0,
    },
    label: formatBadge("Jellyfin/Emby", candidate, scored),
  };
}

function formatBadgeSpec(candidate) {
  const ext = (candidate.suffix || "LOSSLESS").toUpperCase();
  const spec = [];
  if (candidate.bitDepth) spec.push(`${candidate.bitDepth}bit`);
  if (candidate.samplingRate) spec.push(`${(candidate.samplingRate / 1000).toFixed(candidate.samplingRate % 1000 === 0 ? 0 : 1)}kHz`);
  return [ext, ...spec].filter(Boolean).join(" ");
}

export function formatBadge(backendName, candidate, scored) {
  const tag = scored.hiRes ? "Hi-Res" : scored.lossless ? t("无损") : "";
  const detail = formatBadgeSpec(candidate);
  return `${backendName} ${tag} (${detail})`.replace(/\s+/g, " ").trim();
}

// ── Internet Archive Live Music Archive (legal open/public live FLAC recordings only) ──

function escapeArchiveTerm(text) {
  return String(text || "")
    .replace(/[+\-!(){}[\]^"~*?:\\/]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function encodeArchivePath(fileName) {
  return String(fileName || "")
    .split("/")
    .filter(Boolean)
    .map((seg) => encodeURIComponent(seg))
    .join("/");
}

function parseArchiveDurationMs(raw) {
  const s = String(raw ?? "").trim();
  if (!s) return 0;
  if (/^\d+(?:\.\d+)?$/.test(s)) return Math.round(Number(s) * 1000);
  const parts = s.split(":").map((p) => Number(p));
  if (parts.length >= 2 && parts.length <= 3 && parts.every((n) => Number.isFinite(n) && n >= 0)) {
    const secs = parts.reduce((acc, n) => acc * 60 + n, 0);
    return Math.round(secs * 1000);
  }
  return 0;
}

function normalizeArchiveFile(identifier, metaInfo, file, losslessOnly) {
  const fileName = String(file?.name || "").trim();
  if (!fileName) return null;
  const dot = fileName.lastIndexOf(".");
  if (dot <= 0 || dot === fileName.length - 1) return null;
  const suffix = fileName.slice(dot + 1).toLowerCase();
  const codec = String(file.format || "");
  const lossless = isLosslessFormat(suffix, codec);
  if (losslessOnly && !lossless) return null;
  if (!lossless && !["mp3", "m4a", "ogg"].includes(suffix)) return null;

  const baseName = fileName.slice(fileName.lastIndexOf("/") + 1, dot);
  const cleanedStem = baseName.replace(/^\d{1,3}\s*[-._)]\s+/, "").trim();
  const title = String(file.title || cleanedStem || baseName).trim();
  const rawCreators = file.creator ?? metaInfo?.creator ?? [];
  const artists = (Array.isArray(rawCreators) ? rawCreators : [rawCreators])
    .map((x) => String(x || "").trim())
    .filter(Boolean);
  const album = String(file.album || metaInfo?.title || "").trim();
  const duration = parseArchiveDurationMs(file.length);
  const size = Number(file.size) || 0;
  const bitRateKbps = duration > 0 && size > 0 ? Math.round((size * 8) / duration) : 0;
  const is24Bit = /24\s*bit/i.test(codec) || /(?:^|[\s[\](_-])24[-/]?(?:48|88\.2|96|192|bit)/i.test(fileName);
  const srMatch = /(44\.1|48|88\.2|96|176\.4|192)\s*khz/i.exec(`${codec} ${fileName}`);
  const samplingRate = srMatch ? Math.round(Number(srMatch[1]) * 1000) : 0;

  return {
    id: `${identifier}/${fileName}`,
    identifier,
    fileName,
    title,
    artists,
    album,
    duration,
    suffix,
    codec,
    bitRateKbps,
    samplingRate,
    bitDepth: is24Bit ? 24 : lossless ? 16 : 0,
    size,
    isOriginal: file.source === "original",
  };
}

async function resolveFromArchive(cfg, target) {
  const baseTitle = escapeArchiveTerm(stripDecorations(target.name) || target.name);
  const primaryArtist = escapeArchiveTerm(splitArtists(target.artists)[0] || "");
  if (!baseTitle) return null;

  const formatClause = cfg.losslessOnly
    ? 'format:(Flac OR "24bit Flac" OR WAVE OR AIFF)'
    : 'format:(Flac OR "24bit Flac" OR WAVE OR AIFF OR "VBR MP3")';
  const terms = ["collection:etree", formatClause];
  if (primaryArtist) terms.push(`creator:"${primaryArtist}"`);
  terms.push(`"${baseTitle}"`);

  const q = new URLSearchParams();
  q.set("q", terms.join(" AND "));
  q.append("fl[]", "identifier");
  q.append("fl[]", "title");
  q.append("fl[]", "creator");
  q.append("sort[]", "downloads desc");
  q.set("rows", "5");
  q.set("page", "1");
  q.set("output", "json");

  const searchRes = await fetch(`${ARCHIVE_API_BASE}/advancedsearch.php?${q.toString()}`, {
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!searchRes.ok) throw new Error(t("Internet Archive 公开档案请求失败（HTTP {status}）", { status: searchRes.status }));
  const searchData = await searchRes.json();
  const docs = Array.isArray(searchData?.response?.docs) ? searchData.response.docs : [];
  if (!docs.length) return null;

  const candidates = [];
  for (const doc of docs.slice(0, 3)) {
    const identifier = String(doc?.identifier || "").trim();
    if (!identifier) continue;
    const metaRes = await fetch(`${ARCHIVE_API_BASE}/metadata/${encodeURIComponent(identifier)}`, {
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (!metaRes.ok) continue;
    const meta = await metaRes.json();
    const files = Array.isArray(meta?.files) ? meta.files : [];
    const metaInfo = meta?.metadata || doc;
    // Prefer original lossless recordings first, then lossless derivatives.
    const sorted = [...files].sort((a, b) => (b?.source === "original" ? 1 : 0) - (a?.source === "original" ? 1 : 0));
    for (const f of sorted) {
      const c = normalizeArchiveFile(identifier, metaInfo, f, cfg.losslessOnly);
      if (c) candidates.push(c);
    }
    const interim = pickBestCandidate(target, candidates, { losslessOnly: cfg.losslessOnly });
    if (interim && interim.scored.baseScore >= 90) break;
  }

  const picked = pickBestCandidate(target, candidates, { losslessOnly: cfg.losslessOnly });
  if (!picked) return null;

  const { candidate, scored } = picked;
  return {
    stream: {
      url: `${ARCHIVE_API_BASE}/download/${encodeURIComponent(candidate.identifier)}/${encodeArchivePath(candidate.fileName)}`,
      type: candidate.suffix || "flac",
      quality: scored.hiRes ? "hires" : scored.lossless ? "lossless" : "high",
      bitRate: candidate.bitRateKbps > 0 ? candidate.bitRateKbps * 1000 : 0,
      size: candidate.size || 0,
    },
    label: formatBadge("Internet Archive", candidate, scored),
  };
}

async function testArchiveConnection() {
  const q = new URLSearchParams();
  q.set("q", "collection:etree AND format:Flac");
  q.append("fl[]", "identifier");
  q.set("rows", "1");
  q.set("output", "json");
  const res = await fetch(`${ARCHIVE_API_BASE}/advancedsearch.php?${q.toString()}`, {
    signal: AbortSignal.timeout(TEST_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(t("Internet Archive 公开档案请求失败（HTTP {status}）", { status: res.status }));
  const data = await res.json();
  const numFound = Number(data?.response?.numFound);
  if (!Number.isFinite(numFound)) {
    throw new Error(t("Internet Archive 公开档案返回了无法识别的响应"));
  }
  return t("连接成功：{server}", { server: `Internet Archive Live Music Archive (${numFound})` });
}

function sanitizeLogError(err) {
  return String(err?.message || err || "unknown error")
    .replace(/Basic\s+[A-Za-z0-9+/=]+/gi, "Basic [REDACTED]")
    .replace(/(?:[?&](?:p|t|s|token|api_key)=)[^&\s]+/gi, (m) => `${m.slice(0, m.indexOf("=") + 1)}[REDACTED]`)
    .replace(/(https?:\/\/)([^:@/\s]+):([^@/\s]+)@/gi, "$1[REDACTED]@");
}

// ── Public resolver & testConnection ──

async function matchByMetadata(cfg, songId, fetchTrackMeta) {
  let meta = getRememberedTrackMeta(songId);
  if (!meta && typeof fetchTrackMeta === "function") {
    try {
      const rawMeta = await fetchTrackMeta(songId);
      if (rawMeta) meta = rememberTrackMeta(songId, rawMeta);
    } catch (_) { /* fall back to NetEase */ }
  }
  if (!meta?.name) return undefined;
  switch (cfg.backend) {
    case "subsonic": return resolveFromSubsonic(cfg, meta);
    case "jellyfin": return resolveFromJellyfin(cfg, meta);
    case "webdav": return resolveFromWebdav(cfg, meta);
    case "archive": return resolveFromArchive(cfg, meta);
    default: return null;
  }
}

export async function resolveHiFiStream(songId, fetchTrackMeta, cfg = readBackendConfig(), official = null) {
  if (!isConfigActive(cfg)) return null;

  const gd = cfg.backend === "gdstudio";
  if (gd && (!official || cfg.strategy === "official")) return null;
  const cacheKey = `${configFingerprint(cfg)}::${songId}`;
  const cached = resolveCache.get(cacheKey);
  try {
    let hit = cached?.result;
    if (!cached || cached.until <= Date.now()) {
      hit = gd
        ? await resolveFromGdStudio(songId, cfg, REQUEST_TIMEOUT_MS)
        : await matchByMetadata(cfg, songId, fetchTrackMeta);
      if (hit === undefined) return null; // retry if track metadata becomes available
      const ttl = gd ? (hit ? 60000 : 15000) : (hit ? HIT_TTL_MS : MISS_TTL_MS);
      const until = Date.now() + ttl;
      if (gd && hit) hit.stream.expiresAt = until;
      lruSet(resolveCache, cacheKey, { result: hit, until }, RESOLVE_CACHE_LIMIT);
    }
    if (hit) {
      // Cache the GD candidate only. Re-evaluate the official response and user choice on every play.
      const choice = gd ? chooseGdStream(hit, official.raw, cfg) : null;
      const selected = choice && !choice.useGd ? official.stream : hit.stream;
      const label = choice?.label || hit.label;
      recordStreamSource(songId, {
        source: choice && !choice.useGd ? "netease" : "hifi", backend: cfg.backend, label,
        quality: selected.quality, type: selected.type,
      });
      if (cfg.showToast && typeof host?.ui?.toast === "function") {
        try { host.ui.toast(label); } catch (_) { /* ignore */ }
      }
      return selected;
    }
    return null;
  } catch (e) {
    if (gd) console.warn("[netease-hifi] GD Studio unavailable, using NetEase");
    else console.warn(`[netease-hifi] backend fallback for ${songId}: ${sanitizeLogError(e)}`);
    return null;
  }
}

export async function testHiFiConnection(settings = {}) {
  const cfg = readBackendConfig(settings);
  if (!cfg.backend || cfg.backend === "off") {
    return t("私有无损后端当前为关闭状态，将仅使用网易云官方音频流");
  }
  if (cfg.backend === "archive") {
    return testArchiveConnection();
  }
  if (cfg.backend === "gdstudio") {
    return testGdStudioConnection(TEST_TIMEOUT_MS);
  }
  if (!cfg.server) {
    throw Object.assign(new Error(t("请先填写有效的私有服务器地址（例如 http://127.0.0.1:4533）")), { code: "setup" });
  }
  if (cfg.backend === "subsonic") {
    if (!cfg.username) {
      throw Object.assign(new Error(t("请先填写 Navidrome / Subsonic 用户名")), { code: "setup" });
    }
    const r = await subsonicCall(cfg, "ping", {}, TEST_TIMEOUT_MS);
    const serverInfo = [r.type, r.serverVersion || r.version].filter(Boolean).join(" ") || "Subsonic";
    return t("连接成功：{server}", { server: serverInfo });
  }
  if (cfg.backend === "jellyfin") {
    if (!cfg.password) {
      throw Object.assign(new Error(t("请先填写 Jellyfin / Emby 密码或 API Key")), { code: "setup" });
    }
    const auth = await resolveJellyfinToken(cfg, TEST_TIMEOUT_MS);
    const res = await fetch(`${cfg.server}/System/Info`, {
      headers: {
        "X-Emby-Token": auth.token,
        "Authorization": jellyfinAuthHeader(auth.token),
      },
      signal: AbortSignal.timeout(TEST_TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(t("Jellyfin/Emby 验证失败（HTTP {status}）", { status: res.status }));
    const info = await res.json();
    const serverInfo = [info?.ProductName || "Jellyfin/Emby", info?.ServerName, info?.Version].filter(Boolean).join(" ");
    return t("连接成功：{server}", { server: serverInfo });
  }
  if (cfg.backend === "webdav") {
    return testWebdavConnection(cfg);
  }
  throw Object.assign(new Error(t("不支持的私有后端类型")), { code: "setup" });
}
