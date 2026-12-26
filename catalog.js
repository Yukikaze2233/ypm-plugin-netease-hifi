// External catalog entries are discovery links. Keep their IDs out of NetEase APIs.
import { searchGdCatalog } from "./hifi-gdstudio.js";
import { foldHan } from "./catalog-han.js";
import { t } from "./i18n.js";

const cache = new Map();
const searches = new Map();
const tracksById = new Map();
const gdSources = { joox: "joox", bilibili: "bilibili", gdn: "netease" };
const labels = {
  gdn: "GD NetEase",
  joox: "JOOX", bilibili: "Bilibili", apple: "Apple Music US", jp: "Apple Music JP",
  hk: "Apple Music HK", tw: "Apple Music TW", deezer: "Deezer", qq: "QQ Music", kuwo: "Kuwo", spotify: "Spotify",
  ytmusic: "YouTube Music", qobuz: "Qobuz", tidal: "TIDAL",
};
const regions = { apple: "us", jp: "jp", hk: "hk", tw: "tw" };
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
const normalized = value => foldHan(String(value || "").normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim());
const keyOf = (name, artist) => [name, artist].map(normalized).join("\n");

export function clearCatalogCache() {
  cache.clear();
  searches.clear();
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
  if (source === "gdn" && /^[1-9]\d{0,17}$/.test(ref)) return "https://music.163.com/song?id=" + ref;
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
  if (!row || row.source && row.source !== (gdSources[source] || source)) return null;
  const id = "gd:" + source + ":" + String(row.id ?? "");
  const url = catalogLink(id);
  const clean = x => typeof x === "string" ? x.replace(/<[^>]*>/g, "").replace(/&amp;/g, "&").trim().slice(0, 300) : "";
  const name = clean(row.name);
  if (!url || !name) return null;
  const names = (Array.isArray(row.artist) ? row.artist : [row.artist]).map(clean).filter(Boolean);
  const artists = names.slice(0, 12).map(name => ({ id: "", name }));
  const album = { id: "", name: clean(row.album) || labels[source], artists };
  // Only pass direct artwork from the provider's image CDN to the host.
  const cover = source === "deezer" ? /^https:\/\/cdn-images\.dzcdn\.net\/images\/cover\//i
    : Object.hasOwn(regions, source) ? /^https:\/\/is\d+(-ssl)?\.mzstatic\.com\/image\//i : null;
  if (cover && typeof row.cover === "string" && cover.test(row.cover) && row.cover.length <= 1024) album.imageUrl = row.cover;
  const duration = Number.isSafeInteger(row.durationMs) && row.durationMs > 0 ? row.durationMs : 0;
  return {
    key: keyOf(name, names[0]),
    // Storefronts may localize the artist name of the same Apple track.
    identity: Object.hasOwn(regions, source) ? "apple:" + row.id : id,
    track: {
      id, name: name + " · " + labels[source], url, artists, unavailable: true, duration, album,
    },
  };
}

async function lookup(source, query, page) {
  if (Object.hasOwn(gdSources, source)) return searchGdCatalog(gdSources[source], query, page);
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
    ? "https://itunes.apple.com/search?" + new URLSearchParams({ term: query, entity: "song", country: regions[source].toUpperCase(), limit: "200" })
    : "https://api.deezer.com/search/track?" + new URLSearchParams({ q: query, limit: "30", index: offset });
  const res = await fetch(url, { credentials: "omit", redirect: "error", signal: AbortSignal.timeout(4500) });
  if (!res.ok) throw new Error(labels[source] + " HTTP " + res.status);
  const data = await res.json();
  const rows = apple ? data?.results : data?.data;
  if (!Array.isArray(rows)) throw new Error(t("目录暂不可用"));
  // Keep only descriptive fields. Never retain provider preview or audio URLs.
  return rows.slice(0, apple ? 200 : 30).map(r => apple ? {
    id: r?.trackId, name: r?.trackName, artist: r?.artistName, album: r?.collectionName, durationMs: Number(r?.trackTimeMillis), cover: r?.artworkUrl100,
  } : {
    id: r?.id, name: r?.title, artist: r?.artist?.name, album: r?.album?.title, durationMs: 1000 * Number(r?.duration), cover: r?.album?.cover_small,
  });
}

