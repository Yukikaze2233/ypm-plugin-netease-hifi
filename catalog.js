// External catalog entries are discovery links. Keep their IDs out of NetEase APIs.
import { searchGdCatalog } from "./hifi-gdstudio.js";
import { t } from "./i18n.js";

const cache = new Map();
const inserted = new Map();
const tracksById = new Map();
const labels = {
  joox: "JOOX", bilibili: "Bilibili", apple: "Apple Music US", jp: "Apple Music JP",
  hk: "Apple Music HK", deezer: "Deezer", qq: "QQ Music", kuwo: "Kuwo", spotify: "Spotify",
  ytmusic: "YouTube Music", qobuz: "Qobuz", tidal: "TIDAL",
};
const regions = { apple: "us", jp: "jp", hk: "hk" };
// For platforms without an available GD catalog, link only to a search page.
const sites = {
  qq: "https://y.qq.com/n/ryqq/search?w=",
  kuwo: "https://www.kuwo.cn/search/list?key=",
  spotify: "https://open.spotify.com/search/",
  ytmusic: "https://music.youtube.com/search?q=",
  qobuz: "https://www.qobuz.com/us-en/search?q=",
  tidal: "https://tidal.com/search?q=",
};
const appleRequests = [];
const keyOf = (name, artist) => [name, artist].map(x =>
  String(x || "").normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim()).join("\n");

export function clearCatalogCache() {
  cache.clear();
  inserted.clear();
}

function put(map, key, value) {
  map.delete(key);
  map.set(key, value);
  if (map.size > 32) map.delete(map.keys().next().value);
}

