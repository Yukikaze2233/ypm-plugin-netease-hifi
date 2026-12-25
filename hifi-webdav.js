// 私有 WebDAV 无损音乐后端（兼容 NAS / Nextcloud / AList / OpenList）。
// 零依赖、兼容 QuickJS-ng (ES2023)；仅连接用户自建服务器，不记录或泄露凭据。
import { t } from "./i18n.js";
import { formatBadge, pickBestCandidate } from "./hifi-backend.js";

const PROPFIND_TIMEOUT_MS = 5000;
const TEST_TIMEOUT_MS = 8000;
const MAX_DEPTH = 3;
const MAX_ENTRIES = 1500;
const MAX_DIRS = 200;
const INDEX_TTL_MS = 10 * 60 * 1000;
const INDEX_CACHE_LIMIT = 8;

const PROPFIND_BODY = `<?xml version="1.0" encoding="utf-8"?>
<d:propfind xmlns:d="DAV:">
  <d:prop>
    <d:displayname/>
    <d:resourcetype/>
    <d:getcontentlength/>
    <d:getcontenttype/>
  </d:prop>
</d:propfind>`;

export const WEBDAV_LOSSLESS_EXTENSIONS = new Set([
  "flac", "wav", "alac", "aiff", "aif", "ape", "wv", "dsf", "dff",
]);

export const WEBDAV_LOSSY_EXTENSIONS = new Set([
  "mp3", "m4a",
]);

const BASE64_CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

const GENERIC_DIR_RE = /^(?:music|audio|lossless|flac|hi-?res|dsd|albums?|singles?|downloads?|various\s*artists?|va|soundtracks?|ost|compilations?|webdav|dav|library|songs?|tracks?|音乐|无损|无损音乐|音频|曲库)$/i;
const DISC_DIR_RE = /^(?:cd|disc|disk)\s*\d+(?:\s*[-_].*)?$/i;
const VERSION_RIGHT_RE = /^(?:(?:19|20)\d{2}\s+)?(?:remaster(?:ed)?|live|concert|unplugged|instrumental|inst\.?|off\s*vocal|karaoke|minus\s*one|backing\s*track|acoustic|remix|mix|dj|club\s*edit|vip\s*mix|tv\s*size|tv\s*edit|short\s*ver\.?|radio\s*edit|game\s*size|piano\s*ver\.?|piano\s*version|orchestral|demo|bonus\s*track|single\s*version|album\s*version|deluxe|explicit|clean|cover|伴奏|纯音乐|现场|钢琴版|混音|翻唱)(?:\b|[\s(\[]|$)/i;

const indexCache = new Map();

export function clearWebdavCache() {
  indexCache.clear();
}

// ── Zero-dependency UTF-8 Base64 for Basic Auth ──

function utf8Bytes(str) {
  const s = String(str ?? "");
  const bytes = [];
  for (let i = 0; i < s.length; i++) {
    let code = s.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff && i + 1 < s.length) {
      const next = s.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        code = 0x10000 + ((code - 0xd800) << 10) + (next - 0xdc00);
        i++;
      }
    }
    if (code < 0x80) {
      bytes.push(code);
    } else if (code < 0x800) {
      bytes.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
    } else if (code < 0x10000) {
      bytes.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
    } else {
      bytes.push(
        0xf0 | (code >> 18),
        0x80 | ((code >> 12) & 0x3f),
        0x80 | ((code >> 6) & 0x3f),
        0x80 | (code & 0x3f),
      );
    }
  }
  return bytes;
}

export function encodeBase64Utf8(str) {
  const bytes = utf8Bytes(str);
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i];
    const has1 = i + 1 < bytes.length;
    const has2 = i + 2 < bytes.length;
    const b1 = has1 ? bytes[i + 1] : 0;
    const b2 = has2 ? bytes[i + 2] : 0;
    const triple = (b0 << 16) | (b1 << 8) | b2;
    out += BASE64_CHARS[(triple >> 18) & 0x3f];
    out += BASE64_CHARS[(triple >> 12) & 0x3f];
    out += has1 ? BASE64_CHARS[(triple >> 6) & 0x3f] : "=";
    out += has2 ? BASE64_CHARS[triple & 0x3f] : "=";
  }
  return out;
}

export function buildWebdavAuthHeader(cfg) {
  const user = String(cfg?.username ?? "");
  const pass = String(cfg?.password ?? "");
  if (!user && !pass) return "";
  return `Basic ${encodeBase64Utf8(`${user}:${pass}`)}`;
}