async function pageOf(source, query, page) {
  // The Apple search endpoint can ignore offset. Slice one snapshot locally.
  const apple = Object.hasOwn(regions, source);
  const key = JSON.stringify([source, query, apple ? 1 : page]);
  let entry = cache.get(key);
  if (!entry || entry.until <= Date.now()) {
    const promise = lookup(source, query, page).then(rows => ({
      items: rows.slice(0, apple ? 200 : 30).map(row => convert(source, row)).filter(Boolean),
      more: rows.length >= 30,
    }));
    entry = { until: Date.now() + 300000, promise };
    put(cache, key, entry);
  }
  const { promise } = entry;
  try {
    const result = await promise;
    if (!apple) return result;
    const end = page * 30;
    return { items: result.items.slice(end - 30, end), more: result.items.length > end };
  } catch (error) {
    if (cache.get(key)?.promise === promise) cache.delete(key);
    throw error;
  }
}

export function parseCatalogQuery(raw) {
  const match = /^([a-z]+)\s*[:：]\s*(.*)$/i.exec(raw);
  const prefix = match?.[1].toLowerCase();
  const aliases = { bili: "bilibili", us: "apple", tencent: "qq", yt: "ytmusic" };
  const source = Object.hasOwn(aliases, prefix) ? aliases[prefix] : prefix;
  if (!["netease", "ext", "gd", "cloud"].includes(source) && !Object.hasOwn(labels, source)) return { query: raw };
  return { source, query: match[2].trim() };
}

export async function catalogSearch(query, source, offset, neteaseSearch, ownHits) {
  if (source === "netease") return neteaseSearch(offset);
  if (Object.hasOwn(sites, source)) {
    if (offset) return { tracks: [], more: false };
    const id = "gd:" + source + ":" + encodeURIComponent(Array.from(query).slice(0, 180).join(""));
    const name = t("右键前往 {site} 搜索「{query}」", { site: labels[source], query });
    return { tracks: [{ id, name, unavailable: true, artists: [], url: catalogLink(id) }], more: false };
  }
  if (source && source !== "ext" && source !== "gd") {
    const page = await pageOf(source, query, Math.floor(offset / 30) + 1);
    const tracks = page.items.map(x => x.track);
    tracks.forEach(rememberCatalogTrack);
    return { tracks, more: page.more && tracks.length === 30 };
  }

  const externalOnly = source === "ext" || source === "gd";
  const gd = externalOnly || host.setting?.("gdSearch") === "true";
  const intl = source === "ext" || (!source && host.setting?.("intlSearch") === "true");
  const sources = [];
  if (gd) sources.push("joox");
  if (intl) {
    if (/[\u3400-\u9fff]/.test(query)) sources.push("hk", "tw");
    sources.push("apple", "jp", "deezer");
  }
  if (gd) sources.push("bilibili");
  if (gd && source !== "ext") sources.push("gdn");

  // YesPlayMusic passes the displayed row count. Keep it separate from every
  // provider's cursor, including when NetEase returns no results at all.
  const key = JSON.stringify([host.storage.get("sessionEpoch"), query, source, sources]);
  let run = searches.get(key);
  if (run?.lastOffset === offset && (offset || run.busy)) return run.last;
  if (!offset) {
    run = {
      offset: 0, extraCount: 0, gdOnly: source === "gd",
      netOffset: externalOnly ? null : 0, netTotal: externalOnly ? 0 : undefined,
      pages: new Map(sources.map(s => [s, 1])), pending: [], seen: new Set(), identities: new Set(),
    };
  }
  if (!run || run.offset !== offset || run.busy) throw new Error(t("搜索结果已过期，请重新搜索"));
  put(searches, key, run);
  run.lastOffset = offset;
  run.busy = true;
  run.last = mixedPage(run, query, neteaseSearch, ownHits).catch(error => {
    run.lastOffset = null;
    throw error;
  }).finally(() => { run.busy = false; });
  return run.last;
}

const EXTRA_PAGE = 30;

function rank(query, title, artist) {
  if (title + " " + artist === query || artist + " " + title === query) return 4;
  // A track named after a musician should not displace the musician's own songs.
  if (artist === query) return 3;
  if (title === query) return 2;
  if (title.includes(query)) return 1;
  return 0;
}

function collect(run, query, sources, pages) {
  const rows = [];
  for (let i = 0; i < sources.length; i++) {
    const [source, page] = sources[i];
    const result = pages[i].value;
    run.pages.delete(source);
    if (!result) continue;
    // Some catalogs ignore their page parameter. Do not loop on a repeated page.
    if (result.more && result.items.some(x => !run.identities.has(x.identity))) run.pages.set(source, page + 1);
    result.items.forEach((item, index) => {
      const [title, artist] = item.key.split("\n");
      rows.push({ item, score: rank(query, title, artist), index, i });
    });
  }
  // At equal relevance, alternate providers in their own order.
  rows.sort((a, b) => b.score - a.score || a.index - b.index || a.i - b.i);
  for (const { item } of rows) {
    if (run.identities.has(item.identity)) continue;
    run.identities.add(item.identity);
    if (run.seen.has(item.key)) continue;
    run.seen.add(item.key);
    run.pending.push(item);
  }
}

