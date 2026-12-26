// 资料库 library 导出（tracks/albums 委托与包装）与关注歌手 followedArtists（含 images 三档）。
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import test from "node:test";

// vm 上下文里的对象原型属于另一个 realm，先 JSON 化再做严格比较。
const json = (x) => JSON.parse(JSON.stringify(x));

const root = fileURLToPath(new URL("../", import.meta.url));

async function runtime() {
  const store = new Map();
  const requests = [];
  let payload;
  const env = { status: 200, reply: null };
  const context = vm.createContext({
    URL, URLSearchParams, AbortSignal, console,
    setTimeout: (fn, ms) => setTimeout(fn, Math.min(ms, 1)),
    host: {
      setting: key => env.settings?.[key] || "",
      files: { readText: key => key === "cloud-labels-42.json" ? JSON.stringify(env.labels || {}) : null },
      t: (message) => message,
      storage: { get: (key) => store.get(key), set: (key, value) => store.set(key, value), remove: (key) => store.delete(key) },
      crypto: { md5: () => "fixture", aesEcbEncrypt: (_, text) => { payload = JSON.parse(text.split("-36cd479b6b5-")[1]); return "fixture"; } },
      signInPrompt: () => {},
      ui: { toast: message => { env.toast = message; } },
    },
    fetch: async (url) => {
      // 并发调用会覆盖共享的 payload，进入时同步快照。
      const params = payload;
      requests.push({ url, payload: params });
      const body = env.reply ? env.reply(params, url) : { code: 200 };
      const cookies = env.setCookies?.(params, url) || [];
      return { ok: env.status === 200, status: env.status, headers: { getSetCookie: () => cookies }, json: async () => body };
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
  return { env, store, requests, plugin: main.namespace, models: modules.get(path.join(root, "models.js")).namespace };
}

function login(r) {
  r.store.set("cookies", { MUSIC_U: "fixture-session" });
  r.store.set("account", { id: "42", name: "测试用户" });
}

test("云盘别名单独展示 MV 和原声，查找不覆盖原声播放与红心编号", async () => {
  const r = await runtime();
  login(r);
  r.env.settings = { intlSearch:"true" };
  r.env.labels = { "321": { original:"untagged", name:"MV · Example", searchTitle:"Example",
    duration:244000, artists:[{name:"Singer"}] } };
  const written = [];
  r.env.reply = (data, url) => {
    if (url.endsWith("/cloud/get")) return {code:200, count:1, data:[
      {songId:321,songName:"untagged",simpleSong:{dt:244000}},
    ]};
    if (url.endsWith("/cloudsearch/pc")) return {code:200, result:{
      songCount:1, songs:[{id:678,name:"Example",dt:226000,ar:[{name:"Singer"}],privilege:{st:0,pl:0}}]
    }};
    if (url.endsWith("/radio/like")) {
      written.push(data.trackId);
      return { code:200 };
    }
    if (url.endsWith("/player/url/v1")) {
      const songId = JSON.parse(data.ids)[0];
      return { code:200, data:[{ id:songId, type:"mp3", url:"https://example.test/" + songId }] };
    }
    return {results:[], data:[]};
  };
  const r1 = await r.plugin.search({query:"example"});
  assert.deepEqual(json(r1.tracks.map(x=>x.id)), ["678","321"]);
  assert.ok(r1.tracks.every(x=>!("searchAlias" in x)));
  assert.ok(r1.tracks.some(x=>x.id==="321" && !x.unavailable && x.duration===244000 && x.name==="MV · Example"));
  assert.ok(r1.tracks.some(x=>x.id==="678" && !x.unavailable && x.duration===226000 && x.name==="Example"));
  for (const id of ["678","321"]) {
    assert.equal((await r.plugin.stream({id})).url,"https://example.test/"+id);
    await r.plugin.like({id,on:true});
  }
  assert.deepEqual(written,["678","321"]);
});

test("会员歌曲服务返回 -110 时继续尝试后续档位，保留原版编号", async () => {
  const r = await runtime();
  login(r);
  r.env.reply = p => ({code:200, data:[{id:98,code:p.level==="standard" ? 200 : -110,url:"https://example.test/"+p.level}]});
  assert.equal((await r.plugin.stream({id:"98",quality:"lossless"})).url,"https://example.test/standard");
  r.env.reply = (_,url) => url.endsWith("/account/get") ?
    {code:200,profile:{userId:42,vipType:11}} : {code:200,data:[{id:98,code:-110}]};
  await assert.rejects(r.plugin.stream({id:"98"}),e=>e.code==="unavailable"&&e.message.includes("-110"));
  assert.equal(r.requests.filter(q=>q.url.endsWith("/account/get")).length,1);
  assert.ok(r.requests.filter(q=>!q.url.endsWith("/account/get")).every(q=>q.payload.ids==='["98"]'));
});

test("扫码按轮次保留临时 Cookie，过期重建后不混用已有账号", async () => {
  const r = await runtime();
  login(r);
  let n = 0;
  r.env.setCookies = () => [
    ["temp=first; Path=/"], [], ["temp=second; Path=/"], ["flow=ok; HttpOnly"],
    ["MUSIC_U=new-session; HttpOnly", "__csrf=csrf2; Path=/"], [],
  ][n-1];
  r.env.reply = (p, url) => {
    n++;
    if (n <= 5) {
      assert.equal(p.header.MUSIC_U,undefined);
      assert.equal(r.store.get("cookies").MUSIC_U, "fixture-session");
    }
    if (n === 1 || n === 3) {
      assert.ok(url.endsWith("/unikey"));
      assert.equal(p.header.temp, undefined);
      return {code:200, unikey:"qr"+n};
    }
    if (n === 2) { assert.equal(p.header.temp,"first"); return {code:800}; }
    assert.equal(p.header.temp, "second");
    if (n === 4) return {code:801};
    assert.equal(p.header.flow, "ok");
    if (n === 5) return {code:803};
    assert.equal(p.header.MUSIC_U,"new-session");
    assert.equal(p.header.__csrf,"csrf2");
    return {code:200, profile:{ userId:52 }};
  };
  const who = await r.plugin.signIn();
  assert.equal(who.id,"52");
  assert.equal(n,6);
  assert.equal(r.store.get("cookies").MUSIC_U,"new-session");
  assert.equal(r.store.get("sessionEpoch"),1);
});

test("扫码取消保留现有用户在等待期间更新的登录", async () => {
  const r = await runtime();
  login(r);
  r.env.reply = (_,url) => {
    if (url.endsWith("/unikey")) return {code:200,unikey:"qr"};
    r.store.set("cookies",{MUSIC_U:"updated-in-flight"});
    return {code:-462};
  };
  await assert.rejects(r.plugin.signIn(),{code:"failed"});
  assert.equal(r.store.get("cookies").MUSIC_U,"updated-in-flight");
  assert.equal(r.store.get("account").id,"42");
});

test("只在同账号验证更新后重试一次，原编号和所选音质不变", async () => {
  for (const allowed of [true,false]) {
    const r = await runtime();
    login(r);
    r.env.setCookies = (p,url) => url.endsWith("/account/get") ? ["MUSIC_U=renewed; HttpOnly"] : [];
    r.env.reply = (p,url) => {
      if (url.endsWith("/account/get")) return {code:200,profile:{userId:42,vipType:11}};
      assert.equal(p.ids,'["88"]');
      assert.equal(p.level,"standard");
      return {code:200,data:[p.header.MUSIC_U==="renewed" && allowed ?
        {id:88,code:200,url:"https://example.test/full"} : {id:88,code:-110}]};
    };
    const play = r.plugin.stream({id:"88",quality:"standard"});
    if (allowed) assert.equal((await play).url,"https://example.test/full");
    else await assert.rejects(play, /会员已识别/);
    assert.equal(r.requests.length,3);
    assert.equal(r.store.get("cookies").MUSIC_U,"renewed");
  }
});

test("播放核验拒绝跨账号续用，过期登录按登录问题提示", async () => {
  for (const res of [{code:200,profile:{userId:41}},{code:301}]) {
    const r = await runtime();
    login(r);
    r.env.reply = (p,url) => url.endsWith("/account/get") ? res : {code:200,data:[{id:88,code:-110}]};
    r.env.setCookies = (p,url) => url.endsWith("/account/get") ? ["MUSIC_U=unexpected"] : [];
    await assert.rejects(r.plugin.stream({id:"88",quality:"standard"}),{code:"signIn"});
    assert.equal(r.store.get("cookies").MUSIC_U,"fixture-session");
    assert.equal(r.requests.length,2);
  }
});

test("旧的账号请求即使失败也不能注销刚完成的新登录", async () => {
  const r = await runtime();
  login(r);
  let release;
  r.env.reply = () => new Promise(resolve => { release=resolve; });
  const earlier = r.plugin.account();
  assert.equal(typeof release,"function");
  r.store.set("cookies",{MUSIC_U:"new-session"});
  r.store.set("account",{id:"61"});
  r.store.set("sessionEpoch",1);
  release({code:301});
  assert.equal((await earlier).id,"61");
  assert.equal(r.store.get("cookies").MUSIC_U,"new-session");
  assert.equal(r.store.get("account").id,"61");
});

test("不接受另一首同名曲目的播放响应", async () => {
  const r = await runtime();
  login(r);
  r.env.reply = () => ({code:200,data:[{id:99,code:200,url:"https://example.test/99"}]});
  await assert.rejects(r.plugin.stream({id:"98"}), {code:"unavailable"});
});

async function cloudFixture(options = {}) {
  const r = await runtime();
  login(r);
  r.store.set("likedListId", "555");
  r.store.set("catalogCloudIds.42", ["765"]);
  r.present = !!options.present;
  r.writes = [];
  r.env.reply = (p, url) => {
    if (url.endsWith("/radio/like")) return { code: options.error ?? 400 };
    if (url.endsWith("/cloud/get/byids")) {
      assert.deepEqual(json(p.songIds), ["765"]);
      return { code: 200, data: [{ songId: options.stale ? 123 : 765 }] };
    }
    if (url.endsWith("/playlist/detail")) {
      if (options.switch) r.store.set("account", { id: "43" });
      return { code: 200, playlist: { id: 555, specialType: options.type ?? 5,
        creator: { userId: options.owner || 42 }, trackIds: r.present ? [{ id: 765 }] : [] } };
    }
    if (url.endsWith("/playlist/manipulate/tracks")) {
      r.writes.push([p.op, p.pid, p.trackIds, p.imme]);
      if (!options.staleRead) r.present = p.op === "add";
      return { code: 200 };
    }
    if (url.endsWith("/song/like/get")) return { code: 200, ids: r.present ? [765] : [] };
    if (url.endsWith("/cloud/get")) return { code: 200, count: 2, data: [
      {songName:"Demo", songId:765, fileName:"Demo.mp3"},
      {songName:"Demo", songId:766, fileName:"Demo.flac"},
    ] };
    if (url.endsWith("/player/url/v1")) {
      return { code: 200, data: [{ url: "https://example.test/a", br:128030, sr:48000, type:"mp3", level:"standard" }] };
    }
    throw Error("Unexpected request " + url);
  };
  return r;
}

test("云盘红心 400 仅操作本人的红心歌单，回读后刷新喜欢状态", async () => {
  const r = await cloudFixture();
  for (const on of [true, true, false]) {
    await r.plugin.like({ id: "765", on });
    assert.equal((await r.plugin.isLiked({ids:["765"]}))["765"], on);
  }
  assert.deepEqual(r.writes, [["add","555",'["765"]',"true"],["del","555",'["765"]',"true"]]);
});

test("非云盘或非业务 400 不改用歌单", async () => {
  for (const [id, error] of [["123",400], ["765",301], ["765",405], ["765",500]]) {
    const r = await cloudFixture({ error });
    await assert.rejects(r.plugin.like({ id, on:true }));
    assert.equal(r.requests.length, 1);
    assert.equal(r.writes.length, 0);
  }
});

test("云盘编号失效、账号切换、错误歌单都不能触发写入", async () => {
  for (const option of [{stale:true},{switch:true},{owner:30},{type:0}]) {
    const r = await cloudFixture(option);
    await assert.rejects(r.plugin.like({id:"765", on:true}));
    assert.equal(r.writes.length, 0);
  }
});

test("回读未确认时不重复写入，不误报成功", async () => {
  const r = await cloudFixture({staleRead:true});
  await assert.rejects(r.plugin.like({id:"765", on:true}), /未能确认/);
  assert.equal(r.writes.length, 1);
});

test("同分云盘结果优先显示 FLAC，MP3 状态按播放返回值展示", async () => {
  const r = await cloudFixture();
  r.store.delete("catalogCloudIds.42");
  const hits = await r.plugin.search({query:"cloud: Demo"});
  assert.deepEqual(json(hits.tracks.map(x=>x.id)), ["766","765"]);
  await r.plugin.stream({id:"765"});
  r.env.toast = "";
  await r.plugin.menuAction({id:"hifi-status",track:hits.tracks[1]});
  assert.match(r.env.toast, /MP3 · 128 kbps · 48 kHz/);
});

// 红心歌单 555：101(甲)、102(乙+群星) 随歌单详情返回，103(甲) 走歌曲详情补齐。
function likedReply(p, url) {
  if (url.endsWith("/eapi/user/playlist")) {
    return { code: 200, more: false, playlist: [{ id: 555, specialType: 5, creator: { userId: 42 } }] };
  }
  if (url.endsWith("/eapi/v6/playlist/detail")) {
    const ids = [101, 102, 103];
    const tracks = [
      { id: 101, name: "歌一", ar: [{ id: 11, name: "歌手甲" }], al: { id: 1, name: "专辑一", picUrl: "http://p1.music.126.net/al1.jpg" }, dt: 1000 },
      { id: 102, name: "歌二", ar: [{ id: 22, name: "歌手乙" }, { id: 0, name: "群星" }], al: { id: 2, name: "专辑二" }, dt: 1000 },
    ];
    return {
      code: 200,
      playlist: { id: 555, specialType: 5, trackCount: ids.length, tracks, trackIds: ids.map((id, i) => ({ id, at: 1730000000000 - i * 1000 })) },
      privileges: [],
    };
  }
  if (url.endsWith("/eapi/v3/song/detail")) {
    return { code: 200, songs: [{ id: 103, name: "歌三", ar: [{ id: 11, name: "歌手甲" }], al: { id: 1, name: "专辑一" }, dt: 1000 }], privileges: [] };
  }
  if (url.endsWith("/eapi/radio/like")) return { code: 200 };
  throw new Error(`unexpected url: ${url}`);
}

test("无效艺人编号 0 归一为空，正常编号不受影响", async () => {
  const r = await runtime();
  assert.deepEqual(json(r.models.artist({ id: 0, name: "群星" })), { id: "", name: "群星", imageUrl: "" });
  assert.equal(r.models.artist({ id: 105 }).id, "105");
  assert.equal(r.models.artist({}).id, "");
});

test("资料库 tracks/albums 委托现有数据源并包装分页标志", async () => {
  const r = await runtime();
  login(r);
  r.env.reply = (p, url) => {
    if (url.endsWith("/eapi/album/sublist")) {
      return { code: 200, data: [{ id: 9, name: "收藏专辑", picUrl: "http://p1.music.126.net/al.jpg", artists: [{ id: 11, name: "歌手甲" }], size: 3 }] };
    }
    return likedReply(p, url);
  };
  const tracks = await r.plugin.library({ kind: "tracks", offset: 0 });
  assert.equal(json(tracks.tracks.map((t) => t.id)).join(","), "101,102,103");
  assert.equal(tracks.more, false);

  const albums = await r.plugin.library({ kind: "albums", offset: 0 });
  assert.equal(albums.albums[0].id, "9");
  assert.equal(albums.albums[0].saved, true);
  assert.equal(albums.more, false);

  // 3.2.0 只问 tracks 与 albums；别的 kind 给空页，不报错。
  const empty = await r.plugin.library({ kind: "playlists", offset: 0 });
  assert.deepEqual(json(empty.playlists), []);
  assert.equal(empty.more, false);
});

test("关注歌手列表：followedArtists 分页返回关注艺人", async () => {
  const r = await runtime();
  login(r);
  r.env.reply = (p, url) => {
    if (url.endsWith("/eapi/artist/sublist")) {
      return {
        code: 200,
        data: [
          { id: 11, name: "歌手甲", picUrl: "http://p1.music.126.net/a11.jpg" },
          { id: 0, name: "群星" },
        ],
        // 真实接口给的是 hasMore，不是 more（真机上漏读它，宿主翻完第一页就停）。
        hasMore: true,
        count: 2,
      };
    }
    return likedReply(p, url);
  };
  const page = await r.plugin.followedArtists({ offset: 50, limit: 50 });
  assert.deepEqual(json(page.artists.map((a) => [a.id, a.name, a.imageUrl])), [
    ["11", "歌手甲", "https://p1.music.126.net/a11.jpg"],
    ["", "群星", ""],
  ]);
  assert.equal(page.more, true);
  const call = r.requests.find((q) => q.url.endsWith("/eapi/artist/sublist"));
  assert.equal(call.payload.offset, 50);
  assert.equal(call.payload.limit, 50);
});

test("没有关注歌手时返回空列表且不再翻页；未登录报错", async () => {
  const r = await runtime();
  login(r);
  r.env.reply = (p, url) => (url.endsWith("/eapi/artist/sublist") ? { code: 200, data: [], hasMore: false } : likedReply(p, url));
  const page = await r.plugin.followedArtists({});
  assert.deepEqual(json(page), { artists: [], more: false });

  const guest = await runtime();
  await assert.rejects(guest.plugin.followedArtists({}), (e) => e.code === "signIn");
});

test("关注歌手最后一页 hasMore 为假时不再翻页", async () => {
  const r = await runtime();
  login(r);
  r.env.reply = (p, url) => (url.endsWith("/eapi/artist/sublist")
    ? { code: 200, data: [{ id: 11, name: "歌手甲" }], hasMore: false }
    : likedReply(p, url));
  const page = await r.plugin.followedArtists({ offset: 100, limit: 50 });
  assert.equal(page.more, false);
  assert.equal(page.artists.length, 1);
});

test("关注歌手与艺人页都带三档方形缩略，imageUrl 保持原图", async () => {
  const r = await runtime();
  login(r);
  r.env.reply = (p, url) => {
    if (url.endsWith("/eapi/artist/sublist")) {
      return { code: 200, data: [{ id: 11, name: "歌手甲", picUrl: "http://p1.music.126.net/a11.jpg" }, { id: 12, name: "歌手乙" }], hasMore: false };
    }
    if (url.endsWith("/eapi/v1/artist/11")) {
      return { code: 200, artist: { id: 11, name: "歌手甲", picUrl: "http://p1.music.126.net/a11.jpg" }, hotSongs: [] };
    }
    if (url.endsWith("/eapi/artist/albums/11")) return { code: 200, hotAlbums: [] };
    return likedReply(p, url);
  };
  const followed = await r.plugin.followedArtists({});
  assert.equal(followed.artists[0].imageUrl, "https://p1.music.126.net/a11.jpg");
  assert.deepEqual(json(followed.artists[0].images), {
    small: "https://p1.music.126.net/a11.jpg?param=256y256",
    medium: "https://p1.music.126.net/a11.jpg?param=512y512",
    large: "https://p1.music.126.net/a11.jpg?param=1024y1024",
  });
  // 没有头像的不带 images
  assert.equal(followed.artists[1].images, undefined);

  const page = await r.plugin.artist({ id: "11" });
  assert.deepEqual(json(page.artist.images), {
    small: "https://p1.music.126.net/a11.jpg?param=256y256",
    medium: "https://p1.music.126.net/a11.jpg?param=512y512",
    large: "https://p1.music.126.net/a11.jpg?param=1024y1024",
  });
});

test("插件清单要求 3.2.0 及以上", () => {
  const manifest = JSON.parse(readFileSync(path.join(root, "plugin.json"), "utf8"));
  assert.equal(manifest.minAppVersion, "3.2.0");
  // 3.2.0 的艺人标签走 followedArtists，不需要为头像聚合申请 interface3。
  assert.ok(!manifest.permissions.network.includes("interface3.music.163.com"));
});