function hashSecret(text) {
  if (!text) return "";
  if (typeof host !== "undefined" && typeof host?.crypto?.md5 === "function") {
    return host.crypto.md5(text);
  }
  // FNV-1a fallback when host.crypto is unavailable in standalone unit tests.
  let h = 0x811c9dc5;
  const bytes = utf8Bytes(text);
  for (const b of bytes) {
    h ^= b;
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16);
}

function indexCacheKey(cfg) {
  return [
    cfg.server,
    hashSecret(cfg.username),
    hashSecret(cfg.password),
    cfg.losslessOnly ? "1" : "0",
  ].join("|");
}

function lruSet(map, key, value, limit) {
  if (map.has(key)) map.delete(key);
  map.set(key, value);
  if (map.size > limit) {
    const first = map.keys().next().value;
    if (first !== undefined) map.delete(first);
  }
}

// ── XML parsing (namespace-agnostic, zero-dependency) ──

export function decodeXmlEntities(text) {
  return String(text || "")
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => {
      const cp = parseInt(hex, 16);
      return Number.isFinite(cp) && cp >= 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : "";
    })
    .replace(/&#(\d+);/g, (_, dec) => {
      const cp = parseInt(dec, 10);
      return Number.isFinite(cp) && cp >= 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : "";
    })
    .replace(/&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&gt;/g, ">")
    .replace(/&lt;/g, "<")
    .replace(/&amp;/g, "&");
}

function extractTagText(xml, localName) {
  const re = new RegExp(
    `<(?:[A-Za-z0-9_-]+:)?${localName}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/(?:[A-Za-z0-9_-]+:)?${localName}\\s*>`,
    "i",
  );
  const m = re.exec(xml);
  return m ? decodeXmlEntities(m[1]).trim() : "";
}

function extractOkPropBlocks(responseXml) {
  const propstatRe = /<(?:[A-Za-z0-9_-]+:)?propstat(?:\s[^>]*)?>([\s\S]*?)<\/(?:[A-Za-z0-9_-]+:)?propstat\s*>/gi;
  const okBlocks = [];
  let matched = false;
  for (const m of responseXml.matchAll(propstatRe)) {
    matched = true;
    const block = m[1];
    const status = extractTagText(block, "status");
    if (!status || /\b2\d\d\b/.test(status)) {
      okBlocks.push(block);
    }
  }
  return matched ? okBlocks.join("\n") : responseXml;
}

export function parsePropfindXml(xmlText) {
  const cleaned = String(xmlText || "").replace(/<!--[\s\S]*?-->/g, "");
  const responseRe = /<(?:[A-Za-z0-9_-]+:)?response(?:\s[^>]*)?>([\s\S]*?)<\/(?:[A-Za-z0-9_-]+:)?response\s*>/gi;
  const items = [];
  for (const m of cleaned.matchAll(responseRe)) {
    const block = m[1];
    const href = extractTagText(block, "href");
    if (!href) continue;
    const propsXml = extractOkPropBlocks(block);
    const displayName = extractTagText(propsXml, "displayname");
    const contentType = extractTagText(propsXml, "getcontenttype");
    const contentLengthRaw = extractTagText(propsXml, "getcontentlength");
    const size = /^\d+$/.test(contentLengthRaw) ? Number(contentLengthRaw) : 0;
    const rtMatch = /<(?:[A-Za-z0-9_-]+:)?resourcetype(?:\s[^>]*)?>([\s\S]*?)<\/(?:[A-Za-z0-9_-]+:)?resourcetype\s*>/i.exec(propsXml);
    const hasCollectionTag = Boolean(rtMatch && /<(?:[A-Za-z0-9_-]+:)?collection(?:\s[^>]*)?\/?>/i.test(rtMatch[1]));
    const isCollection = hasCollectionTag
      || /httpd\/unix-directory/i.test(contentType)
      || (href.endsWith("/") && size === 0);
    items.push({
      href,
      displayName,
      contentType,
      size,
      isCollection,
    });
  }
  return items;
}

// ── Path normalization & heuristic metadata extraction ──

function safeDecodeSegment(segment) {
  try {
    return decodeURIComponent(segment);
  } catch (_) {
    return segment;
  }
}

function pathSegments(pathname) {
  return String(pathname || "")
    .split("/")
    .filter((s) => s.length > 0)
    .map(safeDecodeSegment);
}

function normalizedPathKey(pathname) {
  const segs = pathSegments(pathname);
  return "/" + segs.join("/");
}

function ensureTrailingSlash(urlObj) {
  const copy = new URL(urlObj.toString());
  copy.username = "";
  copy.password = "";
  copy.hash = "";
  if (!copy.pathname.endsWith("/")) copy.pathname += "/";
  return copy;
}

