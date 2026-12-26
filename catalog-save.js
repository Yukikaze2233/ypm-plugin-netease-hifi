// Save external discoveries using a verified NetEase or personal cloud ID.
import { api, fail, hasSession, id, requireAccount } from "./client.js";
import { catalogLink, catalogTitle, catalogTrack, isCatalogSong, rememberCatalogTrack } from "./catalog.js";
import { t } from "./i18n.js";
import { foldHan } from "./catalog-han.js";
import { cloudTrack } from "./models.js";

const valid = value => /^[1-9]\d*$/.test(String(value ?? ""));
const norm = value => foldHan(String(value || "").normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim());
const account = () => hasSession() ? String(host.storage.get("account")?.id || "") : "";
const epoch = () => String(host.storage.get("sessionEpoch") || 0);
let selection = null;

export function saveContext() {
  const user = String(requireAccount().id);
  const generation = epoch();
  return {
    user,
    generation,
    check() {
      if (user !== account() || generation !== epoch()) fail("signIn", "请先登录网易云音乐");
    },
  };
}

function read(user) {
  const data = host.storage.get("catalogLinks." + user);
  return { links: { ...data?.links }, pending: { ...data?.pending } };
}

function persist(ctx, data) {
  ctx.check();
  host.storage.set("catalogLinks." + ctx.user, data);
  try { host.cache?.invalidate?.(["browse/pending", "search"]); } catch (_) {}
}

export function linkedIds(ids) {
  const links = ids.some(isCatalogSong) && account() ? read(account()).links : {};
  return ids.map(x => valid(links[x]) ? String(links[x]) : String(x));
}

function savePending(ctx, track) {
  const data = read(ctx.user);
  if (!data.pending[track.id] && Object.keys(data.pending).length >= 250) fail("failed", "待匹配列表已满，请先移除部分记录");
  data.pending[track.id] = {
    id: track.id, name: track.name, duration: track.duration || 0, unavailable: true,
    artists: (track.artists || []).slice(0, 12).map(a => ({ id: "", name: a.name })),
    album: { id: "", name: track.album?.name || "" },
    url: catalogLink(track.id),
  };
  persist(ctx, data);
}

export function pendingPage() {
  const ctx = saveContext();
  const tracks = Object.values(read(ctx.user).pending).filter(x => isCatalogSong(x.id)).reverse();
  tracks.forEach(rememberCatalogTrack);
  const title = t("待匹配");
  return { title, sections: [{ title: t("仅保存在本机。关联后请再次点红心或加入歌单。"), tracks, empty: t("暂无待匹配歌曲") }] };
}

// Never choose a cover, a live edit or a same-name recording by title alone.
// Compare full titles (including version tags), artists and available metadata.
function uniqueMatch(track, candidates) {
  const title = norm(catalogTitle(track));
  const artists = new Set((track.artists || []).map(a => norm(a.name)).filter(Boolean));
  if (!title || !artists.size) return "";
  const ids = new Set();
  for (const row of candidates) {
    if (!valid(row.id) || norm(row.name) !== title) continue;
    const names = new Set(row.artists.map(norm).filter(Boolean));
    if (artists.size !== names.size || ![...artists].every(a => names.has(a))) continue;
    const timed = track.duration > 0 && row.duration > 0;
    if (timed && Math.abs(track.duration - row.duration) > 3000) continue;
    const album = norm(track.album?.name);
    const other = norm(row.album);
    if (album && other && album !== other) continue;
    if (!timed && !(album && other)) continue;
    ids.add(String(row.id));
  }
  return ids.size === 1 ? [...ids][0] : "";
}

function metadata(song, cloud) {
  const names = (song.ar || song.artists || []).map(a => a.name).filter(Boolean);
  return {
    id: cloud?.songId || song.id,
    name: cloud?.songName || song.name,
    artists: cloud?.artist && names.length <= 1 ? [cloud.artist] : names.length ? names : [cloud?.artist],
    album: cloud?.album || song.al?.name || song.album?.name,
    duration: Number(song.dt || song.duration || 0),
  };
}

