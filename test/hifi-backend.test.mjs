// 私有 Hi-Fi 无损后端匹配、降级回退、变灰曲目行为与连接测试的单元测试。
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import test from "node:test";

const json = (x) => JSON.parse(JSON.stringify(x));
const root = fileURLToPath(new URL("../", import.meta.url));

async function runtime(initialSettings = {}) {
  const store = new Map();
  const requests = [];
  const toasts = [];
  let payload = null;
  const env = {
    settings: { ...initialSettings },
    reply: null,
  };
  const context = vm.createContext({
    URL,
    URLSearchParams,
    TextEncoder,
    AbortSignal,
    console: { log: () => {}, info: () => {}, warn: () => {}, error: () => {}, debug: () => {} },
    setTimeout: (fn, ms) => setTimeout(fn, Math.min(ms, 1)),
    host: {
      setting: (key) => env.settings[key] ?? "",
      t: (message) => message,
      storage: {
        get: (key) => store.get(key),
        set: (key, value) => store.set(key, value),
        remove: (key) => store.delete(key),
      },
      crypto: {
        md5: (text) => crypto.createHash("md5").update(String(text)).digest("hex"),
        aesEcbEncrypt: (_, text) => {
          payload = JSON.parse(text.split("-36cd479b6b5-")[1]);
          return "fixture";
        },
      },
      signInPrompt: () => {},
      ui: { toast: (msg) => toasts.push(msg) },
    },
    fetch: async (url, init = {}) => {
      const snap = payload;
      requests.push({ url: String(url), init, payload: snap });
      if (!env.reply) {
        return { ok: true, status: 200, headers: { getSetCookie: () => [] }, json: async () => ({ code: 200 }) };
      }
      const res = await env.reply(String(url), init, snap);
      if (res instanceof Error) throw res;
      const status = res?.__status ?? 200;
      const body = res?.__body !== undefined ? res.__body : res;
      return {
        ok: status >= 200 && status < 300,
        status,
        headers: { getSetCookie: () => [] },
        json: async () => body,
      };
    },
  });
  const modules = new Map();
  function load(file) {
    if (modules.has(file)) return modules.get(file);
    assert.ok(!path.relative(root, file).startsWith(".."));
    const mod = new vm.SourceTextModule(readFileSync(file, "utf8"), { context, identifier: file });
    modules.set(file, mod);
    return mod;
  }
  const main = load(path.join(root, "index.js"));
  await main.link((specifier, ref) => load(path.resolve(path.dirname(ref.identifier), specifier)));
  await main.evaluate();
  return {
    env,
    store,
    requests,
    toasts,
    plugin: main.namespace,
    models: modules.get(path.join(root, "models.js")).namespace,
    hifi: modules.get(path.join(root, "hifi-backend.js")).namespace,
  };
}

test("评分算法优先选择 Hi-Res 无损并拦截 Live/伴奏/时长不符的误配", async () => {
  const { hifi } = await runtime();
  const target = {
    name: "サクラ・ホライズン",
    artists: ["坂上なち"],
    album: "Sakura Horizon",
    duration: 245000,
  };
  const candidates = [
    { id: "mp3", title: "サクラ・ホライズン", artists: ["坂上なち"], album: "Sakura Horizon", duration: 245000, suffix: "mp3", bitRateKbps: 320 },
    { id: "inst", title: "サクラ・ホライズン (Instrumental)", artists: ["坂上なち"], album: "Sakura Horizon", duration: 245000, suffix: "flac", bitDepth: 24, samplingRate: 96000 },
    { id: "tv", title: "サクラ・ホライズン (TV Size)", artists: ["坂上なち"], album: "Sakura Horizon", duration: 90000, suffix: "flac", bitDepth: 24, samplingRate: 96000 },
    { id: "cd", title: "サクラ・ホライズン", artists: ["坂上なち"], album: "Sakura Horizon", duration: 245500, suffix: "flac", bitDepth: 16, samplingRate: 44100 },
    { id: "hires", title: "サクラ・ホライズン", artists: ["坂上なち"], album: "Sakura Horizon", duration: 245200, suffix: "flac", bitDepth: 24, samplingRate: 96000 },
  ];

  const picked = hifi.pickBestCandidate(target, candidates, { losslessOnly: true });
  assert.equal(picked.candidate.id, "hires");
  assert.equal(picked.scored.hiRes, true);

  // 仅当目标就是 Instrumental 时才匹配伴奏版。
  const instPicked = hifi.pickBestCandidate(
    { ...target, name: "サクラ・ホライズン (Instrumental)" },
    candidates,
    { losslessOnly: true },
  );
  assert.equal(instPicked.candidate.id, "inst");

  // 仅无损模式下，只有 MP3 时必须拒绝替换。
  const mp3Only = hifi.pickBestCandidate(target, [candidates[0]], { losslessOnly: true });
  assert.equal(mp3Only, null);
});