function sanitizeFileUrl(urlObj) {
  const copy = new URL(urlObj.toString());
  copy.username = "";
  copy.password = "";
  copy.hash = "";
  return copy.toString();
}

function extractExtension(fileName) {
  const idx = fileName.lastIndexOf(".");
  if (idx <= 0 || idx === fileName.length - 1) return "";
  return fileName.slice(idx + 1).toLowerCase();
}

function isAllowedExtension(ext, losslessOnly) {
  if (WEBDAV_LOSSLESS_EXTENSIONS.has(ext)) return true;
  if (!losslessOnly && WEBDAV_LOSSY_EXTENSIONS.has(ext)) return true;
  return false;
}

function extractAudioSpecHints(texts) {
  let bitDepth = 0;
  let samplingRate = 0;
  for (const raw of texts) {
    const text = String(raw || "");
    if (!bitDepth) {
      const bd = /(?:^|[\s[\](_-])(16|24|32)\s*bit\b/i.exec(text)
        || /(?:^|[\s[\](_-])(16|24|32)[-/](?:44\.1|48|88\.2|96|176\.4|192|352\.8|384)\b/i.exec(text);
      if (bd) bitDepth = Number(bd[1]);
    }
    if (!samplingRate) {
      const sr = /(?:^|[\s[\](_-])(44\.1|48|88\.2|96|176\.4|192|352\.8|384)\s*khz\b/i.exec(text)
        || /(?:^|[\s[\](_-])(?:16|24|32)[-/](44\.1|48|88\.2|96|176\.4|192|352\.8|384)\b/i.exec(text);
      if (sr) samplingRate = Math.round(Number(sr[1]) * 1000);
    }
  }
  return { bitDepth, samplingRate };
}

function cleanFolderName(name) {
  let s = String(name || "").trim();
  // Strip trailing format/quality badges like [FLAC], [24bit-96kHz], (Hi-Res).
  const badgeRe = /\s*[\[(](?:flac|wav|alac|aiff|ape|wv|dsd\d*|hi-?res|lossless|web|cd|sacd|\d+\s*bit[^)\]]*|\d+(?:\.\d+)?\s*khz[^)\]]*|\d+[-/]\d+(?:\.\d+)?)[\])]\s*$/i;
  while (badgeRe.test(s)) s = s.replace(badgeRe, "").trim();
  // Strip leading release year prefixes like "[2024] Album" or "(2024) Album".
  s = s.replace(/^\s*[\[(](?:19|20)\d{2}[\])]\s*[-_]?\s*/, "").trim();
  return s;
}

function stripQualityBadges(stem) {
  let s = String(stem || "").trim();
  const badgeRe = /\s*[\[(](?:flac|wav|alac|aiff|ape|wv|dsd\d*|hi-?res|lossless|\d+\s*bit[^)\]]*|\d+(?:\.\d+)?\s*khz[^)\]]*|\d+[-/]\d+(?:\.\d+)?)[\])]\s*$/i;
  while (badgeRe.test(s)) s = s.replace(badgeRe, "").trim();
  return s;
}

function stripTrackNumber(stem) {
  let s = String(stem || "").trim();
  // Patterns: "01 - Title", "1-01 - Title", "01. Title", "01) Title", "01_Title", "[01] Title", "01 Title".
  if (/^\[\d{1,3}\]\s+/.test(s)) {
    return { text: s.replace(/^\[\d{1,3}\]\s+/, "").trim(), stripped: true };
  }
  const sepPattern = /^(?:(?:cd|disc|disk)?\s*\d{1,2}[-_.])?\d{1,3}(?:\s*[-–—._)]\s+|\s+[-–—]\s+|_)/i;
  if (sepPattern.test(s)) {
    const next = s.replace(sepPattern, "").trim();
    if (next) return { text: next, stripped: true };
  }
  // Zero-padded compact track prefix (e.g. "01-Title", "01.Title", "01 Title"), avoids eating titles like "21 Guns" or "3.14".
  if (/^0\d(?:[-.]\s*|\s+)\S/.test(s)) {
    return { text: s.replace(/^0\d(?:[-.]\s*|\s+)/, "").trim(), stripped: true };
  }
  return { text: s, stripped: false };
}

function splitDashPair(text) {
  const m = /\s+[-–—]\s+/.exec(text);
  if (!m) return null;
  const left = text.slice(0, m.index).trim();
  const right = text.slice(m.index + m[0].length).trim();
  if (!left || !right) return null;
  return [left, right];
}

