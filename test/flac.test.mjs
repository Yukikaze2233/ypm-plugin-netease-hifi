import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { describe, localFile, upload, UploadError } from "../scripts/flac.mjs";

function fixture() {
  const length = n => {
    const buf = Buffer.alloc(4);
    buf.writeUInt32LE(n);
    return buf;
  };
  const field = s => Buffer.concat([length(Buffer.byteLength(s)),Buffer.from(s)]);
  const tags = Buffer.concat([field("test"),length(3),field("title=测试"),
    field("ARTIST=Artist"), field("ALBUM=Album")]);
  const header = Buffer.alloc(46);
  header.write("fLaC");
  header[7] = 34;
  header.writeUInt16BE(4096, 8);
  header.writeUInt16BE(4096, 10);
  header.writeBigUInt64BE((44100n<<44n) | (1n<<41n) | (15n<<36n) | 44100n,18);
  header[42] = 132;
  header.writeUIntBE(tags.length,43,3);
  return Buffer.concat([header, tags, Buffer.from([255,248,1,2,3,4]), Buffer.alloc(5000)]);
}

test("FLAC reads STREAMINFO and UTF-8 tags and hashes the complete file", async () => {
  const bytes = fixture();
  const f = await describe(new Blob([bytes]), "demo.flac");
  assert.deepEqual([f.rate,f.bits,f.duration,f.song,f.artist,f.album],[44100,16,1,"测试","Artist","Album"]);
  assert.equal(f.md5,createHash("md5").update(bytes).digest("hex"));
});

test("refuse URL, network share, alternate data stream, renamed MP3 and truncated headers", async () => {
  for (const p of ["https://example.org/a.flac","\\\\server\\share\\demo.flac","C:\\x:a.flac"]) {
    await assert.rejects(localFile(p), UploadError);
  }
  for (const data of [Buffer.from("ID3"),fixture().subarray(0,60),Buffer.alloc(1024)]) {
    await assert.rejects(describe(new Blob([data]),"demo.flac"), UploadError);
  }
  await assert.rejects(describe(new Blob([fixture()]),"demo.mp3"), UploadError);
});

async function setup(options = {}) {
  const bytes = fixture();
  const file = await describe(new Blob([bytes]),"demo.flac");
  const calls = [];
  let sent = 0;
  const client = {
    check: () => {
      if (options.switched && calls.length >= 2) throw new UploadError("switched");
    },
    send: async (url, init) => {
      sent++;
      const u = new URL(url);
      assert.equal(u.origin,"https://nosup-jd1.127.net");
      assert.ok(u.pathname.endsWith("/one%2Ftwo"));
      assert.equal(init.redirect,"error");
      assert.equal(init.headers["x-nos-token"],"upload-fixture");
      assert.equal(new Headers(init.headers).has("cookie"),false);
      assert.deepEqual(Buffer.from(await init.body.arrayBuffer()), bytes);
      return {ok:true, json:async()=>({offset:options.short ? 1 : file.size})};
    },
    request: async (path, p) => {
      calls.push(path);
      switch (path) {
        case "/api/cloud/upload/check":
          assert.equal(p.length,file.size);
          assert.equal(p.md5,file.md5);
          return {code:200,needUpload:!options.dedup,songId:100};
        case "/api/nos/token/alloc":
          return {code:200,result:{resourceId:"321",objectKey:"one/two",token:"upload-fixture"}};
        case "/api/upload/cloud/info/v2":
          assert.equal(p.songid,"100");
          assert.equal(p.song,"测试");
          assert.equal(p.bitrate,file.bitrate);
          assert.equal(p.resourceId,"321");
          return {code:200,songId:202};
        case "/api/cloud/pub/v2":
          assert.equal(p.songid,"202");
          return {code:options.reject ? 400 : 200};
        case "/api/v1/cloud/get/byids":
          assert.deepEqual(p.songIds,["202"]);
          return {code:200,data:[{songId:202,fileName:"demo.flac",fileSize:options.wrong ? 5 : file.size}]};
        default: throw Error("Unexpected path");
      }
    },
  };
  return { run: () => upload(file,client), calls, sent:()=>sent };
}

test("send unchanged bytes once, verify cloud record, skip transfer when server confirms existing data", async () => {
  for (const dedup of [true,false]) {
    const r = await setup({dedup});
    assert.equal(await r.run(),"202");
    assert.equal(r.sent(),dedup ? 0 : 1);
    assert.equal(r.calls.length,5);
  }
});

test("session change, partial upload, failed publish or mismatched file stop before any playlist action", async () => {
  for (const [key,count] of [["switched",2],["short",2],["reject",4],["wrong",5]]) {
    const r = await setup({[key]:true});
    await assert.rejects(r.run(), UploadError);
    assert.equal(r.calls.length,count);
    assert.ok(r.sent() <= 1);
  }
});