test("Subsonic/Navidrome 命中真无损直通流，支持冷启动补查元数据和 ReplayGain 透传", async () => {
  const r = await runtime({
    hifiBackend: "subsonic",
    hifiServer: "http://127.0.0.1:4533",
    hifiUsername: "yukikaze",
    hifiPassword: "secret",
    hifiLosslessOnly: "true",
    hifiShowToast: "true",
  });

  r.env.reply = (url) => {
    if (url.endsWith("/eapi/v3/song/detail")) {
      return {
        code: 200,
        songs: [{
          id: 999001,
          name: "Night Running",
          ar: [{ id: 1, name: "Shin Sakiura" }, { id: 2, name: "AAAMYYY" }],
          al: { id: 10, name: "BNA" },
          dt: 210000,
        }],
        privileges: [{ st: 0 }],
      };
    }
    if (url.startsWith("http://127.0.0.1:4533/rest/search3")) {
      return {
        "subsonic-response": {
          status: "ok",
          searchResult3: {
            song: [{
              id: "nav-42",
              title: "Night Running",
              artist: "Shin Sakiura feat. AAAMYYY",
              album: "BNA",
              duration: 210,
              suffix: "flac",
              bitRate: 1750,
              samplingRate: 48000,
              bitDepth: 24,
              size: 46000000,
              replayGain: { trackGain: -6.5, trackPeak: 0.98, albumGain: -6.1, albumPeak: 0.99 },
            }],
          },
        },
      };
    }
    throw new Error(`unexpected url: ${url}`);
  };

  const s = await r.plugin.stream({ id: "999001", quality: "lossless" });
  assert.match(s.url, /^http:\/\/127\.0\.0\.1:4533\/rest\/stream\?/);
  assert.match(s.url, /id=nav-42/);
  assert.match(s.url, /format=raw/);
  assert.equal(s.type, "flac");
  assert.equal(s.quality, "hires");
  assert.equal(s.bitRate, 1750000);
  assert.equal(s.gain, -6.5);
  assert.equal(s.peak, 0.98);
  assert.equal(r.toasts.length, 1);
  assert.match(r.toasts[0], /Navidrome\/Subsonic Hi-Res \(FLAC 24bit 48kHz\)/);
});

test("Jellyfin/Emby 使用 API Key 通过请求头安全直通无损流", async () => {
  const r = await runtime({
    hifiBackend: "jellyfin",
    hifiServer: "http://192.168.1.50:8096",
    hifiUsername: "",
    hifiPassword: "jf-api-key-123",
    hifiLosslessOnly: "true",
    hifiShowToast: "false",
  });

  // 预缓存元数据（模拟从歌单页点击播放，无需再请求 song/detail）。
  r.models.track({
    id: 888001,
    name: "Unravel",
    ar: [{ id: 1, name: "TK from 凛として時雨" }],
    al: { id: 2, name: "Fantastic Magic" },
    dt: 238000,
  });

  r.env.reply = (url, init) => {
    if (url.startsWith("http://192.168.1.50:8096/Items?")) {
      assert.equal(init.headers["X-Emby-Token"], "jf-api-key-123");
      return {
        Items: [{
          Id: "jf-item-7",
          Name: "Unravel",
          Artists: ["TK from 凛として時雨"],
          Album: "Fantastic Magic",
          RunTimeTicks: 238000 * 10000,
          MediaSources: [{
            Container: "flac",
            Bitrate: 1050000,
            Size: 31200000,
            MediaStreams: [{ Type: "Audio", Codec: "flac", SampleRate: 44100, BitDepth: 16 }],
          }],
        }],
      };
    }
    throw new Error(`unexpected url: ${url}`);
  };

  const s = await r.plugin.stream({ id: "888001", quality: "lossless" });
  assert.equal(s.url, "http://192.168.1.50:8096/Audio/jf-item-7/stream?static=true");
  assert.equal(s.headers["X-Emby-Token"], "jf-api-key-123");
  assert.equal(s.type, "flac");
  assert.equal(s.quality, "lossless");
  assert.equal(r.toasts.length, 0);
});