export function parseWebdavPathMeta(relativeSegments, item = {}) {
  const segs = Array.isArray(relativeSegments) ? relativeSegments.filter(Boolean) : [];
  const rawFileName = segs[segs.length - 1] || String(item.displayName || "").trim();
  const suffix = extractExtension(rawFileName);
  const rawStem = suffix ? rawFileName.slice(0, -(suffix.length + 1)) : rawFileName;

  // Parent directory chain (skipping trailing Disc/CD folders).
  const rawDirs = segs.slice(0, -1);
  const dirs = [...rawDirs];
  while (dirs.length && DISC_DIR_RE.test(dirs[dirs.length - 1].trim())) {
    dirs.pop();
  }

  const { bitDepth, samplingRate } = extractAudioSpecHints([rawStem, ...rawDirs]);

  const cleanedStem = stripQualityBadges(rawStem);
  const { text: withoutTrack } = stripTrackNumber(cleanedStem);

  let fileArtist = "";
  let title = withoutTrack || cleanedStem;
  const dashPair = splitDashPair(withoutTrack);
  if (dashPair) {
    const [left, right] = dashPair;
    if (!VERSION_RIGHT_RE.test(right)) {
      fileArtist = left;
      title = right;
    }
  }

  let dirArtist = "";
  let dirAlbum = "";
  if (dirs.length >= 2) {
    const parent = cleanFolderName(dirs[dirs.length - 1]);
    const grandParent = cleanFolderName(dirs[dirs.length - 2]);
    if (GENERIC_DIR_RE.test(grandParent)) {
      const pair = splitDashPair(parent);
      if (pair) {
        dirArtist = pair[0];
        dirAlbum = pair[1];
      } else if (!GENERIC_DIR_RE.test(parent)) {
        dirAlbum = parent;
      }
    } else {
      dirArtist = grandParent;
      if (!GENERIC_DIR_RE.test(parent)) dirAlbum = parent;
    }
  } else if (dirs.length === 1) {
    const only = cleanFolderName(dirs[0]);
    const pair = splitDashPair(only);
    if (pair) {
      dirArtist = pair[0];
      dirAlbum = pair[1];
    } else if (!GENERIC_DIR_RE.test(only)) {
      if (fileArtist) dirAlbum = only;
      else dirArtist = only;
    }
  }

  const artists = [];
  if (fileArtist) artists.push(fileArtist);
  if (dirArtist && !artists.includes(dirArtist)) artists.push(dirArtist);

  return {
    id: item.url || segs.join("/"),
    url: item.url || "",
    title: title.trim(),
    artists,
    album: dirAlbum.trim(),
    duration: 0,
    suffix,
    codec: String(item.contentType || suffix),
    bitRateKbps: 0,
    samplingRate,
    bitDepth,
    size: Number(item.size) || 0,
  };
}

// ── WebDAV PROPFIND crawler & index cache ──

async function propfindRequest(url, depth, authHeader, timeoutMs = PROPFIND_TIMEOUT_MS) {
  const headers = {
    Depth: String(depth),
    "Content-Type": "application/xml; charset=utf-8",
  };
  if (authHeader) headers.Authorization = authHeader;
  return fetch(url, {
    method: "PROPFIND",
    headers,
    body: PROPFIND_BODY,
    signal: AbortSignal.timeout(timeoutMs),
  });
}

async function buildWebdavIndex(cfg) {
  const rootUrl = ensureTrailingSlash(new URL(cfg.server));
  const rootSegs = pathSegments(rootUrl.pathname);
  const rootKey = normalizedPathKey(rootUrl.pathname);
  const authHeader = buildWebdavAuthHeader(cfg);

  const visitedDirs = new Set([rootKey]);
  const queue = [{ url: rootUrl, depth: 0 }];
  const entries = [];

  while (queue.length > 0 && entries.length < MAX_ENTRIES) {
    const { url: dirUrl, depth } = queue.shift();
    let res;
    try {
      res = await propfindRequest(dirUrl.toString(), 1, authHeader, PROPFIND_TIMEOUT_MS);
    } catch (e) {
      if (depth === 0) throw e;
      continue;
    }
    if (res.status === 401 || res.status === 403) {
      throw new Error(t("私有服务器用户名或密码错误"));
    }
    if (res.status !== 207 && !res.ok) {
      if (depth === 0) {
        throw new Error(t("WebDAV 验证失败（HTTP {status}）", { status: res.status }));
      }
      continue;
    }

    const xml = typeof res.text === "function" ? await res.text() : "";
    const parsed = parsePropfindXml(xml);
    const currentKey = normalizedPathKey(dirUrl.pathname);

    for (const item of parsed) {
      let entryUrl;
      try {
        entryUrl = new URL(item.href, dirUrl);
      } catch (_) {
        continue;
      }
      // Strict same-origin and root-prefix confinement: never leak auth headers elsewhere.
      if (entryUrl.origin !== rootUrl.origin) continue;
      const entryKey = normalizedPathKey(entryUrl.pathname);
      if (entryKey === currentKey) continue;
      if (rootKey !== "/" && entryKey !== rootKey && !entryKey.startsWith(`${rootKey}/`)) continue;

      if (item.isCollection) {
        if (depth < MAX_DEPTH && !visitedDirs.has(entryKey) && visitedDirs.size < MAX_DIRS) {
          visitedDirs.add(entryKey);
          queue.push({ url: ensureTrailingSlash(entryUrl), depth: depth + 1 });
        }
        continue;
      }

      const entrySegs = pathSegments(entryUrl.pathname);
      const relSegs = entrySegs.slice(rootSegs.length);
      const fileName = relSegs[relSegs.length - 1] || item.displayName || "";
      const ext = extractExtension(fileName);
      if (!isAllowedExtension(ext, cfg.losslessOnly)) continue;

      entries.push(parseWebdavPathMeta(relSegs, {
        ...item,
        url: sanitizeFileUrl(entryUrl),
      }));
      if (entries.length >= MAX_ENTRIES) break;
    }
  }

  return entries;
}

