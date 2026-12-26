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
const manifest = JSON.parse(readFileSync(path.join(root, "plugin.json"), "utf8"));
const defaults = Object.fromEntries(manifest.settings.map(s => [s.key, s.default]));

async function runtime(initialSettings = {}) {
  const store = new Map();
  const requests = [];
  const toasts = [];
  const opened = [];
  const invalidatedCaches = [];
  const warnings = [];
  let payload = null;
  const env = {
    settings: { ...defaults, ...initialSettings },
    timeouts: new WeakMap(),
    reply: null,
  };
  const context = vm.createContext({
    URL,
    URLSearchParams,
    Date: class extends Date { static now() { return env.now ?? Date.now(); } },
    TextEncoder,
    AbortSignal: {
      timeout(ms) {
        const signal = AbortSignal.timeout(ms);
        env.timeouts.set(signal, ms);
        return signal;
      },
    },
    console: {
      log: () => {},
      info: () => {},
      warn: (...args) => warnings.push(args.join(" ")),
      error: () => {},
      debug: () => {},
    },
    setTimeout: (fn, ms) => setTimeout(fn, Math.min(ms, 1)),
    host: {
      setting: (key) => env.settings[key] ?? "",
      files: { readText: name => name === "cloud-labels-42.json" && env.labels ? JSON.stringify(env.labels) : null },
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
      ui: { toast: (msg) => toasts.push(msg), dialog: async options => env.dialog?.(options) ?? false },
      openURL: url => opened.push(url),
      cache: { invalidate: (scope) => invalidatedCaches.push(scope) },
    },
    fetch: async (url, init = {}) => {
      const snap = payload;
      requests.push({ url: String(url), init, payload: snap });
      if (!env.reply) {
        return {
          ok: true,
          status: 200,
          headers: { get: () => null, getSetCookie: () => [] },
          json: async () => ({ code: 200 }),
          text: async () => "",
        };
      }
      const res = await env.reply(String(url), init, snap);
      if (res instanceof Error) throw res;
      const status = res?.__status ?? 200;
      const body = res?.__body !== undefined ? res.__body : res;
      const rawHeaders = Object.fromEntries(
        Object.entries(res?.__headers || {}).map(([k, v]) => [k.toLowerCase(), String(v)]),
      );
      return {
        ok: status >= 200 && status < 300,
        status,
        headers: {
          get: (name) => rawHeaders[String(name).toLowerCase()] ?? null,
          getSetCookie: () => [],
        },
        json: async () => body,
        text: async () => (typeof body === "string" ? body : JSON.stringify(body)),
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
    opened,
    invalidatedCaches,
    warnings,
    plugin: main.namespace,
    models: modules.get(path.join(root, "models.js")).namespace,
    hifi: modules.get(path.join(root, "hifi-backend.js")).namespace,
    webdav: modules.get(path.join(root, "hifi-webdav.js")).namespace,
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

test("WebDAV XML 解析支持多种命名空间、实体转义、404 propstat 过滤与目录识别", async () => {
  const { webdav } = await runtime();
  const xml = `<?xml version="1.0" encoding="utf-8"?>
  <!-- WebDAV multistatus fixture -->
  <D:multistatus xmlns:D="DAV:" xmlns:ns0="http://example.invalid/ns">
    <D:response>
      <D:href>/dav/Music/</D:href>
      <D:propstat>
        <D:prop><D:resourcetype><D:collection/></D:resourcetype></D:prop>
        <D:status>HTTP/1.1 200 OK</D:status>
      </D:propstat>
    </D:response>
    <d:response>
      <d:href>/dav/Music/Simon%20%26%20Garfunkel/</d:href>
      <d:propstat>
        <d:prop>
          <d:resourcetype><d:collection /></d:resourcetype>
          <d:displayname>Simon &amp; Garfunkel</d:displayname>
        </d:prop>
        <d:status>HTTP/1.1 200 OK</d:status>
      </d:propstat>
    </d:response>
    <response xmlns="DAV:">
      <href>/dav/Music/01%20-%20Rock%20%26amp%3B%20Roll.flac</href>
      <propstat>
        <prop>
          <resourcetype/>
          <getcontentlength>42123456</getcontentlength>
          <getcontenttype>audio/flac</getcontenttype>
          <displayname><![CDATA[01 - Rock & Roll.flac]]></displayname>
        </prop>
        <status>HTTP/1.1 200 OK</status>
      </propstat>
      <propstat>
        <prop><resourcetype><collection/></resourcetype></prop>
        <status>HTTP/1.1 404 Not Found</status>
      </propstat>
    </response>
  </D:multistatus>`;

  const items = webdav.parsePropfindXml(xml);
  assert.equal(items.length, 3);
  assert.equal(items[0].isCollection, true);
  assert.equal(items[1].isCollection, true);
  assert.equal(items[1].displayName, "Simon & Garfunkel");
  assert.equal(items[2].isCollection, false);
  assert.equal(items[2].size, 42123456);
  assert.equal(items[2].contentType, "audio/flac");
  assert.equal(items[2].displayName, "01 - Rock & Roll.flac");
});

test("WebDAV Basic Auth 正确支持 UTF-8 凭据且 normalizeServerUrl 剥离内联凭据", async () => {
  const { webdav, hifi } = await runtime();
  const asciiHeader = webdav.buildWebdavAuthHeader({ username: "admin", password: "p@ss:word" });
  assert.equal(asciiHeader, `Basic ${Buffer.from("admin:p@ss:word", "utf8").toString("base64")}`);

  const utf8Header = webdav.buildWebdavAuthHeader({ username: "雪风", password: "密码🎵" });
  assert.equal(utf8Header, `Basic ${Buffer.from("雪风:密码🎵", "utf8").toString("base64")}`);

  assert.equal(webdav.buildWebdavAuthHeader({ username: "", password: "" }), "");
  assert.equal(hifi.normalizeServerUrl("http://secretUser:secretPass@192.168.1.9:5244/dav/Music/"), "http://192.168.1.9:5244/dav/Music");
});

test("WebDAV 启发式路径与文件名解析覆盖常见目录布局和 Hi-Res 规格标注", async () => {
  const { webdav } = await runtime();

  const rootPair = webdav.parseWebdavPathMeta(["Shin Sakiura - Night Running.flac"]);
  assert.equal(rootPair.title, "Night Running");
  assert.deepEqual(json(rootPair.artists), ["Shin Sakiura"]);
  assert.equal(rootPair.suffix, "flac");

  const nestedAlbum = webdav.parseWebdavPathMeta([
    "TK from 凛として時雨",
    "Fantastic Magic [FLAC]",
    "Disc 1",
    "01. Unravel [24bit-96kHz].flac",
  ]);
  assert.equal(nestedAlbum.title, "Unravel");
  assert.deepEqual(json(nestedAlbum.artists), ["TK from 凛として時雨"]);
  assert.equal(nestedAlbum.album, "Fantastic Magic");
  assert.equal(nestedAlbum.bitDepth, 24);
  assert.equal(nestedAlbum.samplingRate, 96000);

  const genericWrapper = webdav.parseWebdavPathMeta([
    "Lossless",
    "坂上なち - Sakura Horizon",
    "02 - サクラ・ホライズン.wav",
  ]);
  assert.equal(genericWrapper.title, "サクラ・ホライズン");
  assert.deepEqual(json(genericWrapper.artists), ["坂上なち"]);
  assert.equal(genericWrapper.album, "Sakura Horizon");
  assert.equal(genericWrapper.suffix, "wav");

  // 含版本后缀的曲名不得误把歌名拆成歌手。
  const instTrack = webdav.parseWebdavPathMeta([
    "坂上なち",
    "Sakura Horizon",
    "04 - サクラ・ホライズン - Instrumental.flac",
  ]);
  assert.equal(instTrack.title, "サクラ・ホライズン - Instrumental");
  assert.deepEqual(json(instTrack.artists), ["坂上なち"]);

  // 非补零数字开头的曲名（如 21 Guns）保留完整曲名。
  const numericTitle = webdav.parseWebdavPathMeta(["Green Day", "21 Guns.flac"]);
  assert.equal(numericTitle.title, "21 Guns");
  assert.deepEqual(json(numericTitle.artists), ["Green Day"]);
});

test("WebDAV 递归 PROPFIND（限深 3 层、同源隔离、缓存与 Basic Auth 直通流）正常工作", async () => {
  const r = await runtime({
    hifiBackend: "webdav",
    hifiServer: "http://192.168.1.20:5244/dav/Music",
    hifiUsername: "nasuser",
    hifiPassword: "nas-secret-password",
    hifiLosslessOnly: "true",
    hifiShowToast: "true",
  });

  const expectedAuth = `Basic ${Buffer.from("nasuser:nas-secret-password", "utf8").toString("base64")}`;
  const davDirs = {
    "http://192.168.1.20:5244/dav/Music/": `
      <D:multistatus xmlns:D="DAV:">
        <D:response><D:href>/dav/Music/</D:href><D:propstat><D:prop><D:resourcetype><D:collection/></D:resourcetype></D:prop></D:propstat></D:response>
        <D:response><D:href>/dav/Music/Aimer/</D:href><D:propstat><D:prop><D:resourcetype><D:collection/></D:resourcetype></D:prop></D:propstat></D:response>
        <D:response><D:href>/dav/Music/Aimer%20-%20Brave%20Shine.mp3</D:href><D:propstat><D:prop><D:resourcetype/><D:getcontentlength>9000000</D:getcontentlength></D:prop></D:propstat></D:response>
        <D:response><D:href>https://evil.invalid/steal.flac</D:href><D:propstat><D:prop><D:resourcetype/></D:prop></D:propstat></D:response>
        <D:response><D:href>/dav/Private/escape.flac</D:href><D:propstat><D:prop><D:resourcetype/></D:prop></D:propstat></D:response>
      </D:multistatus>`,
    "http://192.168.1.20:5244/dav/Music/Aimer/": `
      <D:multistatus xmlns:D="DAV:">
        <D:response><D:href>/dav/Music/Aimer/</D:href><D:propstat><D:prop><D:resourcetype><D:collection/></D:resourcetype></D:prop></D:propstat></D:response>
        <D:response><D:href>/dav/Music/Aimer/DAWN/</D:href><D:propstat><D:prop><D:resourcetype><D:collection/></D:resourcetype></D:prop></D:propstat></D:response>
      </D:multistatus>`,
    "http://192.168.1.20:5244/dav/Music/Aimer/DAWN/": `
      <D:multistatus xmlns:D="DAV:">
        <D:response><D:href>/dav/Music/Aimer/DAWN/</D:href><D:propstat><D:prop><D:resourcetype><D:collection/></D:resourcetype></D:prop></D:propstat></D:response>
        <D:response><D:href>/dav/Music/Aimer/DAWN/Disc%201/</D:href><D:propstat><D:prop><D:resourcetype><D:collection/></D:resourcetype></D:prop></D:propstat></D:response>
      </D:multistatus>`,
    "http://192.168.1.20:5244/dav/Music/Aimer/DAWN/Disc%201/": `
      <D:multistatus xmlns:D="DAV:">
        <D:response><D:href>/dav/Music/Aimer/DAWN/Disc%201/</D:href><D:propstat><D:prop><D:resourcetype><D:collection/></D:resourcetype></D:prop></D:propstat></D:response>
        <D:response><D:href>/dav/Music/Aimer/DAWN/Disc%201/03%20-%20Brave%20Shine%20%5B24bit-96kHz%5D.flac</D:href><D:propstat><D:prop><D:resourcetype/><D:getcontentlength>68000000</D:getcontentlength><D:getcontenttype>audio/flac</D:getcontenttype></D:prop></D:propstat></D:response>
        <D:response><D:href>/dav/Music/Aimer/DAWN/Disc%201/TooDeep/</D:href><D:propstat><D:prop><D:resourcetype><D:collection/></D:resourcetype></D:prop></D:propstat></D:response>
      </D:multistatus>`,
  };

  r.env.reply = (url, init) => {
    if (init.method === "PROPFIND") {
      assert.equal(init.headers.Depth, "1");
      assert.equal(init.headers.Authorization, expectedAuth);
      const xml = davDirs[url];
      if (!xml) throw new Error(`unexpected depth/url crawled: ${url}`);
      return { __status: 207, __body: xml };
    }
    throw new Error(`unexpected request: ${url}`);
  };

  r.models.track({
    id: 555001,
    name: "Brave Shine",
    ar: [{ id: 1, name: "Aimer" }],
    al: { id: 2, name: "DAWN" },
    dt: 233000,
  });

  const s1 = await r.plugin.stream({ id: "555001" });
  assert.equal(s1.url, "http://192.168.1.20:5244/dav/Music/Aimer/DAWN/Disc%201/03%20-%20Brave%20Shine%20%5B24bit-96kHz%5D.flac");
  assert.equal(s1.headers.Authorization, expectedAuth);
  assert.equal(s1.type, "flac");
  assert.equal(s1.quality, "hires");
  assert.equal(s1.size, 68000000);
  // 深度 3 处停止，绝不递归请求 TooDeep/，且不会向跨域地址发送凭据。
  assert.equal(r.requests.filter((q) => q.init.method === "PROPFIND").length, 4);
  assert.ok(!r.requests.some((q) => q.url.includes("TooDeep") || q.url.includes("evil.invalid")));
  assert.match(r.toasts.at(-1), /WebDAV Hi-Res \(FLAC 24bit 96kHz\)/);

  // 第二首曲目复用 10 分钟内存索引缓存，不再重复发起 PROPFIND。
  r.models.track({ id: 555002, name: "Brave Shine", ar: [{ name: "Aimer" }], al: { name: "DAWN" } });
  const before = r.requests.length;
  const s2 = await r.plugin.stream({ id: "555002" });
  assert.equal(s2.url, s1.url);
  assert.equal(r.requests.length, before);

  // 关闭 hifiLosslessOnly 时允许索引并匹配 MP3/M4A；开启时拒绝仅有的有损文件并静默回退。
  const rLossy = await runtime({
    hifiBackend: "webdav",
    hifiServer: "http://192.168.1.20:5244/dav/LossyOnly",
    hifiUsername: "nasuser",
    hifiPassword: "nas-secret-password",
    hifiLosslessOnly: "true",
    hifiShowToast: "false",
  });
  rLossy.env.reply = (url, init) => {
    if (init.method === "PROPFIND") {
      return {
        __status: 207,
        __body: `<D:multistatus xmlns:D="DAV:">
          <D:response><D:href>/dav/LossyOnly/</D:href><D:propstat><D:prop><D:resourcetype><D:collection/></D:resourcetype></D:prop></D:propstat></D:response>
          <D:response><D:href>/dav/LossyOnly/Aimer%20-%20Ref%20Rain.m4a</D:href><D:propstat><D:prop><D:resourcetype/><D:getcontentlength>8500000</D:getcontentlength></D:prop></D:propstat></D:response>
        </D:multistatus>`,
      };
    }
    if (url.endsWith("/eapi/song/enhance/player/url/v1")) {
      return { code: 200, data: [{ url: "https://m8.music.126.net/official.mp3", type: "mp3", level: "exhigh" }] };
    }
    throw new Error(`unexpected url: ${url}`);
  };
  rLossy.models.track({ id: 555004, name: "Ref Rain", ar: [{ name: "Aimer" }] });
  const onlyLosslessRes = await rLossy.plugin.stream({ id: "555004" });
  assert.equal(onlyLosslessRes.url, "https://m8.music.126.net/official.mp3");

  rLossy.env.settings.hifiLosslessOnly = "false";
  const allowLossyRes = await rLossy.plugin.stream({ id: "555004" });
  assert.equal(allowLossyRes.url, "http://192.168.1.20:5244/dav/LossyOnly/Aimer%20-%20Ref%20Rain.m4a");
  assert.equal(allowLossyRes.type, "m4a");
  assert.equal(allowLossyRes.quality, "high");
  assert.equal(allowLossyRes.headers.Authorization, expectedAuth);

  // 异常回退时日志中绝不泄露 Basic 凭据或密码。
  const rErr = await runtime({
    hifiBackend: "webdav",
    hifiServer: "http://192.168.1.20:5244/dav/Broken",
    hifiUsername: "nasuser",
    hifiPassword: "top-secret-password",
  });
  rErr.env.reply = (url, init) => {
    if (init.method === "PROPFIND") {
      return new Error(`connect failed with Basic ${Buffer.from("nasuser:top-secret-password").toString("base64")}`);
    }
    if (url.endsWith("/eapi/song/enhance/player/url/v1")) {
      return { code: 200, data: [{ url: "https://m8.music.126.net/safe-fallback.mp3", type: "mp3", level: "exhigh" }] };
    }
    throw new Error(`unexpected url: ${url}`);
  };
  rErr.models.track({ id: 555005, name: "Any", ar: [{ name: "Artist" }] });
  const fallback = await rErr.plugin.stream({ id: "555005" });
  assert.equal(fallback.url, "https://m8.music.126.net/safe-fallback.mp3");
  assert.ok(rErr.warnings.length >= 1);
  assert.ok(rErr.warnings.every((w) => !w.includes("top-secret-password") && !w.includes(Buffer.from("nasuser:top-secret-password").toString("base64"))));
});

test("testConnection 校验 WebDAV（PROPFIND Depth 0、OPTIONS 回退与 401 鉴权失败）", async () => {
  const r = await runtime();

  await assert.rejects(
    r.plugin.testConnection({ settings: { hifiBackend: "webdav", hifiServer: "" } }),
    (e) => e.code === "setup",
  );

  // 1) PROPFIND Depth: 0 返回 207
  r.env.reply = (url, init) => {
    assert.equal(url, "http://127.0.0.1:5244/dav/Music/");
    assert.equal(init.method, "PROPFIND");
    assert.equal(init.headers.Depth, "0");
    return { __status: 207, __headers: { Server: "AList-WebDAV" }, __body: "<D:multistatus xmlns:D='DAV:'/>" };
  };
  const okMsg = await r.plugin.testConnection({
    settings: { hifiBackend: "webdav", hifiServer: "http://127.0.0.1:5244/dav/Music", hifiUsername: "u", hifiPassword: "p" },
  });
  assert.match(okMsg, /WebDAV \(AList-WebDAV\)/);

  // 2) PROPFIND 返回 405 时自动回退 OPTIONS 探测 DAV 能力
  r.env.reply = (_url, init) => {
    if (init.method === "PROPFIND") return { __status: 405, __body: "" };
    if (init.method === "OPTIONS") return { __status: 200, __headers: { DAV: "1, 2", Server: "Nextcloud" }, __body: "" };
    throw new Error(`unexpected method: ${init.method}`);
  };
  const optMsg = await r.plugin.testConnection({
    settings: { hifiBackend: "webdav", hifiServer: "http://127.0.0.1:8080/remote.php/dav", hifiUsername: "u", hifiPassword: "p" },
  });
  assert.match(optMsg, /WebDAV \(Nextcloud\)/);

  // 3) 401 报错不泄露密码
  r.env.reply = () => ({ __status: 401, __body: "" });
  await assert.rejects(
    r.plugin.testConnection({
      settings: { hifiBackend: "webdav", hifiServer: "http://127.0.0.1:5244/dav", hifiUsername: "u", hifiPassword: "super-secret-password" },
    }),
    (e) => /用户名或密码错误/.test(e.message) && !e.message.includes("super-secret-password"),
  );
});

test("Internet Archive 合法现场无损档案后端支持零配置测通与 24-bit 现场 FLAC 匹配", async () => {
  const r = await runtime({
    hifiBackend: "archive",
    hifiLosslessOnly: "true",
    hifiShowToast: "true",
  });

  r.env.reply = (url) => {
    assert.ok(url.startsWith("https://archive.org/"), `only archive.org allowed, got ${url}`);
    if (url.startsWith("https://archive.org/advancedsearch.php")) {
      return {
        response: {
          numFound: 254321,
          docs: [{
            identifier: "gd1977-05-08.sbd.test",
            title: "Grateful Dead Live at Barton Hall",
            creator: "Grateful Dead",
          }],
        },
      };
    }
    if (url === "https://archive.org/metadata/gd1977-05-08.sbd.test") {
      return {
        metadata: {
          title: "Grateful Dead Live at Barton Hall",
          creator: "Grateful Dead",
        },
        files: [
          {
            name: "flac24/gd77-05-08d1t02.flac",
            source: "original",
            format: "24bit Flac",
            title: "Loser",
            creator: "Grateful Dead",
            length: "07:11",
            size: "86000000",
          },
          {
            name: "gd77-05-08d1t02.mp3",
            source: "derivative",
            format: "VBR MP3",
            title: "Loser",
            creator: "Grateful Dead",
            length: "431",
            size: "9000000",
          },
        ],
      };
    }
    throw new Error(`unexpected url: ${url}`);
  };

  // 无需填写 hifiServer 即可连接测试成功
  const connMsg = await r.plugin.testConnection({ settings: { hifiBackend: "archive" } });
  assert.match(connMsg, /Internet Archive Live Music Archive \(254321\)/);

  r.models.track({
    id: 666001,
    name: "Loser",
    ar: [{ id: 1, name: "Grateful Dead" }],
    dt: 431000,
  });

  const s = await r.plugin.stream({ id: "666001" });
  assert.equal(s.url, "https://archive.org/download/gd1977-05-08.sbd.test/flac24/gd77-05-08d1t02.flac");
  assert.equal(s.type, "flac");
  assert.equal(s.quality, "hires");
  assert.match(r.toasts.at(-1), /Internet Archive Hi-Res \(FLAC 24bit\)/);
});

test("trackMenu 与 menuAction 支持查看无损匹配状态与清除 Hi-Fi 及音频流缓存", async () => {
  const r = await runtime({
    hifiBackend: "webdav",
    hifiServer: "http://127.0.0.1:5244/dav/Music",
    hifiUsername: "u",
    hifiPassword: "p",
    hifiShowToast: "false",
  });

  const menu = r.plugin.trackMenu({ track: { id: "700001", source: "yukikaze.netease-hifi" } });
  assert.ok(menu.some((item) => item.id === "hifi-status"));
  assert.ok(menu.some((item) => item.id === "hifi-clear-cache"));

  // 1) 未播放前查询状态
  r.plugin.menuAction({ id: "hifi-status", track: { id: "700001" } });
  assert.match(r.toasts.at(-1), /尚未播放此曲/);

  // 2) 命中 WebDAV 无损后查询状态显示对应格式徽标
  let propfindCount = 0;
  r.env.reply = (url, init) => {
    if (init.method === "PROPFIND") {
      propfindCount++;
      return {
        __status: 207,
        __body: `<D:multistatus xmlns:D="DAV:">
          <D:response><D:href>/dav/Music/</D:href><D:propstat><D:prop><D:resourcetype><D:collection/></D:resourcetype></D:prop></D:propstat></D:response>
          <D:response><D:href>/dav/Music/Artist%20X%20-%20Track%20Y.flac</D:href><D:propstat><D:prop><D:resourcetype/><D:getcontentlength>32000000</D:getcontentlength></D:prop></D:propstat></D:response>
        </D:multistatus>`,
      };
    }
    if (url.endsWith("/eapi/song/enhance/player/url/v1")) {
      return { code: 200, data: [{ url: "https://m8.music.126.net/fallback.mp3", type: "mp3", level: "exhigh", br: 320000 }] };
    }
    throw new Error(`unexpected url: ${url}`);
  };

  r.models.track({ id: "700001", name: "Track Y", ar: [{ name: "Artist X" }], dt: 200000 });
  await r.plugin.stream({ id: "700001" });
  r.plugin.menuAction({ id: "hifi-status", track: { id: "700001" } });
  assert.match(r.toasts.at(-1), /WebDAV 无损 \(FLAC\)/);

  // 3) 未命中回退网易云官方流后，查询状态准确报告官方流
  r.models.track({ id: "700002", name: "Not On NAS", ar: [{ name: "Someone Else" }], dt: 200000 });
  await r.plugin.stream({ id: "700002", quality: "high" });
  r.plugin.menuAction({ id: "hifi-status", track: { id: "700002" } });
  assert.match(r.toasts.at(-1), /网易云官方流（MP3 exhigh）/);

  // 4) 清除缓存会清空内存索引/状态并调用 host.cache.invalidate("stream")
  assert.equal(propfindCount, 1);
  r.plugin.menuAction({ id: "hifi-clear-cache", track: { id: "700001" } });
  assert.deepEqual(r.invalidatedCaches, ["stream"]);
  assert.match(r.toasts.at(-1), /已清除 Hi-Fi 匹配与音频流缓存/);

  // 清除后状态恢复为未播放，且再次播放会重新发起 PROPFIND 索引
  r.plugin.menuAction({ id: "hifi-status", track: { id: "700001" } });
  assert.match(r.toasts.at(-1), /尚未播放此曲/);

  r.models.track({ id: "700001", name: "Track Y", ar: [{ name: "Artist X" }], dt: 200000 });
  await r.plugin.stream({ id: "700001" });
  assert.equal(propfindCount, 2);

  // 5) 关闭 Hi-Fi 后端时查询未播曲目提示已关闭
  r.env.settings.hifiBackend = "";
  r.plugin.menuAction({ id: "hifi-status", track: { id: "700099" } });
  assert.match(r.toasts.at(-1), /Hi-Fi 无损后端未开启/);
});

const gdApi = "https://music-api.gdstudio.xyz/api.php";
const official = { url: "https://m8.music.126.net/fallback.mp3", type: "mp3", level: "exhigh", br: 320000 };
const gdFlac = { url: "http://m7.music.126.net/mock.flac?sig=fixture", br: "999", size: "40.5" };
const gdCalls = r => r.requests.filter(q => q.url.startsWith(gdApi));

async function gdRuntime(settings = {}) {
  const r = await runtime({ hifiBackend: "gdstudio", ...settings });
  r.env.official = official;
  r.env.gd = gdFlac;
  r.env.reply = url => {
    if (url.endsWith("/eapi/song/enhance/player/url/v1")) return { code: 200, data: [r.env.official] };
    if (url.startsWith(gdApi + "?")) return r.env.gd;
    throw Error("Unexpected request");
  };
  return r;
}

test("GD 三个目录的搜索超时为 22 秒，连接测试和播放仍分别为 8 秒与 4.5 秒", async () => {
  const r = await gdRuntime();
  r.env.gd = [];
  await r.plugin.search({ query: "gd: Example" });
  await r.plugin.testConnection({ settings: { hifiBackend: "gdstudio" } });
  r.env.gd = gdFlac;
  await r.plugin.stream({ id: "901" });
  const calls = gdCalls(r);
  assert.deepEqual(calls.slice(0, 3).map(x => new URL(x.url).searchParams.get("source")).sort(),
    ["bilibili", "joox", "netease"]);
  assert.deepEqual(calls.map(x => r.env.timeouts.get(x.init.signal)), [22000, 22000, 22000, 8000, 4500]);
});

test("GD 连接测试使用无个人信息的搜索，能识别空数组、异常 JSON 结构和限流", async () => {
  const r = await gdRuntime({ hifiBackend: "" });
  const opts = { settings: { hifiBackend: "gdstudio", hifiPassword: "private" } };
  r.env.gd = [];
  assert.match(await r.plugin.testConnection(opts), /连接成功.*GD Studio/);
  assert.equal(r.requests.length, 1);
  assert.deepEqual(Object.fromEntries(new URL(r.requests[0].url).searchParams), {
    types: "search", source: "netease", name: "YPMConnectivityProbe", count: "1", pages: "1",
  });
  r.env.gd = { error: "offline" };
  await assert.rejects(r.plugin.testConnection(opts), /无法识别/);
  r.env.gd = { __status: 429 };
  await assert.rejects(r.plugin.testConnection(opts), /429/);
  await assert.rejects(r.plugin.testConnection(opts), /频繁/);
  assert.equal(r.requests.length, 3);
});

test("GD 按原始歌曲 ID 匹配，隔离凭据并使用实际格式和 KB 大小", async () => {
  const r = await gdRuntime({ hifiServer: "https://private.invalid", hifiUsername: "alice", hifiPassword: "private" });
  r.store.set("cookies", { MUSIC_U: "test-session" });
  const id = "9007199254740993";
  const stream = await r.plugin.stream({ id });
  assert.equal(r.requests.length, 2);
  assert.match(r.requests[0].url, /player\/url\/v1$/);
  const { url, init } = gdCalls(r)[0];
  assert.deepEqual(Object.fromEntries(new URL(url).searchParams), { source: "netease", types: "url", id, br: "999" });
  assert.equal(init.credentials, "omit");
  assert.equal(init.redirect, "error");
  assert.equal(init.headers, undefined);
  assert.equal(init.body, undefined);
  assert.ok(stream.expiresAt > Date.now());
  assert.deepEqual(json(stream), { url: gdFlac.url.replace("http:", "https:"), type: "flac", quality: "hires", bitRate: 0, size: 41472, expiresAt: stream.expiresAt });
  assert.equal(r.hifi.getTrackHiFiStatus(id).backend, "gdstudio");
  assert.match(r.toasts[0], /GD Studio.*FLAC/);
  r.plugin.menuAction({ id: "hifi-status", track: { id } });
  assert.equal(r.toasts.at(-1), r.toasts[0]);
  assert.doesNotMatch(r.toasts.join(" "), /sig=|private|test-session/);
});

test("GD 不解除变灰状态，无完整播放权限时即使缓存命中也不会返回替代流", async () => {
  const r = await gdRuntime({ hifiTryUnavailable: "true" });
  const id = "120";
  assert.equal(r.models.track({ id, name: "Fixture" }, { st: -1 }).unavailable, true);
  await r.plugin.stream({ id });
  r.env.official = { ...official, freeTrialInfo: { end: 30 } };
  await assert.rejects(r.plugin.stream({ id }), { code: "unavailable" });
  r.env.official = { url: "" };
  await assert.rejects(r.plugin.stream({ id: "121" }), { code: "unavailable" });
  assert.equal(gdCalls(r).length, 1);
});

test("GD 的无损开关、实际返回音质和音质缓存互不混淆", async () => {
  const r = await gdRuntime({ hifiShowToast: "" });
  const track = { id: "101" };
  r.env.gd = { url: "https://m7.music.126.net/mock.mp3", br: 320, size: 1024 };
  assert.equal((await r.plugin.stream(track)).url, official.url);
  assert.equal(r.hifi.getTrackHiFiStatus(track.id).source, "netease");
  r.env.settings.hifiLosslessOnly = "";
  r.env.settings.gdQuality = "320";
  const mp3 = await r.plugin.stream(track);
  assert.equal(mp3.type, "mp3");
  assert.equal(mp3.bitRate, 320000);
  assert.equal(mp3.quality, "high");
  assert.equal(r.toasts.length, 0);
  r.env.settings.gdQuality = "740";
  r.env.gd = { ...gdFlac, br: 740 };
  assert.equal((await r.plugin.stream(track)).quality, "lossless");
  assert.deepEqual(gdCalls(r).map(q => new URL(q.url).searchParams.get("br")), ["999", "320", "740"]);
});

test("GD 空结果、超时、错误状态和异常地址均使用已确认的官方流，日志不泄露签名", async () => {
  for (const bad of [
    {}, { url: "" }, { __status: 503 }, { __status: 521 }, Error("timeout ?secret=abc"),
    { ...gdFlac, url: "file:///tmp/song.flac" }, { ...gdFlac, url: "http://127.0.0.1/song.flac" },
    { ...gdFlac, url: "https://m7.music.126.net.evil.invalid/mock.flac" },
    { ...gdFlac, url: "https://user:pass@m7.music.126.net/mock.flac" },
    { ...gdFlac, url: "https://m7.music.126.net:8080/mock.flac" },
    { ...gdFlac, url: "https://m7.music.126.net/player.html" },
  ]) {
    const r = await gdRuntime();
    r.env.gd = bad;
    assert.equal((await r.plugin.stream({ id: "1" })).url, official.url);
    assert.equal(r.requests.length, 2);
    assert.doesNotMatch(r.warnings.join(" "), /secret|pass@|sig=/);
  }
});

test("GD 合并并发请求，短期缓存可清除，过期后重新请求", async () => {
  const r = await gdRuntime();
  r.env.now = 100000;
  const play = () => r.plugin.stream({ id: "102" });
  const streams = await Promise.all([play(), play(), play()]);
  assert.ok(streams.every(s => s.type === "flac"));
  await play();
  assert.equal(gdCalls(r).length, 1);
  r.plugin.menuAction({ id: "hifi-clear-cache" });
  await play();
  assert.equal(gdCalls(r).length, 2);
  r.env.now += 61000;
  await play();
  assert.equal(gdCalls(r).length, 3);
});

test("GD 限制每 10 秒 5 次和每分钟 10 次，清除匹配缓存不重置配额", async () => {
  const r = await gdRuntime();
  r.env.now = 100000;
  const play = id => r.plugin.stream({ id: String(id) });
  for (let i = 1; i <= 5; i++) assert.equal((await play(i)).type, "flac");
  r.hifi.clearCaches();
  assert.equal((await play(6)).url, official.url);
  assert.equal(gdCalls(r).length, 5);
  r.env.now += 10001;
  for (let i = 6; i <= 10; i++) assert.equal((await play(i)).type, "flac");
  r.env.now += 10001;
  assert.equal((await play(11)).url, official.url);
  assert.equal(gdCalls(r).length, 10);
  r.env.now += 40000;
  assert.equal((await play(11)).type, "flac");
});

test("GD 的有损档位与仅无损冲突时直接使用网易云，关闭限制后按所选档位请求", async () => {
  for (const tier of ["128", "192", "320"]) {
    const r = await gdRuntime({ gdQuality: tier });
    const track = { id: "19" };
    assert.equal((await r.plugin.stream(track)).url, official.url);
    assert.equal(gdCalls(r).length, 0);
    r.env.settings.hifiLosslessOnly = "";
    r.env.gd = { url: "https://m7.music.126.net/mock.mp3", br: tier };
    const s = await r.plugin.stream(track);
    assert.equal(s.bitRate, Number(tier) * 1000);
    assert.equal(new URL(gdCalls(r)[0].url).searchParams.get("br"), tier);
  }
});

const jooxRow = { id: "fixture+A==", name: "Outside", artist: ["Band"], album: "Test", source: "joox" };
const biliRow = { id: "BV1234567890", name: "Concert", artist: ["Channel"], source: "bilibili" };

async function ownedFixture() {
  const r = await gdRuntime({ gdSearch:"true", hifiShowToast:"true" });
  r.store.set("cookies", { MUSIC_U:"fixture" });
  r.store.set("account", { id:"42" });
  const song = { songId:"901", songName:"风铃", artist:"林乐", album:"春风",
    simpleSong:{ id:345, ar:[{id:21,name:"林乐"}], al:{picUrl:"https://p1.music.126.net/fixture.jpg"}, dt:123000 } };
  r.env.cloud=[song];
  r.env.reply=(url,init,body)=>{
    if (url.startsWith(gdApi)) {
      if (r.env.down) return new Error("offline");
      if (new URL(url).searchParams.get("source")!=="joox") return [];
      return [{...jooxRow,name:"風鈴",artist:["林樂"],album:"春風"}];
    }
    if (url.endsWith("/eapi/v1/cloud/get")) return {code:200,data:r.env.cloud,count:r.env.cloud.length,hasMore:false};
    if (url.endsWith("/eapi/song/enhance/player/url/v1")) return {code:200,data:[official]};
    if (url.endsWith("/eapi/song/lyric")) return {code:200,lrc:{lyric:"[00:00.00]Test"}};
    if (url.endsWith("/eapi/cloudsearch/pc")) {
      return {code:200,result:{songs:[{id:100+body.offset,name:"Other "+body.offset}],songCount:2}};
    }
    return {code:200};
  };
  return {r,song};
}

test("按简繁歌名、歌手和专辑匹配个人云盘，直接用上传 ID 播放、取词、收藏与添加歌单", async()=>{
  const {r}=await ownedFixture();
  const [track]=(await r.plugin.search({query:"joox: example"})).tracks;
  assert.equal(track.id,"901");
  assert.equal(track.unavailable,false);
  assert.equal(track.name,"风铃");
  assert.equal(track.duration,123000);
  assert.equal(track.album.imageUrl,"https://p1.music.126.net/fixture.jpg");
  assert.equal(track.album.id,"my-cloud:901");
  assert.equal((await r.plugin.stream(track)).url,official.url);
  assert.equal(r.requests.at(-1).payload.ids,'["901"]');
  assert.equal((await r.plugin.lyrics(track)).lrc,"[00:00.00]Test");
  assert.equal(r.requests.at(-1).payload.id,"901");
  await r.plugin.like({id:track.id,on:true});
  assert.equal(r.requests.at(-1).payload.trackId,"901");
  await r.plugin.addToPlaylist({id:"42",trackIds:[track.id]});
  assert.equal(r.requests.at(-1).payload.trackIds,'["901"]');
  assert.equal(gdCalls(r).length,1);
  assert.equal(r.opened.length,0);
  assert.ok(!r.requests.some(q=>q.url.includes("/upload")));
  r.plugin.menuAction({id:"hifi-status",track});
  assert.match(r.toasts.at(-1),/我的云盘/);
});

test("GD 不可用仍可找到已有文件，单独查云盘不广播关键词，个人专辑只含对应艺人", async()=>{
  const {r,song}=await ownedFixture();
  r.env.cloud.push({...song,songId:"902",songName:"夜色"},{...song,songId:"903",songName:"天光",artist:"他人",simpleSong:{dt:34000}});
  r.env.down=true;
  const mixed=await r.plugin.search({query:"gd: 風鈴 - 林樂"});
  assert.deepEqual(json(mixed.tracks).map(x=>x.id),["901"]);
  const count=r.requests.length;
  const cloud=await r.plugin.search({query:"cloud: 风铃"});
  const album=await r.plugin.album(cloud.tracks[0].album);
  assert.deepEqual(json(album.tracks).map(x=>x.id),["901","902"]);
  assert.equal(album.album.trackCount,2);
  assert.equal(r.requests.length,count);
  assert.equal(gdCalls(r).length,3);
  assert.ok(gdCalls(r).every(q=>q.init.credentials==="omit"&&!q.init.headers));
});

test("同名异版和多条云盘匹配不替换外站条目；切换账号丢弃个人索引",async()=>{
  const {r,song}=await ownedFixture();
  r.env.cloud.push({...song,songId:"902"});
  assert.ok((await r.plugin.search({query:"joox: example"})).tracks[0].unavailable);
  r.store.set("account",{id:"99"});
  r.env.cloud=[{...song,album:"另一个版本"}];
  assert.ok((await r.plugin.search({query:"joox: example"})).tracks[0].unavailable);
  assert.equal(r.requests.filter(x=>x.url.endsWith("/eapi/v1/cloud/get")).length,2);
  r.store.delete("cookies");
  await assert.rejects(r.plugin.search({query:"cloud: example"}),{code:"signIn"});
});

test("插入云盘结果不改变后续网易云偏移，不在下一页重复添加云盘条目",async()=>{
  const {r}=await ownedFixture();
  const a=await r.plugin.search({query:"风铃"});
  assert.deepEqual(json(a.tracks).map(x=>x.id),["901","100"]);
  assert.equal(a.more,true);
  const b=await r.plugin.search({query:"风铃",offset:a.tracks.length});
  assert.deepEqual(json(b.tracks).map(x=>x.id),["101"]);
  assert.equal(b.more,false);
  assert.equal(b.total,3);
});

test("本地补全只对绑定文件生效，歌词编号不会被用于播放或收藏",async()=>{
  const {r}=await ownedFixture();
  const raw={songId:"999",songName:"《Example》raw",simpleSong:{dt:180000}};
  r.env.cloud=[raw];
  r.env.labels={"999":{original:raw.songName,name:"Example (feat. Test)",duration:180000,album:"Record",
    albumId:"14",artists:[{id:"888",name:"Band"}],lyricId:"778",cover:"https://p1.music.126.net/test.jpg"}};
  const result=await r.plugin.search({query:"gd: Example"});
  const track=result.tracks[0];
  assert.equal(track.id,"999");
  assert.equal(track.album.id,"14");
  assert.equal(track.artists[0].name,"Band");
  await r.plugin.lyrics(track);
  assert.equal(r.requests.at(-1).payload.id,"778");
  await r.plugin.stream(track);
  assert.equal(r.requests.at(-1).payload.ids,'["999"]');
  await r.plugin.like({id:track.id,on:true});
  assert.equal(r.requests.at(-1).payload.trackId,"999");
  r.env.cloud=[{...raw,songName:"Different"}];
  r.plugin.menuAction({id:"hifi-clear-cache"});
  const other=await r.plugin.search({query:"cloud: Different"});
  assert.equal(other.tracks[0].name,"Different");
  await r.plugin.lyrics(other.tracks[0]);
  assert.equal(r.requests.at(-1).payload.id,"999");
});

async function saveFixture() {
  const r = await runtime();
  r.store.set("cookies", { MUSIC_U: "fixture" });
  r.store.set("account", { id: "42" });
  r.env.reply = () => [jooxRow];
  const [track] = (await r.plugin.search({ query: "joox: Outside" })).tracks;
  r.requests.length = 0;
  const song = { id: 800, name: "Outside", ar: [{name:"Band"}], al:{name:"Test"}, dt:92000 };
  r.env.songs=[song];
  r.env.cloud=[];
  r.env.reply = (url,init,data) => {
    if (url.endsWith("/eapi/cloudsearch/pc")) return {code:200,result:{songs:r.env.songs}};
    if (url.endsWith("/eapi/v1/cloud/get")) return {code:200,data:r.env.cloud,hasMore:false};
    if (url.endsWith("/eapi/song/like/get")) return {code:200,ids:[800]};
    return {code:200};
  };
  return {r,track,song};
}

test("外站点红心、取消红心及增删歌单只写入匹配后的网易云 ID",async()=>{
  const {r,track}=await saveFixture();
  await r.plugin.like({id:track.id,on:true});
  assert.equal(r.requests[0].payload.s,"Outside Band");
  assert.equal(r.requests[1].payload.trackId,"800");
  assert.equal(r.requests[1].payload.like,true);
  assert.equal((await r.plugin.isLiked({ids:[track.id]}))[track.id],true);
  await r.plugin.addToPlaylist({id:"70",trackIds:["11",track.id,"800",track.id]});
  assert.equal(r.requests.at(-1).payload.trackIds,'["11","800"]');
  assert.equal(r.requests.at(-1).payload.pid,"70");
  await r.plugin.removeFromPlaylist({id:"70",trackIds:[track.id]});
  assert.equal(r.requests.at(-1).payload.op,"del");
  assert.equal(r.requests.at(-1).payload.trackIds,'["800"]');
  await r.plugin.like({id:track.id,on:false});
  assert.equal(r.requests.at(-1).payload.like,false);
  assert.equal(r.requests.at(-1).payload.trackId,"800");
  assert.equal(r.requests.filter(q=>q.payload.s).length,1);
  assert.ok(r.requests.every(q=>new URL(q.url).hostname==="interfacepc.music.163.com"));
  assert.ok(r.requests.every(q=>!JSON.stringify(q.payload).includes("gd:")));
});

test("同名不同版拒绝替代，云盘优先使用上传记录的 songId",async()=>{
  const {r,track,song}=await saveFixture();
  r.env.songs=[{...song,name:"Outside (Live)"},{...song,id:801,ar:[{name:"Cover Band"}]}];
  r.env.cloud=[{songId:"9100",simpleSong:song,songName:"Outside",album:"Test",artist:"Band"}];
  await r.plugin.addToPlaylist({id:"9",trackIds:[track.id]});
  assert.equal(r.requests.at(-1).payload.trackIds,'["9100"]');
  await r.plugin.like({id:track.id,on:true});
  assert.equal(r.requests.at(-1).payload.trackId,"9100");
});

test("无可靠版本时不提交部分歌单，通过待匹配手动关联后再次点红心",async()=>{
  const {r,track,song}=await saveFixture();
  r.env.songs=[song,{...song,id:801}];
  await assert.rejects(r.plugin.addToPlaylist({id:"8",trackIds:["222",track.id]}),/未同步到网易云/);
  assert.equal(r.requests.length,2);
  assert.equal((await r.plugin.browse({page:"pending"})).sections[0].tracks[0].id,track.id);
  assert.ok(r.plugin.trackMenu({track}).some(e=>e.id==="pending-remove"));
  await r.plugin.menuAction({id:"link-start",track});
  const target={id:"145",name:"My Copy",source:"yukikaze.netease-hifi"};
  assert.ok(r.plugin.trackMenu({track:target}).some(e=>e.id==="link-finish"));
  await r.plugin.menuAction({id:"link-finish",track:target});
  assert.ok(!r.plugin.trackMenu({track}).some(e=>e.id==="link-remove"));
  r.env.dialog = () => true;
  await r.plugin.menuAction({id:"link-finish",track:target});
  assert.equal(r.requests.length,2);
  await r.plugin.like({id:track.id,on:true});
  assert.equal(r.requests.at(-1).payload.trackId,"145");
  assert.equal((await r.plugin.browse({page:"pending"})).sections[0].tracks.length,0);
  await r.plugin.menuAction({id:"link-remove",track});
  await assert.rejects(r.plugin.like({id:track.id,on:false}),/请先关联/);
  assert.equal(r.requests.length,3);
});

test("跨账号与会话失效时不混用歌曲关联或执行在途写入",async()=>{
  const {r,track,song}=await saveFixture();
  await r.plugin.like({id:track.id,on:true});
  r.store.set("account",{id:"43"});
  assert.equal((await r.plugin.isLiked({ids:[track.id]}))[track.id],false);
  const before=r.requests.length;
  r.env.reply=()=>{r.store.set("sessionEpoch",3);return {code:200,result:{songs:[song]}}};
  await assert.rejects(r.plugin.addToPlaylist({id:"9",trackIds:[track.id]}),{code:"signIn"});
  assert.equal(r.requests.length,before+1);
});

test("网络错误不伪装成待匹配，外站搜索入口不允许作歌曲写入",async()=>{
  const {r,track}=await saveFixture();
  r.env.reply=()=>({code:403,message:"test error"});
  await assert.rejects(r.plugin.like({id:track.id,on:true}),/test error/);
  assert.equal((await r.plugin.browse({page:"pending"})).sections[0].tracks.length,0);
  await assert.rejects(r.plugin.like({id:"gd:spotify:Test",on:true}),{code:"unsupported"});
  assert.equal(r.requests.length,1);
});

test("跨库搜索合并目录、去重，下一页偏移量与总数不受外部结果干扰", async () => {
  const r = await runtime({ gdSearch: "true" });
  r.env.reply = (url, init, payload) => {
    if (url.startsWith(gdApi)) {
      const q = new URL(url).searchParams;
      assert.equal(q.get("name"), "测试 & Test");
      assert.equal(q.get("types"), "search");
      assert.equal(init.headers, undefined);
      if (q.get("source") === "joox") return [jooxRow, jooxRow, { ...jooxRow, id: "xyz", name: "Song 0" }];
      return [biliRow, { ...biliRow, id: "../bad" }];
    }
    const songs = Array.from({length: 50}, (_,i) => ({id: payload.offset+i+1, name: "Song " + (payload.offset+i), ar:[{name:"Band"}]}));
    return { code: 200, result: { songs, songCount: 100 } };
  };
  const query = "测试 & Test";
  const first = await r.plugin.search({ query });
  assert.equal(first.tracks.length, 52);
  assert.equal(first.total, 102);
  assert.deepEqual(json(first.tracks.slice(0,5)).map(x => x.id), ["1","gd:joox:fixture+A==","2","gd:bilibili:BV1234567890","3"]);
  assert.ok(first.tracks[1].unavailable && first.tracks[3].unavailable);
  assert.match(first.tracks[3].name, /Bilibili/);
  const second = await r.plugin.search({ query, offset: first.tracks.length });
  assert.equal(second.tracks[0].id, "51");
  assert.equal(second.total, 102);
  assert.equal(second.more, false);
  await r.plugin.search({ query });
  assert.equal(gdCalls(r).length, 3);
});

test("gd 前缀只查 GD 三个目录，跨库查询复用缓存并保留网易云原生记录", async () => {
  const r = await runtime({ gdSearch:"true", intlSearch:"true" });
  r.env.reply = url => {
    if (url.startsWith(gdApi)) {
      const source = new URL(url).searchParams.get("source");
      if (source === "joox") return [jooxRow];
      if (source === "bilibili") return [biliRow];
      return [
        {source,id:"45",name:"Original",artist:["Band"]},
        {source,id:"46",name:"Another",artist:["Band"]},
        {source,id:"42&bad=1",name:"Bad"},
        {...jooxRow,id:"47",name:"Wrong source"},
      ];
    }
    if (url.includes("itunes.apple.com")) return {results:[]};
    if (url.includes("deezer.com")) return {data:[]};
    return {code:200,result:{songs:[{id:45,name:"Original title",ar:[{name:"Band"}]}],songCount:1}};
  };
  const query = "GD：Band";
  await r.plugin.suggest({query});
  for (const kind of ["artists","albums","playlists"]) await r.plugin.search({query,kind});
  const gd = await r.plugin.search({query});
  assert.equal(r.requests.length,3);
  const params = r.requests.map(x=>new URL(x.url).searchParams);
  assert.deepEqual(params.map(q=>q.get("source")).sort(),["bilibili","joox","netease"]);
  assert.ok(params.every(q=>q.get("types")==="search" && q.get("name")==="Band"));
  assert.ok(r.requests.every(x=>x.init.credentials==="omit" && !x.init.headers));
  assert.equal(gd.tracks.length,4);
  const native = gd.tracks.find(x=>x.id==="gd:gdn:45");
  assert.equal(native.url,"https://music.163.com/song?id=45");
  assert.equal(native.unavailable,true);
  assert.equal((await r.plugin.search({query:"gdn: Band"})).tracks.length,2);
  const mixed = await r.plugin.search({query:"Band"});
  assert.ok(mixed.tracks.some(x=>x.id==="45" && !x.unavailable));
  assert.ok(mixed.tracks.some(x=>x.id==="gd:gdn:46"));
  assert.ok(!mixed.tracks.some(x=>x.id==="gd:gdn:45"));
  assert.equal(gdCalls(r).length,3);
});

test("GD 单独搜索部分服务不可用时标出缺失目录，不回退到网易云或国际搜索", async () => {
  const r = await runtime();
  r.env.reply = url => new URL(url).searchParams.get("source")==="joox" ? [jooxRow] : new Error("offline");
  const result = await r.plugin.search({query:"gd: Outside"});
  assert.equal(result.tracks.length,1);
  assert.match(r.toasts[0],/Bilibili.*GD NetEase/);
  assert.equal(gdCalls(r).length,3);
  assert.equal(r.requests.length,3);
});

test("混合搜索把同名歌曲排在目标艺人之后，简繁去重并按 Apple 曲目 ID 合并各区", async () => {
  const r = await runtime({ gdSearch: "true", intlSearch: "true" });
  const cover = "https://is1-ssl.mzstatic.com/image/thumb/test/100x100.jpg";
  r.env.reply = url => {
    const u = new URL(url);
    if (url.startsWith(gdApi)) return u.searchParams.get("source") === "joox" ? [
      { ...jooxRow, id: "a", name: "風鈴", artist: ["林樂"] },
      { ...jooxRow, id: "b", name: "春風", artist: ["林樂"] },
    ] : [];
    if (u.hostname === "itunes.apple.com") {
      const region = u.searchParams.get("country");
      if (region === "HK") return { results: [
        { trackId: 70, trackName: "聽雨", artistName: "林樂", artworkUrl100: cover },
        { trackId: 71, trackName: "風鈴 (Live)", artistName: "林樂", artworkUrl100: "https://is1.mzstatic.com.bad.test/image/x" },
      ] };
      if (region === "TW") return { results: [{ trackId: 72, trackName: "风铃", artistName: "林乐" }] };
      if (region === "US") return { results: [{ trackId: 73, trackName: "林乐", artistName: "Band" }] };
      return { results: [{ trackId: 70, trackName: "Rain", artistName: "Lin Yue" }] };
    }
    if (u.hostname === "api.deezer.com") return { data: [] };
    const songs = ["春风", "夜色", "月光"].map((name, i) => ({ name, id: i + 1, ar: [{ name: "林乐" }] }));
    return { code: 200, result: { songs, songCount: songs.length } };
  };
  const result = await r.plugin.search({ query: "林乐" });
  const tracks = json(result.tracks);
  assert.deepEqual(tracks.slice(0, 5).map(x => x.id), ["1","gd:joox:a","2","gd:hk:70","3"]);
  assert.equal(tracks[1].name, "風鈴 · JOOX");
  assert.equal(tracks[3].album.imageUrl, cover);
  assert.equal(tracks.find(x => x.id === "gd:hk:71").album.imageUrl, undefined);
  assert.equal(result.total, 7);
  assert.equal(tracks.at(-1).id, "gd:apple:73");
  assert.equal(r.requests.length, 9);
  const tw = await r.plugin.search({ query: "tw: 林乐" });
  assert.equal(tw.tracks[0].url, "https://music.apple.com/tw/song/72");
  assert.equal(r.requests.length, 9);
});

test("歌名与歌手组合支持双向输入，优先完整匹配，保留连字符与演唱会版本", async () => {
  const r = await runtime({ gdSearch: "true" });
  const terms = [];
  r.env.reply = (url, init, body) => {
    if (!url.startsWith(gdApi)) {
      terms.push(body.s);
      return { code: 200, result: { songs: [{id:1,name:"Day-Dream (Live)",ar:[{name:"Band"}]}],songCount:1 } };
    }
    if (new URL(url).searchParams.get("source") !== "joox") return [];
    return [
      { ...jooxRow, name:"Day-Dream", artist:["Other"] },
      { ...jooxRow, id:"exact", name:"Day-Dream" },
    ];
  };
  for (const query of ["Day-Dream - Band", "Band — Day-Dream"]) {
    r.env.now = (r.env.now ?? Date.now()) + 11000;
    const { tracks } = await r.plugin.search({ query });
    assert.deepEqual(json(tracks).map(x => x.id), ["gd:joox:exact", "1", "gd:joox:fixture+A=="]);
  }
  assert.deepEqual(terms, ["Day-Dream Band", "Band Day-Dream"]);
});

test("ext 只搜外站，搜索建议及其他标签不广播；合并缓存翻页且不会反复加载同一页", async () => {
  const r = await runtime();
  const query = "ext：Band";
  r.env.reply = url => {
    const u = new URL(url);
    if (url.startsWith(gdApi)) return u.searchParams.get("source") === "joox" ?
      Array.from({length:30}, (_,i) => ({ ...jooxRow, id:"track"+i, name:"Track "+i })) : [];
    if (u.hostname === "api.deezer.com") return { data:[{ id:1,title:"Other",artist:{name:"Band"} }] };
    if (u.hostname === "itunes.apple.com") return { results:[] };
    throw new Error("unexpected request");
  };
  await r.plugin.suggest({ query });
  for (const kind of ["albums","artists","playlists"]) assert.equal((await r.plugin.search({ query,kind }))[kind].length,0);
  assert.equal(r.requests.length,0);
  const a = await r.plugin.search({ query });
  assert.equal(a.tracks.length,30);
  assert.equal(a.more,true);
  assert.equal(a.total,undefined);
  assert.equal(r.requests.length,5);
  const b = await r.plugin.search({ query, offset:30 });
  assert.equal(b.tracks.length,1);
  assert.equal(b.more,true);
  assert.equal(r.requests.length,5);
  const c = await r.plugin.search({ query, offset:31 });
  assert.equal(c.more,false);
  assert.equal(c.tracks.length,0);
  assert.equal(c.total,31);
  assert.equal(r.requests.length,6);
  assert.ok(r.requests.every(x=>x.init.credentials==="omit" && !x.init.headers));
  assert.ok([...a.tracks,...b.tracks].every(x=>x.unavailable && x.id.startsWith("gd:")));
});

test("网易云翻完还能继续加载其他曲库，重试同一偏移量保持一致，不吞掉可用的外站版本", async () => {
  const r = await runtime({ gdSearch:"true" });
  const query = "Band";
  r.env.reply = (url, init, body) => {
    if (!url.startsWith(gdApi)) {
      assert.equal(body.offset,0);
      return {code:200,result:{songs:[{id:1,name:"Song 0",ar:[{name:"Band"}],privilege:{st:-1}}],songCount:1}};
    }
    const p = new URL(url).searchParams;
    if (p.get("source") !== "joox") return [];
    const songs = Array.from({length:33},(_,i)=>({ ...jooxRow, name:"Song "+i, id:"s"+i }));
    return p.get("pages") === "1" ? songs.slice(0,30) : songs.slice(29);
  };
  const a = await r.plugin.search({query});
  assert.equal(a.tracks.length,31);
  assert.equal(a.more,true);
  assert.ok(a.tracks.some(x=>x.id==="gd:joox:s0"));
  const getter = () => r.plugin.search({query,offset:a.tracks.length});
  const [b, retry] = await Promise.all([getter(),getter()]);
  assert.deepEqual(json(b),json(retry));
  assert.deepEqual(json(b.tracks).map(x=>x.id),["gd:joox:s30","gd:joox:s31","gd:joox:s32"]);
  assert.equal(b.more,false);
  assert.equal(b.total,34);
  assert.equal(r.requests.length,5);
  await assert.rejects(r.plugin.search({ query,offset:99 }), /重新搜索/);
});

test("目录支持单独搜索，外站菜单只打开校验后的原平台链接，不调用网易云播放或上报", async () => {
  const r = await runtime();
  r.env.reply = url => new URL(url).searchParams.get("source") === "joox" ? [jooxRow] : [biliRow];
  const results = await r.plugin.search({ query: "JOOX: test" });
  const track = results.tracks[0];
  assert.equal(track.url, "https://www.joox.com/hk/single/fixture%2BA%3D%3D");
  assert.equal(r.plugin.menuAction({ id: "copy-catalog", track }).copy, track.url);
  const bili = (await r.plugin.search({ query: "bili：test" })).tracks[0];
  assert.deepEqual(json(r.plugin.trackMenu({track:bili})).map(i=>i.id), ["open-catalog", "copy-catalog"]);
  r.plugin.menuAction({ id:"open-catalog", track:{ ...bili, url:"https://invalid.example" } });
  assert.deepEqual(r.opened, ["https://www.bilibili.com/video/BV1234567890"]);
  assert.throws(()=>r.plugin.menuAction({id:"open-catalog",track:{id:"gd:bilibili:../../"}}));
  await assert.rejects(r.plugin.stream(track), /原平台/);
  await r.plugin.nowPlaying({track});
  await r.plugin.playEnded({track,played:900000});
  assert.equal((await r.plugin.lyrics(track)).lrc, "");
  assert.equal((await r.plugin.comments(track)).total, 0);
  await r.plugin.suggest({query:"joox: Test"});
  await r.plugin.search({query:"joox: Test",kind:"albums"});
  assert.equal(r.requests.length, 2);
  assert.equal(gdCalls(r).length, 2);
});

test("普通搜索默认只查网易云，显式指定网易云也不广播查询，外部故障保留网易云结果", async () => {
  const r = await runtime();
  r.env.reply = url => url.startsWith(gdApi) ? { __status: 503 } : { code: 200, result: { songs: [{id:9,name:"OK"}], songCount:1 } };
  await r.plugin.search({query:"local"});
  r.env.settings.gdSearch = "true";
  await r.plugin.search({query:"netease: local"});
  assert.equal(gdCalls(r).length,0);
  assert.equal(r.requests[1].payload.s,"local");
  assert.equal((await r.plugin.search({query:"mixed"})).tracks[0].id,"9");
  assert.equal(gdCalls(r).length,3);
});

test("网易云搜索失败或无结果时，独立显示外部目录，部分失败不丢失另一平台", async () => {
  const r = await runtime({gdSearch:"true"});
  r.env.reply = (url,init,payload) => {
    if (url.startsWith(gdApi)) return new URL(url).searchParams.get("source") === "joox" ? [jooxRow] : new Error("offline");
    return payload.s === "down" ? new Error("offline") : {code:200,result:{songs:[],songCount:0}};
  };
  for (const query of ["down","empty"]) {
    const result = await r.plugin.search({query});
    assert.equal(result.tracks.length,1);
    assert.equal(result.tracks[0].url,"https://www.joox.com/hk/single/fixture%2BA%3D%3D");
  }
});

test("GD 模式下网易云仅试听或变灰时只匹配已配置的自有曲库，不向 GD 请求受限曲目", async () => {
  const r = await runtime({
    hifiBackend:"gdstudio", gdLibrary:"subsonic", hifiServer:"https://nas.example", hifiUsername:"example",
  });
  r.env.reply = url => {
    if (url.endsWith("/eapi/song/enhance/player/url/v1")) return {code:200,data:[{...official,freeTrialInfo:{end:30}}]};
    if (url.startsWith("https://nas.example/rest/search3")) return {
      "subsonic-response":{status:"ok", searchResult3:{song:[{id:"my-copy",title:"Fixture",artist:"Artist",suffix:"flac",duration:210}]}}
    };
    throw Error("Unexpected request");
  };
  const track = r.models.track({id:42,name:"Fixture",ar:[{name:"Artist"}],dt:210000},{st:-1});
  assert.equal(track.unavailable,false);
  assert.match((await r.plugin.stream(track)).url,/^https:\/\/nas\.example\/rest\/stream\?.*id=my-copy/);
  assert.equal(r.hifi.getTrackHiFiStatus("42").backend,"subsonic");
  r.env.settings.hifiTryUnavailable="";
  assert.equal(r.models.track({id:42,name:"Fixture"},{st:-1}).unavailable,true);
  await assert.rejects(r.plugin.stream(track),{code:"unavailable"});
  assert.equal(gdCalls(r).length,0);
});

test("音质策略切换复用 GD 候选，每次重新比较官方实际返回的档位", async () => {
  const r = await gdRuntime();
  r.env.gd = { ...gdFlac, br: 740 };
  r.env.official = { ...official, type: "flac", url: "https://m8.music.126.net/high.flac", level: "hires", br: 2000000 };
  const play = () => r.plugin.stream({ id: "723" });
  assert.equal((await play()).quality,"lossless");
  assert.match(r.toasts.at(-1),/FLAC\s+<.*Hi-Res.*→\s+GD$/);
  r.env.settings.gdStrategy = "best";
  assert.equal((await play()).url,r.env.official.url);
  assert.equal(r.hifi.getTrackHiFiStatus("723").source,"netease");
  r.plugin.menuAction({ id:"hifi-status",track:{id:"723"} });
  assert.match(r.toasts.at(-1),/→\s+网易云音乐$/);
  r.env.official.level = "lossless";
  assert.match((await play()).url,/mock\.flac/);
  assert.match(r.toasts.at(-1),/FLAC\s+=/);
  assert.equal(gdCalls(r).length,1);
  r.env.settings.gdStrategy="official";
  assert.equal((await play()).url,r.env.official.url);
  await r.plugin.stream({id:"725"});
  assert.equal(gdCalls(r).length,1);
});

test("自动选择比较有损码率、无损格式和未知规格，不把请求档位当实测结果", async () => {
  const r = await gdRuntime({gdStrategy:"best", hifiLosslessOnly:"", quality:"hires"});
  r.env.gd = {url:"https://m7.music.126.net/alt.mp3",br:192};
  assert.equal((await r.plugin.stream({id:"1"})).url,official.url);
  assert.match(r.toasts.at(-1),/192 kbps.*<.*320 kbps/);
  r.env.official={...official,br:128000};
  assert.match((await r.plugin.stream({id:"1"})).url,/alt\.mp3/);
  r.env.official={...official,type:"flac",level:"lossless"};
  assert.equal((await r.plugin.stream({id:"1"})).url,official.url);
  r.env.gd={...gdFlac,br:999};
  assert.equal((await r.plugin.stream({id:"2"})).quality,"hires");
  r.env.official={...official,type:"flac",level:""};
  await r.plugin.stream({id:"2"});
  assert.match(r.toasts.at(-1),/无法比较/);
  r.env.official=official;
  await r.plugin.stream({id:"2"});
  assert.match(r.toasts.at(-1),/Hi-Res.*>.*MP3/);
});

test("国际曲库独立开关、地区、翻页与歌曲链接，只保留目录字段", async () => {
  const r=await runtime({intlSearch:"true"});
  r.env.reply=url=>{
    const u=new URL(url);
    if (u.hostname==="itunes.apple.com") {
      const region=u.searchParams.get("country");
      if (region==="HK") return {results:Array.from({length:31},(_,i)=>({trackId:1204+i,trackName:"HK "+i,artistName:"Artist"}))};
      return {results:[{trackName:"External "+region,artistName:"Artist",collectionName:"Album",trackTimeMillis:172000,trackId:region==="JP"?5678:1234,previewUrl:"https://untrusted.invalid/audio"}]};
    }
    if(u.hostname==="api.deezer.com") return {data:[{id:"5678",title:"Track",artist:{name:"Band"},album:{title:"Records"},duration:201,preview:"https://untrusted.invalid/audio"}]};
    return {code:200,result:{songs:[],songCount:0}};
  };
  const hits=await r.plugin.search({query:"Title + Artist"});
  assert.equal(gdCalls(r).length,0);
  assert.deepEqual(json(hits.tracks).map(x=>x.url),["https://music.apple.com/us/song/1234","https://music.apple.com/jp/song/5678","https://www.deezer.com/track/5678"]);
  assert.equal(hits.tracks[2].duration,201000);
  assert.doesNotMatch(JSON.stringify(hits),/untrusted|preview/);
  const first=await r.plugin.search({query:"hk: Title + Artist"});
  assert.equal(first.tracks.length,30);
  assert.equal(first.more,true);
  const calls=r.requests.length;
  const hk=await r.plugin.search({query:"hk: Title + Artist",offset:30});
  assert.equal(r.requests.length,calls);
  assert.equal(hk.more,false);
  assert.equal(hk.tracks.length,1);
  assert.equal(hk.tracks[0].url,"https://music.apple.com/hk/song/1234");
  const last=r.requests.at(-1);
  assert.equal(new URL(last.url).searchParams.get("limit"),"200");
  assert.equal(new URL(last.url).searchParams.get("term"),"Title + Artist");
  assert.equal(last.init.credentials,"omit");
  assert.equal(last.init.headers,undefined);
});

test("仅提供原站搜索的平台使用固定域名，用户操作前不发出请求",async()=>{
  const r=await runtime({gdSearch:"true",intlSearch:"true"});
  for (const [key,host] of Object.entries({qq:"y.qq.com",kuwo:"www.kuwo.cn",spotify:"open.spotify.com",yt:"music.youtube.com",tidal:"tidal.com",qobuz:"www.qobuz.com"})){
    const {tracks}=await r.plugin.search({query:key+": Test & Test#1"});
    assert.equal(tracks.length,1);
    assert.equal(new URL(tracks[0].url).hostname,host);
    assert.match(tracks[0].url,/Test%20%26%20Test%231/);
    assert.equal(tracks[0].unavailable,true);
    assert.equal(r.plugin.menuAction({id:"copy-catalog",track:tracks[0]}).copy,tracks[0].url);
  }
  assert.equal(r.requests.length,0);
  assert.equal(r.opened.length,0);
});