test("私有服务器离线或未命中时自动无缝回退网易云官方音频流（支持 jymaster 档位降级）", async () => {
  const r = await runtime({
    quality: "jymaster",
    hifiBackend: "subsonic",
    hifiServer: "http://127.0.0.1:4533",
    hifiUsername: "yukikaze",
    hifiPassword: "secret",
  });
  r.models.track({ id: 777001, name: "Test Song", ar: [{ name: "Artist A" }], dt: 180000 });

  const requestedLevels = [];
  r.env.reply = (url, _init, payload) => {
    if (url.startsWith("http://127.0.0.1:4533/rest/search3")) {
      return new Error("ECONNREFUSED");
    }
    if (url.endsWith("/eapi/song/enhance/player/url/v1")) {
      requestedLevels.push(payload.level);
      if (payload.level === "lossless") {
        return {
          code: 200,
          data: [{ url: "http://m8.music.126.net/official.flac", type: "flac", level: "lossless", br: 999000, size: 28000000 }],
        };
      }
      return { code: 200, data: [{ url: null }] };
    }
    throw new Error(`unexpected url: ${url}`);
  };

  const s = await r.plugin.stream({ id: "777001" });
  assert.equal(s.url, "https://m8.music.126.net/official.flac");
  assert.equal(s.quality, "lossless");
  assert.deepEqual(requestedLevels, ["jymaster", "sky", "hires", "lossless"]);
});

test("配置私有库且允许变灰曲目时，models.track 允许点击；未配置时保持变灰", async () => {
  const r = await runtime({});
  const grayUnconfigured = r.models.track({ id: 1, name: "Delisted" }, { st: -200 });
  assert.equal(grayUnconfigured.unavailable, true);

  r.env.settings = {
    hifiBackend: "subsonic",
    hifiServer: "http://127.0.0.1:4533",
    hifiUsername: "yukikaze",
    hifiTryUnavailable: "true",
  };
  const grayConfigured = r.models.track({ id: 1, name: "Delisted" }, { st: -200 });
  assert.equal(grayConfigured.unavailable, false);

  r.env.settings.hifiTryUnavailable = "false";
  const grayDisabled = r.models.track({ id: 1, name: "Delisted" }, { st: -200 });
  assert.equal(grayDisabled.unavailable, true);
});

test("testConnection 正确校验未开启、Subsonic 与 Jellyfin 连通性", async () => {
  const r = await runtime();
  const offMsg = await r.plugin.testConnection({ settings: { hifiBackend: "" } });
  assert.match(offMsg, /关闭/);

  await assert.rejects(
    r.plugin.testConnection({ settings: { hifiBackend: "subsonic", hifiServer: "" } }),
    (e) => e.code === "setup",
  );

  r.env.reply = (url) => {
    if (url.startsWith("http://127.0.0.1:4533/rest/ping")) {
      return { "subsonic-response": { status: "ok", type: "navidrome", serverVersion: "0.54.0" } };
    }
    if (url === "http://127.0.0.1:8096/System/Info") {
      return { ProductName: "Jellyfin Server", ServerName: "HomeNAS", Version: "10.10.0" };
    }
    throw new Error(`unexpected url: ${url}`);
  };

  const subMsg = await r.plugin.testConnection({
    settings: { hifiBackend: "subsonic", hifiServer: "127.0.0.1:4533", hifiUsername: "u", hifiPassword: "p" },
  });
  assert.match(subMsg, /navidrome 0\.54\.0/i);

  const jfMsg = await r.plugin.testConnection({
    settings: { hifiBackend: "jellyfin", hifiServer: "http://127.0.0.1:8096", hifiPassword: "key" },
  });
  assert.match(jfMsg, /Jellyfin Server HomeNAS 10\.10\.0/);
});