async function lookup(ctx, track) {
  ctx.check();
  if (!track.artists?.[0]?.name) return "";
  const term = [catalogTitle(track), track.artists[0].name].join(" ");
  const response = await api("/api/cloudsearch/pc", { s: term, type: 1, limit: 50, offset: 0, total: true }, { timeoutMs: 5000 });
  ctx.check();
  const songs = Array.isArray(response.result?.songs) ? response.result.songs : [];
  const found = uniqueMatch(track, songs.filter(Boolean).map(s => metadata(s)));
  if (found) return found;
  const library = await readCloudIndex(ctx);
  const match = library ? uniqueMatch(track, library.titles.get(norm(catalogTitle(track))) || []) : "";
  if (match) markCloud(ctx, new Set([match]));
  return match;
}

let listing;
export function clearCloudIndex() {
  listing = null;
}

function cloudKey(user) {
  return "catalogCloudIds." + user;
}

// Local, account-specific descriptions for otherwise untagged personal files.
// No stream URLs or credentials are read from the sidecar. The cloud ID is
// always authoritative for playback, likes and playlist writes.
function localLabels(user) {
  try {
    const raw = host.files?.readText?.("cloud-labels-" + user + ".json");
    if (raw) return JSON.parse(raw) || {};
  } catch (_) { /* Missing or malformed labels do not block the cloud. */ }
  return {};
}

export function cloudLyricId(value) {
  if (!inMyCloud(value)) return "";
  const id = host.storage.get("cloudLyrics." + account())?.[value];
  return valid(id) ? String(id) : "";
}

export function inMyCloud(value) {
  const user = account();
  if (!user || !valid(value)) return false;
  const ids = host.storage.get(cloudKey(user));
  return Array.isArray(ids) && ids.includes(String(value));
}

async function readCloudIndex(ctx) {
  const key = ctx.user + ":" + ctx.generation;
  if (!listing || listing.key !== key || listing.until <= Date.now()) {
    listing = { key, until: Date.now() + 300000, promise: loadCloudIndex(ctx) };
  }
  const current = listing;
  try {
    const index = await current.promise;
    ctx.check();
    if (!index && listing === current) clearCloudIndex();
    return index;
  } catch (error) {
    if (listing === current) clearCloudIndex();
    throw error;
  }
}