export function catalogLink(id) {
  const match = /^gd:([a-z]+):(.+)$/.exec(String(id || ""));
  if (!match) return "";
  const [, source, ref] = match;
  if (Object.hasOwn(sites, source) && ref.length <= 2400 && /^(?:[A-Za-z0-9_.!~*'()-]|%[0-9A-F]{2})+$/.test(ref)) return sites[source] + ref;
  if (Object.hasOwn(regions, source) && /^[1-9]\d{0,17}$/.test(ref)) return "https://music.apple.com/" + regions[source] + "/song/" + ref;
  if (source === "deezer" && /^[1-9]\d{0,17}$/.test(ref)) return "https://www.deezer.com/track/" + ref;
  if (source === "bilibili" && /^BV[a-zA-Z0-9]{10}$/.test(ref)) return "https://www.bilibili.com/video/" + ref;
  if (source === "joox" && /^[a-zA-Z0-9_+/=-]{1,128}$/.test(ref)) return "https://www.joox.com/hk/single/" + encodeURIComponent(ref);
  return "";
}

export function isCatalogSong(id) {
  return Boolean(catalogLink(id)) && !Object.hasOwn(sites, String(id).split(":")[1]);
}

// Native heart and playlist commands only supply IDs. A context menu can
// restore the metadata when the client serves an old search from its cache.
export function rememberCatalogTrack(track) {
  if (!isCatalogSong(track?.id) || !track?.name) return;
  if (tracksById.size >= 1500 && !tracksById.has(track.id)) tracksById.delete(tracksById.keys().next().value);
  tracksById.set(track.id, track);
}

export function catalogTrack(id) {
  return tracksById.get(id);
}

export function catalogTitle(track) {
  const suffix = " · " + labels[String(track.id).split(":")[1]];
  return track.name.endsWith(suffix) ? track.name.slice(0, -suffix.length) : track.name;
}

function convert(source, row) {
  if (!row || row.source && row.source !== source) return null;
  const id = "gd:" + source + ":" + String(row.id ?? "");
  const url = catalogLink(id);
  const clean = x => typeof x === "string" ? x.replace(/<[^>]*>/g, "").trim().slice(0, 300) : "";
  const name = clean(row.name);
  if (!url || !name) return null;
  const names = (Array.isArray(row.artist) ? row.artist : [row.artist]).map(clean).filter(Boolean);
  const artists = names.slice(0, 12).map(name => ({ id: "", name }));
  return {
    key: keyOf(name, names[0]),
    track: {
      id, name: name + " · " + labels[source], url, artists, unavailable: true, duration: row.durationMs || 0,
      album: { id: "", name: clean(row.album) || labels[source], artists },
    },
  };
}

async function lookup(source, query, page) {
  if (source === "joox" || source === "bilibili") return searchGdCatalog(source, query, page);
  const offset = (page - 1) * 30;
  const apple = Object.hasOwn(regions, source);
  if (!apple && source !== "deezer") return [];
  if (apple) {
    const now = Date.now();
    while (appleRequests.length && appleRequests[0] <= now - 60000) appleRequests.shift();
    if (appleRequests.length >= 18) throw new Error(t("搜索请求过于频繁，请稍后再试"));
    appleRequests.push(now);
  }
  const url = apple
    ? "https://itunes.apple.com/search?" + new URLSearchParams({ term: query, entity: "song", country: regions[source].toUpperCase(), limit: "30", offset })
    : "https://api.deezer.com/search/track?" + new URLSearchParams({ q: query, limit: "30", index: offset });
  const res = await fetch(url, { credentials: "omit", redirect: "error", signal: AbortSignal.timeout(4500) });
  if (!res.ok) throw new Error(labels[source] + " HTTP " + res.status);
  const data = await res.json();
  const rows = apple ? data?.results : data?.data;
  if (!Array.isArray(rows)) throw new Error(t("目录暂不可用"));
  // Keep only descriptive fields. Never retain provider preview or audio URLs.
  return rows.slice(0, 30).map(r => apple ? {
    id: r?.trackId, name: r?.trackName, artist: r?.artistName, album: r?.collectionName, durationMs: Number(r?.trackTimeMillis),
  } : {
    id: r?.id, name: r?.title, artist: r?.artist?.name, album: r?.album?.title, durationMs: 1000 * Number(r?.duration),
  });
}

async function pageOf(source, query, page) {
  const key = JSON.stringify([source, query, page]);
  const old = cache.get(key);
  if (old && old.until > Date.now()) return old.promise;
  const promise = lookup(source, query, page).then(rows => ({
    items: rows.slice(0, 30).map(row => convert(source, row)).filter(Boolean),
    more: rows.length >= 30,
  }));
  put(cache, key, { until: Date.now() + 300000, promise });
  try { return await promise; }
  catch (error) {
    if (cache.get(key)?.promise === promise) cache.delete(key);
    throw error;
  }
}

export function parseCatalogQuery(raw) {
  const match = /^([a-z]+)\s*[:：]\s*(.*)$/i.exec(raw);
  const prefix = match?.[1].toLowerCase();
  const aliases = { bili: "bilibili", us: "apple", tencent: "qq", yt: "ytmusic" };
  const source = Object.hasOwn(aliases, prefix) ? aliases[prefix] : prefix;
  if (source !== "netease" && !Object.hasOwn(labels, source)) return { query: raw };
  return { source, query: match[2].trim() };
}

export async function catalogSearch(query, source, offset, neteaseSearch) {
  if (source === "netease") return neteaseSearch(offset);
  if (Object.hasOwn(sites, source)) {
    if (offset) return { tracks: [], more: false };
    const id = "gd:" + source + ":" + encodeURIComponent(Array.from(query).slice(0, 180).join(""));
    const name = t("右键前往 {site} 搜索「{query}」", { site: labels[source], query });
    return { tracks: [{ id, name, unavailable: true, artists: [], url: catalogLink(id) }], more: false };
  }
  if (source) {
    const page = await pageOf(source, query, Math.floor(offset / 30) + 1);
    const tracks = page.items.map(x => x.track);
    tracks.forEach(rememberCatalogTrack);
    return { tracks, more: page.more && tracks.length === 30 };
  }
  // The app counts displayed rows in its offset. External results appear only once.
  if (offset > 0) {
    const extra = inserted.get(query) ?? (offset >= 50 && offset % 50 <= 20 ? offset % 50 : 0);
    const result = await neteaseSearch(Math.max(0, offset - extra));
    if (typeof result.total === "number") result.total += extra;
    return result;
  }
  const sources = [];
  if (host.setting?.("gdSearch") === "true") sources.push("joox", "bilibili");
  if (host.setting?.("intlSearch") === "true") sources.push("apple", "jp", "deezer");
  const [local, ...pages] = await Promise.allSettled([neteaseSearch(0), ...sources.map(s => pageOf(s, query, 1))]);
  const result = local.value || { tracks: [], more: false };
  const seen = new Set(result.tracks.map(x => keyOf(x.name, x.artists?.[0]?.name)));
  const extra = [];
  const groups = pages.map(page => {
    const group = [];
    for (const item of page.value?.items || []) {
      if (seen.has(item.key) || seen.has(item.track.id)) continue;
      seen.add(item.key);
      seen.add(item.track.id);
      group.push(item.track);
      if (group.length === 4) break;
    }
    return group;
  });
  for (let i = 0; i < 4; i++) for (const group of groups) if (group[i]) extra.push(group[i]);
  if (!extra.length && local.status === "rejected") throw local.reason;
  if (!result.tracks.length && pages.length && pages.every(p => p.status === "rejected")) throw pages[0].reason;
  put(inserted, query, extra.length);
  extra.forEach(rememberCatalogTrack);
  result.tracks.splice(5, 0, ...extra);
  if (typeof result.total === "number") result.total += extra.length;
  return result;
}

export function catalogMenu() {
  return [
    { id: "open-catalog", title: t("在原平台打开") },
    { id: "copy-catalog", title: t("复制歌曲链接") },
  ];
}