function interleave(local, extra, query, cloudFirst, keepPair = false) {
  // The All tab renders five rows. Give two of them to discoveries when
  // available, moving an exact title ahead of a weaker first NetEase hit.
  const tracks = [];
  let a = 0, b = 0;
  const best = extra.length ? rank(query, ...extra[0].key.split("\n")) : 0;
  const exact = !cloudFirst && local.length && (best === 2 || best === 4) &&
    rank(query, normalized(local[0].name), normalized(local[0].artists?.[0]?.name)) < best;
  while (a < local.length || b < extra.length) {
    const slot = b === 0 ? (keepPair ? 2 : exact ? 0 : 1) : 3 * b;
    if (b < extra.length && (a === local.length || tracks.length >= slot)) tracks.push(extra[b++].track);
    else tracks.push(local[a++]);
  }
  return tracks;
}

async function mixedPage(run, query, neteaseSearch, ownHits) {
  const term = normalized(query);
  // Consume buffered candidates before requesting another batch from providers.
  const sources = run.pending.length ? [] : [...run.pages];
  const [local, personal, ...pages] = await Promise.allSettled([
    run.netOffset === null ? null : neteaseSearch(run.netOffset),
    ownHits,
    ...sources.map(([s, page]) => pageOf(s, query, page)),
  ]);
  const tracksFromNetEase = local.value?.tracks || [];
  const nativeIds = new Set(tracksFromNetEase.map(x => x.id));
  const cloud = (personal.value || []).filter(x => !nativeIds.has(x.id));
  // Keep a native exact hit ahead of the same artist's alternate edition.
  // The alias is only for discovery and never substitutes a playback ID.
  const lead = tracksFromNetEase[0];
  const keepPair = Boolean(lead && cloud[0]?.searchAlias === term && normalized(lead.name) === term &&
    lead.artists?.some(a => a.name && cloud[0].artists?.some(b => normalized(b.name) === normalized(a.name))));
  const net = keepPair ? [lead, ...cloud, ...tracksFromNetEase.slice(1)] : cloud.concat(tracksFromNetEase);
  const hasExternal = run.pending.length || pages.some(p => p.value?.items.length);
  if (!net.length && !hasExternal && local.status === "rejected") throw local.reason;
  if (!net.length && pages.length && pages.every(p => p.status === "rejected")) throw pages[0].reason;
  if (run.gdOnly) {
    const missing = sources.filter((_, i) => pages[i].status === "rejected").map(([s]) => labels[s]);
    if (missing.length) host.ui?.toast?.(t("GD 部分目录暂不可用（{sources}）", { sources: missing.join(", ") }));
  }

  if (local.value) {
    run.netOffset = local.value.more && tracksFromNetEase.length ? run.netOffset + tracksFromNetEase.length : null;
    if (typeof local.value.total === "number") run.netTotal = local.value.total;
  } else if (!run.offset) {
    run.netOffset = null;
  }
  // Prefer playable NetEase hits even when their external counterparts are already buffered.
  const keys = new Set(net.filter(x => !x.unavailable).map(x => keyOf(x.name, x.artists?.[0]?.name)));
  for (const track of net) run.identities.add("gd:gdn:" + track.id);
  for (const key of keys) run.seen.add(key);
  if (net.length) {
    const ids = new Set(net.map(track => "gd:gdn:" + track.id));
    run.pending = run.pending.filter(item => !keys.has(item.key) && !ids.has(item.identity));
  }
  collect(run, term, sources, pages);
  const extra = run.pending.splice(0, EXTRA_PAGE);
  for (const item of extra) rememberCatalogTrack(item.track);
  // A verified personal copy takes precedence over an unrelated exact title.
  const tracks = interleave(net, extra, term, cloud.length > 0, keepPair);
  run.offset += tracks.length;
  run.extraCount += extra.length + cloud.length;
  const open = run.pages.size > 0 || run.pending.length > 0;
  const more = tracks.length > 0 && (open || run.netOffset !== null);
  // The host keeps the first page's total forever. While external providers
  // can still return more songs, omit it so the host counts loaded rows.
  if (open || run.netTotal === undefined) return { tracks, more };
  const total = run.netTotal + run.extraCount;
  return { tracks, more, total };
}

export function catalogMenu() {
  return [
    { id: "open-catalog", title: t("在原平台打开") },
    { id: "copy-catalog", title: t("复制歌曲链接") },
  ];
}
