// External catalog entries are discovery links. Keep their IDs out of NetEase APIs.
import { searchGdCatalog } from "./hifi-gdstudio.js";
import { t } from "./i18n.js";

const cache = new Map();
const inserted = new Map();
const labels = { joox: "JOOX", bilibili: "Bilibili" };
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
  const match = /^gd:(joox|bilibili):(.+)$/.exec(String(id || ""));
  if (!match) return "";
  const [, source, ref] = match;
  if (source === "bilibili" && /^BV[a-zA-Z0-9]{10}$/.test(ref)) return "https://www.bilibili.com/video/" + ref;
  if (source === "joox" && /^[a-zA-Z0-9_+/=-]{1,128}$/.test(ref)) return "https://www.joox.com/hk/single/" + encodeURIComponent(ref);
  return "";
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
      id, name: name + " · " + labels[source], url, artists, unavailable: true, duration: 0,
      album: { id: "", name: clean(row.album) || labels[source], artists },
    },
  };
}

async function pageOf(source, query, page) {
  const key = JSON.stringify([source, query, page]);
  const old = cache.get(key);
  if (old && old.until > Date.now()) return old.promise;
  const promise = searchGdCatalog(source, query, page).then(rows => ({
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
  const match = /^(joox|bili|bilibili|netease)\s*[:：]\s*(.*)$/i.exec(raw);
  const prefix = match?.[1].toLowerCase();
  return { source: prefix === "bili" ? "bilibili" : prefix, query: match ? match[2].trim() : raw };
}

export async function catalogSearch(query, source, offset, neteaseSearch) {
  if (source === "netease") return neteaseSearch(offset);
  if (source) {
    const page = await pageOf(source, query, Math.floor(offset / 30) + 1);
    const tracks = page.items.map(x => x.track);
    return { tracks, more: page.more && tracks.length === 30 };
  }
  // The app counts displayed rows in its offset. External results appear only once.
  if (offset > 0) {
    const extra = inserted.get(query) ?? (offset % 50 <= 8 ? offset % 50 : 0);
    const result = await neteaseSearch(Math.max(0, offset - extra));
    if (typeof result.total === "number") result.total += extra;
    return result;
  }
  const [local, joox, bili] = await Promise.allSettled([
    neteaseSearch(0), pageOf("joox", query, 1), pageOf("bilibili", query, 1),
  ]);
  const result = local.value || { tracks: [], more: false };
  const seen = new Set(result.tracks.map(x => keyOf(x.name, x.artists?.[0]?.name)));
  const extra = [];
  for (const page of [joox, bili]) {
    let count = 0;
    for (const item of page.value?.items || []) {
      if (seen.has(item.key) || seen.has(item.track.id)) continue;
      seen.add(item.key);
      seen.add(item.track.id);
      extra.push(item.track);
      if (++count === 4) break;
    }
  }
  if (!extra.length && local.status === "rejected") throw local.reason;
  if (!result.tracks.length && !extra.length && joox.status === "rejected" && bili.status === "rejected") throw joox.reason;
  put(inserted, query, extra.length);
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