// Only metadata leaves the user's cloud. Keep a small index in the plugin VM,
// not a copy of the full cloud response or any file contents.
async function loadCloudIndex(ctx) {
  const titles = new Map(), byId = new Map();
  const labels = localLabels(ctx.user);
  const lyricIds = {};
  const deadline = Date.now() + 9000;
  let offset = 0, expected;
  for (let page = 0; page < 10; page++) {
    ctx.check();
    const timeoutMs = deadline - Date.now();
    if (timeoutMs <= 0) return null;
    const res = await api("/api/v1/cloud/get", { limit: 500, offset }, { timeoutMs, persist: false });
    ctx.check();
    if (!Array.isArray(res.data)) fail("failed", "网易云返回了无法识别的响应，请稍后重试");
    if (res.count != null) {
      if (expected !== undefined && expected !== Number(res.count)) return null;
      expected = Number(res.count);
    }
    for (const file of res.data) {
      const song = file.simpleSong || {};
      const row = metadata(song, file);
      if (!valid(row.id) || !row.name) continue;
      row.id = String(row.id);
      row.flac = /\.flac$/i.test(file.fileName || "");
      row.artistRefs = (song.ar || song.artists || []).map(a => ({ id: a.id, name: a.name }));
      const album = song.al || song.album || {};
      row.albumId = album.id;
      row.cover = [file.cover, album.picUrl, album.blurPicUrl].find(x => typeof x === "string" && /^https?:\/\//i.test(x));
      const label = labels[row.id];
      if (label && label.original === row.name && row.duration > 0 &&
          Math.abs(row.duration - label.duration) <= 1500 && !row.artists.some(Boolean) &&
          typeof label.name === "string" && label.name && Array.isArray(label.artists) &&
          label.artists.length && label.artists.every(a => typeof a.name === "string" && a.name)) {
        row.name = label.name;
        // Search aliases never affect the version-specific key used for likes.
        if (typeof label.searchTitle === "string") row.searchTitle = norm(label.searchTitle);
        row.artistRefs = label.artists.map(a => ({ id: valid(a.id) ? a.id : "", name: a.name }));
        row.artists = row.artistRefs.map(a => a.name);
        row.album = row.album || label.album;
        if (valid(label.albumId)) row.albumId = label.albumId;
        if (/^https:\/\/p\d+[a-z]?\.music\.126\.net\//i.test(label.cover)) row.cover = label.cover;
        if (valid(label.lyricId)) lyricIds[row.id] = String(label.lyricId);
      }
      const title = norm(row.name);
      if (!titles.has(title)) titles.set(title, []);
      titles.get(title).push(row);
      byId.set(row.id, row);
    }
    offset += res.data.length;
    const more = res.hasMore == null ? expected > offset : res.hasMore === true || res.hasMore === 1;
    if (!more) {
      if (expected > offset) return null;
      const key = "cloudLyrics." + ctx.user;
      if (JSON.stringify(host.storage.get(key) || {}) !== JSON.stringify(lyricIds)) host.storage.set(key, lyricIds);
      return { titles, byId };
    }
    if (!res.data.length) break;
  }
  return null;
}

export function markCloud(ctx, matched) {
  if (!matched.size) return;
  ctx.check();
  const known = host.storage.get(cloudKey(ctx.user)) || [];
  const ids = new Set([...known, ...matched]);
  if (known.length !== ids.size) host.storage.set(cloudKey(ctx.user), [...ids].slice(-5000));
}

function fromCloud(row, track) {
  const ar = row.artistRefs.some(a => a.name) ? row.artistRefs : row.artists.filter(Boolean).map(name => ({ name }));
  const name = row.album || track?.album?.name;
  const result = cloudTrack({
    songId: row.id, songName: row.name, album: name,
    cover: row.cover || track?.album?.imageUrl,
    simpleSong: { ar, al: { id: row.albumId }, dt: row.duration || track?.duration },
  });
  if (!valid(row.albumId)) result.album.id = row.album ? "my-cloud:" + row.id : "";
  return result;
}

export async function myCloudAlbum(value) {
  const ctx = saveContext();
  const library = await readCloudIndex(ctx);
  const row = library?.byId.get(value.slice("my-cloud:".length));
  if (!row?.album || !row.artists.some(Boolean)) fail("unavailable", "请先关联网易云歌曲");
  const artistKey = x => x.artists.map(norm).sort().join("\n");
  const album = fromCloud(row).album;
  const tracks = [];
  for (const item of library.byId.values()) {
    if (norm(item.album) === norm(row.album) && artistKey(item) === artistKey(row)) {
      tracks.push({ ...fromCloud(item), album });
    }
  }
  markCloud(ctx, new Set(tracks.map(x => x.id)));
  album.trackCount = tracks.length;
  return { album, tracks };
}

function cloudHits(library, query, exact) {
  const term = norm(query);
  const matches = [];
  for (const row of library.byId.values()) {
    const title = norm(row.name);
    const artists = row.artists.map(norm);
    const base = title.replace(/\s*\(feat\.?\s+[^)]+\)$/i, "").replace(/^《([^》]+)》.*$/, "$1");
    const full = artists.some(artist => [title, base, row.searchTitle].filter(Boolean).some(name =>
      term === name + " " + artist || term === artist + " " + name));
    const score = full ? 5 : term === title ? 4 : term === base || term === row.searchTitle ? 3 : artists.includes(term) ? 2 : 0;
    if (!score && (exact || ![title, ...artists, norm(row.album)].some(value => value.includes(term)))) continue;
    matches.push({ row, score });
  }
  // Break relevance ties by file format without merging editions or changing IDs.
  matches.sort((a,b) => b.score - a.score || Number(b.row.flac) - Number(a.row.flac));
  return matches.map(x => x.row);
}

export async function searchCloud(query, offset) {
  const ctx = saveContext();
  const library = await readCloudIndex(ctx);
  if (!library) fail("failed", "目录暂不可用");
  const rows = cloudHits(library, query, false);
  const tracks = rows.slice(offset, offset + 50).map(row => fromCloud(row));
  markCloud(ctx, new Set(tracks.map(x => x.id)));
  return { tracks, total: rows.length, more: rows.length > offset + tracks.length };
}

// Start the personal lookup alongside the submitted public catalog queries.
// No cloud file, account data or extra search terms are sent to those catalogs.
export async function matchCloudResults(query, source, offset, search) {
  if (!account()) return search();
  const ctx = saveContext();
  const index = readCloudIndex(ctx).catch(() => null);
  const own = !offset && (!source || source === "gd") ? index.then(library =>
    library ? cloudHits(library, query, true).slice(0, 10).map(row => ({
      ...fromCloud(row), searchAlias: row.searchTitle,
    })) : []) : undefined;
  const [result, library] = await Promise.all([search(own), index]);
  ctx.check();
  if (!library || !result.tracks?.length) return result;
  const links = read(ctx.user).links;
  const matched = new Set();
  const used = new Set(result.tracks.filter(x => valid(x.id)).map(x => x.id));
  const tracks = result.tracks.map(track => {
    if (library.byId.has(track.id)) {
      matched.add(track.id);
      return fromCloud(library.byId.get(track.id), track);
    }
    if (!isCatalogSong(track.id)) return track;
    const candidates = library.titles.get(norm(catalogTitle(track))) || [];
    const target = links[track.id] || uniqueMatch(track, candidates);
    const row = library.byId.get(target);
    if (!row || used.has(row.id)) return track;
    used.add(row.id);
    matched.add(row.id);
    return fromCloud(row, track);
  });
  markCloud(ctx, matched);
  return { ...result, tracks };
}

export async function prepareTracks(ctx, values, adding) {
  const pairs = new Map();
  for (const value of new Set(values.map(String))) {
    if (!catalogLink(value)) { pairs.set(value, id(value)); continue; }
    if (!isCatalogSong(value)) fail("unsupported", "搜索入口不能加入歌单");
    const data = read(ctx.user);
    let target = data.links[value];
    if (!valid(target)) {
      if (!adding) fail("unavailable", "请先关联网易云歌曲");
      const track = catalogTrack(value) || data.pending[value];
      if (!track) fail("unavailable", "请右键该歌曲后重试");
      target = await lookup(ctx, track);
      if (!target) {
        savePending(ctx, track);
        fail("unavailable", "未同步到网易云，已存入本机「待匹配」。可手动关联曲库或云盘歌曲。");
      }
    }
    pairs.set(value, id(target));
  }
  ctx.check();
  return pairs;
}

export function savedTracks(ctx, pairs) {
  ctx.check();
  const data = read(ctx.user);
  let changed = false;
  for (const [key, target] of pairs) {
    if (!isCatalogSong(key)) continue;
    data.links[key] = target;
    delete data.pending[key];
    changed = true;
  }
  if (changed) persist(ctx, data);
}

function selected() {
  if (!selection || selection.until < Date.now() || selection.user !== account() || selection.generation !== epoch()) return null;
  return selection.track;
}

export function saveMenu(track) {
  if (!account()) return [];
  if (isCatalogSong(track?.id)) {
    rememberCatalogTrack(track);
    const data = read(account());
    const items = [{ id: "link-start", title: t("手动关联网易云歌曲") }];
    if (data.pending[track.id]) items.push({ id: "pending-remove", title: t("从待匹配移除") });
    if (data.links[track.id]) items.push({ id: "link-remove", title: t("解除本机关联") });
    return items;
  }
  const active = selected();
  return active && valid(track?.id)
    ? [{ id: "link-finish", title: t("关联到「{name}」", { name: catalogTitle(active) }) }]
    : [];
}

export async function saveAction(action, track) {
  const ctx = saveContext();
  if (action === "link-finish") {
    const active = selected();
    if (!active || !valid(track?.id)) fail("unavailable", "请先关联网易云歌曲");
    const describe = x => [x.name, x.artists?.map(a => a.name).join(", "), x.album?.name].filter(Boolean).join(" · ");
    const ok = await host.ui.dialog({
      title: t("手动关联网易云歌曲"),
      message: describe(active) + "\n→ " + describe(track) + "\n" + t("仅保存在本机。关联后请再次点红心或加入歌单。"),
    });
    ctx.check();
    if (!ok || selected() !== active) return {};
    const data = read(ctx.user);
    data.links[active.id] = id(track.id);
    persist(ctx, data);
    selection = null;
    return { toast: t("已关联，请再次点红心或加入歌单") };
  }
  if (!isCatalogSong(track?.id)) fail("unavailable", "无效的网易云资源编号");
  if (action === "link-start") {
    rememberCatalogTrack(track);
    savePending(ctx, track);
    selection = { ...ctx, track, until: Date.now() + 600000 };
    return { toast: t("请在 10 分钟内右键网易云或「我的云盘」里的对应歌曲，选择关联") };
  }
  const data = read(ctx.user);
  if (action === "pending-remove") delete data.pending[track.id];
  else if (action === "link-remove") delete data.links[track.id];
  else fail("unsupported", "未知菜单操作");
  if (selection?.track.id === track.id) selection = null;
  persist(ctx, data);
  return { toast: t("仅更新了本机记录") };
}