async function getWebdavIndex(cfg) {
  const key = indexCacheKey(cfg);
  const cached = indexCache.get(key);
  if (cached && cached.until > Date.now()) {
    return cached.entries;
  }
  const entries = await buildWebdavIndex(cfg);
  lruSet(indexCache, key, {
    entries,
    until: Date.now() + INDEX_TTL_MS,
  }, INDEX_CACHE_LIMIT);
  return entries;
}

export async function resolveFromWebdav(cfg, target) {
  const entries = await getWebdavIndex(cfg);
  if (!entries.length) return null;

  const picked = pickBestCandidate(target, entries, { losslessOnly: cfg.losslessOnly });
  if (!picked) return null;

  const { candidate, scored } = picked;
  const authHeader = buildWebdavAuthHeader(cfg);
  const stream = {
    url: candidate.url,
    type: candidate.suffix || "flac",
    quality: scored.hiRes ? "hires" : scored.lossless ? "lossless" : "high",
    bitRate: 0,
    size: candidate.size || 0,
  };
  if (authHeader) {
    stream.headers = { Authorization: authHeader };
  }
  return {
    stream,
    label: formatBadge("WebDAV", candidate, scored),
  };
}

export async function testWebdavConnection(cfg) {
  if (!cfg?.server) {
    throw Object.assign(new Error(t("请先填写有效的私有服务器地址（例如 http://127.0.0.1:4533）")), { code: "setup" });
  }
  const targetUrl = ensureTrailingSlash(new URL(cfg.server)).toString();
  const authHeader = buildWebdavAuthHeader(cfg);

  const res = await propfindRequest(targetUrl, 0, authHeader, TEST_TIMEOUT_MS);
  if (res.status === 401 || res.status === 403) {
    throw new Error(t("私有服务器用户名或密码错误"));
  }
  const serverHeader = typeof res.headers?.get === "function" ? (res.headers.get("server") || "") : "";
  if (res.status === 207 || res.ok) {
    const label = serverHeader ? `WebDAV (${serverHeader})` : "WebDAV";
    return t("连接成功：{server}", { server: label });
  }

  // Fallback check with OPTIONS when server rejects PROPFIND at root or requires capability check.
  const optHeaders = authHeader ? { Authorization: authHeader } : {};
  const opt = await fetch(targetUrl, {
    method: "OPTIONS",
    headers: optHeaders,
    signal: AbortSignal.timeout(TEST_TIMEOUT_MS),
  });
  if (opt.status === 401 || opt.status === 403) {
    throw new Error(t("私有服务器用户名或密码错误"));
  }
  const davHeader = typeof opt.headers?.get === "function" ? (opt.headers.get("dav") || "") : "";
  const allowHeader = typeof opt.headers?.get === "function" ? (opt.headers.get("allow") || "") : "";
  const optServer = typeof opt.headers?.get === "function" ? (opt.headers.get("server") || serverHeader) : serverHeader;
  if (opt.ok && (davHeader || /\bPROPFIND\b/i.test(allowHeader))) {
    const label = optServer ? `WebDAV (${optServer})` : "WebDAV";
    return t("连接成功：{server}", { server: label });
  }

  throw new Error(t("服务器不支持 WebDAV PROPFIND 协议（HTTP {status}）", { status: res.status }));
}
