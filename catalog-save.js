// Save external discoveries using a verified NetEase or personal cloud ID.
import { api, fail, hasSession, id, requireAccount } from "./client.js";
import { catalogLink, catalogTitle, catalogTrack, isCatalogSong, rememberCatalogTrack } from "./catalog.js";
import { t } from "./i18n.js";

const valid = value => /^[1-9]\d*$/.test(String(value ?? ""));
const norm = value => String(value || "").normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();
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
    artists: names.length ? names : [cloud?.artist],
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
  // Read cloud metadata only. Never download, upload or share the user's audio.
  const files = [];
  const deadline = Date.now() + 9000;
  for (let page = 0; page < 10; page++) {
    const timeoutMs = deadline - Date.now();
    if (timeoutMs <= 0) break;
    const res = await api("/api/v1/cloud/get", { limit: 500, offset: files.length }, { timeoutMs });
    ctx.check();
    if (!Array.isArray(res.data)) fail("failed", "网易云返回了无法识别的响应，请稍后重试");
    for (const x of res.data) files.push(metadata(x.simpleSong || {}, x));
    const more = res.hasMore == null ? Number(res.count) > files.length : res.hasMore === true || res.hasMore === 1;
    if (!more) return uniqueMatch(track, files);
    if (!res.data.length) break;
  }
  return ""; // Incomplete list: allow manual association instead of guessing.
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
