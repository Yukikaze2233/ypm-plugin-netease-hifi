// Optional Windows companion, launched manually. No background service.
// Only reuse the selected source's active login in memory. Never write storage.
import { createHash, createCipheriv } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { api, setOwnedPlaylistTrack } from "../client.js";
import { localFile, upload, UploadError } from "./flac.mjs";
import { choose } from "./choose-flac.mjs";

const network = globalThis.fetch;
const paths = new Set([
  "/eapi/w/nuser/account/get", "/eapi/user/playlist", "/eapi/v6/playlist/detail",
  "/eapi/cloud/upload/check", "/eapi/nos/token/alloc", "/eapi/upload/cloud/info/v2",
  "/eapi/cloud/pub/v2", "/eapi/v1/cloud/get/byids", "/eapi/playlist/manipulate/tracks",
]);
const readOnly = process.argv.includes("--check");
function session() {
  const file = join(process.env.APPDATA, "YesPlayMusic-go", "plugin-data", "yukikaze.netease-hifi", "storage.json");
  function load() {
    let state;
    try { state = JSON.parse(readFileSync(file, "utf8")); } catch {}
    if (!state?.account?.id || !state.cookies?.MUSIC_U) {
      throw new UploadError("请在 YesPlayMusic 的「网易云音乐 · Hi-Fi 混合源」中登录。");
    }
    return state;
  }
  const { cookies, account, deviceId, sessionEpoch } = load();
  const local = { cookies, deviceId, sessionEpoch };
  const user = String(account.id);
  function check() {
    const current = load();
    if (String(current.account.id) !== user || current.sessionEpoch !== sessionEpoch ||
        current.cookies.MUSIC_U !== cookies.MUSIC_U) {
      throw new UploadError("网易云登录已改变，已停止后续操作。");
    }
  }
  globalThis.host = {
    t: key => key,
    storage: { get: key => local[key], set: (key, value) => { local[key] = value; } },
    crypto: {
      md5: value => createHash("md5").update(value).digest("hex"),
      aesEcbEncrypt: (key, text) => {
        const cipher = createCipheriv("aes-128-ecb", Buffer.from(key), null);
        return Buffer.concat([cipher.update(text), cipher.final()]).toString("hex").toUpperCase();
      },
    },
  };
  // Only client.js sends cookies. Audio uses a separate request with an upload token.
  globalThis.fetch = (url, options) => {
    const u = new URL(url);
    if (u.origin !== "https://interfacepc.music.163.com" || !paths.has(u.pathname) ||
        (readOnly && !["/eapi/w/nuser/account/get", "/eapi/user/playlist"].includes(u.pathname))) {
      throw new UploadError("不支持的网易云接口。");
    }
    check();
    return network(url, { ...options, redirect: "error" });
  };
  return { user, check };
}

const request = (path, data) => api(path, data, { persist:false });
async function destinations(ctx) {
  const choices = [{ label:"仅上传到云盘" }];
  for (let offset = 0; offset < 10000; offset += 1000) {
    const {playlist, more} = await request("/api/user/playlist", {
      uid:ctx.user, limit:1000, offset, includeVideo:false,
    });
    for (const p of playlist || []) {
      if (!Number.isSafeInteger(p.id) || p.id <= 0 || String(p.creator?.userId || p.userId) !== ctx.user ||
          p.subscribed || ![0,5].includes(p.specialType)) continue;
      const label = p.specialType === 5 ? "点红心 · 我喜欢的音乐" : "加入歌单 · " + p.name;
      choices.push({ label, pid:String(p.id), type:p.specialType });
    }
    if (!more || !playlist?.length) break;
  }
  return choices;
}

let stage = "检查登录";
async function run() {
  const ctx = session();
  const { profile } = await request("/api/w/nuser/account/get", {});
  if (String(profile?.userId) !== ctx.user) throw new UploadError("无法确认当前网易云账号。");
  stage = "读取自己的歌单";
  const choices = await destinations(ctx);
  if (readOnly) {
    console.log("登录有效。可选红心", choices.some(x => x.type === 5), "可选个人歌单", choices.some(x => x.type === 0));
    return;
  }
  stage = "选择文件";
  const choice = choose(profile.nickname, choices.map(x => x.label));
  if (!choice) return console.log("已取消，未上传文件。");
  if (!Number.isInteger(choice.index) || !choices[choice.index]) throw new UploadError("歌单选择无效。");
  const target = choices[choice.index];
  ctx.check();
  stage = "读取本地 FLAC";
  const file = await localFile(choice.path);
  console.log("FLAC · %d bit · %s kHz · %s 秒", file.bits, file.rate / 1000, file.duration.toFixed(1));
  const id = await upload(file, {
    request, check:ctx.check, send:network,
    progress: value => { stage = value; console.log(value); },
  });
  console.log("已确认文件在网易云盘中。");
  if (target.pid) {
    stage = "文件已入云盘，正在确认歌单";
    await setOwnedPlaylistTrack(ctx, target.pid, id, true, target.type);
    console.log(target.type === 5 ? "已确认红心。" : "已确认加入所选歌单。");
  }
  console.log("在 YesPlayMusic 里用 cloud: 加歌名搜索。若未更新，右键歌曲清除 Hi-Fi 匹配缓存后再搜。");
}
run().catch(error => {
  process.exitCode = 1;
  const message = error instanceof UploadError ? error.message :
    error.code === "signIn" ? "请重新登录后再试。" :
    error.upstreamCode ? "网易云返回 " + error.upstreamCode + "，请先核对云盘和歌单。" :
    "未能确认操作完成，请检查文件、网络和云盘状态。";
  console.error(stage + " · " + message);
});
