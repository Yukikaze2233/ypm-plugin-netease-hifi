// GD音乐台(music.gdstudio.xyz) · https://music-api.gdstudio.xyz/api.php
import { t } from "./i18n.js";

const ENDPOINT = "https://music-api.gdstudio.xyz/api.php";
// Slow catalog responses can take 14–18 s. Leave headroom for the host's 30 s search deadline.
const CATALOG_TIMEOUT_MS = 22000;
const requests = [];
const pending = new Map();
let blockedUntil = 0;

// Search, the connection probe and playback share one API budget.
async function request(params, timeout) {
  const now = Date.now();
  while (requests.length && requests[0] <= now - 60000) requests.shift();
  if (now < blockedUntil || requests.length >= 10 || requests.at(-5) > now - 10000) {
    throw new Error(t("GD 音乐台请求过于频繁，请稍后再试"));
  }
  requests.push(now);
  const query = new URLSearchParams({ source: "netease", ...params });
  const res = await fetch(`${ENDPOINT}?${query}`, {
    credentials: "omit",
    redirect: "error",
    signal: AbortSignal.timeout(timeout),
  });
  if (!res.ok) {
    if ([429, 503, 521].includes(res.status)) {
      const cooldown = res.status === 429 ? 60000 : 10000;
      blockedUntil = Math.max(blockedUntil, Date.now() + cooldown);
    }
    throw new Error(t("GD 音乐台请求失败（HTTP {status}）", { status: res.status }));
  }
  try {
    return await res.json();
  } catch (_) {
    throw new Error(t("GD 音乐台返回了无法识别的响应"));
  }
}

export async function testGdStudioConnection(timeout) {
  const rows = await request({ types: "search", name: "YPMConnectivityProbe", count: "1", pages: "1" }, timeout);
  if (!Array.isArray(rows)) throw new Error(t("GD 音乐台返回了无法识别的响应"));
  return t("连接成功：{server}", { server: "GD Studio (music.gdstudio.xyz) · NetEase" });
}

export async function searchGdCatalog(source, name, page) {
  if (!["netease", "joox", "bilibili"].includes(source)) return [];
  const rows = await request({ types: "search", source, name, count: "30", pages: String(page) }, CATALOG_TIMEOUT_MS);
  if (!Array.isArray(rows)) throw new Error(t("GD 音乐台返回了无法识别的响应"));
  return rows;
}

function parseStream(data) {
  if (!data || typeof data.url !== "string" || !/^https?:\/\//i.test(data.url) || /[\s\\]/.test(data.url)) return null;
  const url = new URL(data.url);
  // Only accept NetEase's own music hosts. Never send the signed URL to logs.
  if (url.username || url.password || url.port || !/^(?:[a-z0-9-]+\.)*music\.(126\.net|163\.com)$/i.test(url.hostname)) return null;
  const ext = url.pathname.match(/\.([\w]+)$/)?.[1].toLowerCase();
  const br = Number(data.br);
  const tier = br === 740 || br === 999;
  const type = ext || (tier ? "flac" : [128, 192, 320].includes(br) ? "mp3" : "");
  const lossless = type === "flac" || type === "wav";
  if (!lossless && !["mp3", "m4a", "aac"].includes(type)) return null;
  const bytes = Math.round(Number(data.size) * 1024);
  // 740 and 999 denote quality tiers, not measured bit rates.
  const bitRate = !tier && br > 0 && br <= 50000000 ? Math.round(br < 50000 ? br * 1000 : br) : 0;
  return {
    stream: {
      url: data.url.replace(/^http:\/\//i, "https://"),
      type,
      quality: lossless ? (br === 999 ? "hires" : "lossless") : bitRate && bitRate <= 128000 ? "standard" : "high",
      bitRate,
      size: Number.isSafeInteger(bytes) && bytes > 0 ? bytes : 0,
    },
    tier: lossless && tier ? (br === 999 ? "hires" : "lossless") : "",
  };
}

export async function resolveFromGdStudio(songId, cfg, timeout) {
  if (!/^\d+$/.test(songId) || /^0+$/.test(songId)) return null;
  if (cfg.losslessOnly && Number(cfg.gdQuality) <= 320) return null;
  const key = `${songId}:${cfg.gdQuality}`;
  let promise = pending.get(key);
  if (!promise) {
    promise = request({ types: "url", id: songId, br: cfg.gdQuality }, timeout)
      .finally(() => pending.delete(key));
    pending.set(key, promise);
  }
  return parseStream(await promise);
}

// Compare only returned metadata. Requested settings are not evidence of a higher tier.
function describe(type, level, rate) {
  const format = String(type || "").toLowerCase();
  const lossless = ["flac", "wav", "alac", "ape", "aiff"].includes(format);
  const lossy = ["mp3", "aac", "ogg", "opus"].includes(format);
  const kbps = Number(rate) > 0 ? Math.round(Number(rate) / 1000) : 0;
  const tier = lossless && ["hires", "lossless"].includes(level) ? level : "";
  const label = [format.toUpperCase() || "?", tier === "hires" ? "Hi-Res" : "", kbps ? kbps + " kbps" : ""].filter(Boolean).join(" ");
  return { format, lossless, lossy, kbps, tier, label };
}

function compare(gd, net) {
  if (gd.lossless && net.lossy) return ">";
  if (gd.lossy && net.lossless) return "<";
  if (gd.tier && net.tier) return gd.tier === net.tier ? "=" : gd.tier === "hires" ? ">" : "<";
  if (gd.lossy && gd.format === net.format && gd.kbps && net.kbps) {
    return gd.kbps === net.kbps ? "=" : gd.kbps > net.kbps ? ">" : "<";
  }
  return t("无法比较");
}

export function chooseGdStream(hit, official, cfg) {
  const gd = describe(hit.stream.type, hit.tier, hit.stream.bitRate);
  const net = describe(official.type, official.level, official.br);
  const comparison = compare(gd, net);
  const useGd = (!cfg.losslessOnly || gd.lossless) && (cfg.strategy !== "best" || comparison !== "<");
  const name = t("网易云音乐");
  const label = `GD Studio ${gd.label}  ${comparison}  ${name} ${net.label}  →  ${useGd ? "GD" : name}`;
  return { useGd, label };
}
