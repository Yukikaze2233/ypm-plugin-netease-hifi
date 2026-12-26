// Original file only. No playback URLs, conversion or temporary audio files.
import { openAsBlob } from "node:fs";
import { lstat, realpath } from "node:fs/promises";
import { basename, extname } from "node:path";
import { createHash } from "node:crypto";

const bucket = "jd-musicrep-privatecloud-audio-public";
const origin = "https://nosup-jd1.127.net";
export class UploadError extends Error {}

function ensure(ok, message = "文件不是受支持的完整 FLAC，或元数据损坏。") {
  if (!ok) throw new UploadError(message);
}

function comments(data) {
  const out = {};
  let at = 0;
  const number = () => {
    ensure(at + 4 <= data.length);
    const n = data.readUInt32LE(at);
    at += 4;
    return n;
  };
  const vendor = number();
  at += vendor;
  const count = number();
  ensure(count <= 50000);
  for (let i = 0; i < count; i++) {
    const size = number();
    ensure(at + size <= data.length);
    if (size < 8192) {
      const match = /^(TITLE|ARTIST|ALBUM)=(.*)$/i.exec(data.toString("utf8", at, at + size));
      if (match) {
        const key = match[1].toLowerCase();
        const value = match[2].replace(/[\0-\x1f\x7f]/g, " ").trim().slice(0, 240);
        if (value && !out[key]) out[key] = value;
      }
    }
    at += size;
  }
  return out;
}

export async function describe(blob, filename) {
  ensure(extname(filename).toLowerCase() === ".flac" && basename(filename) === filename);
  const slice = async (at, size) => Buffer.from(await blob.slice(at, at + size).arrayBuffer());
  const h = await slice(0, 42);
  ensure(h.length === 42 && h.toString("ascii", 0, 4) === "fLaC" &&
    (h[4] & 127) === 0 && h.readUIntBE(5, 3) === 34 && h.readUInt16BE(8) >= 16);
  const info = h.readBigUInt64BE(18);
  const rate = Number(info >> 44n);
  const bits = Number(info >> 36n & 31n) + 1;
  const samples = Number(info & 0xfffffffffn);
  ensure(rate > 0 && bits >= 4 && samples > 0);
  let end = !!(h[4] & 128), at = 42, tags = {};
  for (let i = 0; !end; i++) {
    const block = await slice(at, 4);
    ensure(i < 1024 && block.length === 4);
    const kind = block[0] & 127, size = block.readUIntBE(1, 3);
    end = !!(block[0] & 128);
    at += 4;
    ensure(kind > 0 && kind < 127 && at + size < blob.size);
    if (kind === 4) tags = comments(await slice(at, size));
    at += size;
  }
  const frame = await slice(at, 6);
  ensure(frame.length === 6 && frame[0] === 255 && (frame[1] & 254) === 248);
  const duration = samples / rate;
  const hash = createHash("md5");
  for await (const chunk of blob.stream()) hash.update(chunk);
  return { blob, filename, rate, bits, duration, size: blob.size,
    bitrate: String(Math.round((blob.size - at) * 8 / duration)), md5: hash.digest("hex"),
    song: tags.title || filename.slice(0, -5), artist: tags.artist || "", album: tags.album || "" };
}

export async function localFile(path) {
  const valid = p => /^[a-z]:[\\/][^:\0]*\.flac$/i.test(p);
  ensure(valid(path), "请选择本机磁盘上的 FLAC 文件。");
  const actual = await realpath(path);
  ensure(valid(actual) && (await lstat(path)).isFile() && actual.toLowerCase() === path.toLowerCase(),
    "请选择本机的原始文件，不支持链接或共享路径。");
  return describe(await openAsBlob(actual, {type:"audio/flac"}), basename(actual));
}

function songId(value) {
  ensure((typeof value === "string" || Number.isSafeInteger(value)) && /^[1-9]\d*$/.test(value),
    "网易云未返回有效歌曲编号，已停止。");
  return String(value);
}

async function putAudio(file, token, send) {
  ensure(token.token && typeof token.objectKey === "string" &&
    !["", ".", ".."].includes(token.objectKey), "上传凭证不完整。");
  const url = origin + "/" + bucket + "/" + encodeURIComponent(token.objectKey) +
    "?offset=0&complete=true&version=1.0";
  const response = await send(url, {
    method: "POST", redirect: "error", signal: AbortSignal.timeout(300000),
    headers: { "x-nos-token": token.token, "Content-MD5": file.md5,
      "Content-Type": "audio/flac", "Content-Length": String(file.size) },
    body: file.blob,
  });
  ensure(response.ok, "音频上传失败，HTTP " + response.status);
  const result = await response.json();
  ensure(!result.errCode && Number(result.offset) === file.size, "网易云未确认收到完整文件。");
}

// No write retries. A delayed or unexpected readback must not favorite another edition.
export async function upload(file, { request, send, check, progress = () => {} }) {
  const { md5, bitrate, filename, size, song, artist, album } = file;
  const call = async (path, body) => {
    check();
    const res = await request(path, body);
    ensure(res?.code === 200, "网易云没有确认请求成功。");
    return res;
  };
  progress("正在检查云盘文件…");
  const checked = await call("/api/cloud/upload/check", {
    bitrate, ext: "", length: size, md5, songId: "0", version: 1,
  });
  const firstId = songId(checked.songId);
  ensure(typeof checked.needUpload === "boolean", "无法判断是否需要上传文件。");
  const { result } = await call("/api/nos/token/alloc", {
    bucket, ext: "flac", filename, local: false, nos_product: 3, type: "audio", md5,
  });
  ensure(result?.resourceId && (typeof result.resourceId === "string" || Number.isSafeInteger(result.resourceId)),
    "无法获取网易云上传凭证。");
  if (checked.needUpload) {
    progress("正在原样上传 FLAC…");
    check();
    await putAudio(file, result, send);
  }
  progress("正在将文件加入云盘…");
  const added = await call("/api/upload/cloud/info/v2", {
    md5, songid: firstId, filename, song, artist, album, bitrate, resourceId: result.resourceId,
  });
  const id = songId(added.songId);
  await call("/api/cloud/pub/v2", { songid: id });
  progress("云盘已接受请求，正在核对歌曲编号、文件名和大小…");
  for (let i = 0; i < 3; i++) {
    if (i) await new Promise(resolve => setTimeout(resolve, 1200));
    const { data } = await call("/api/v1/cloud/get/byids", { songIds:[id] });
    const item = data?.find(x => String(x.songId) === id);
    if (!item) continue;
    ensure(item.fileName === filename && Number(item.fileSize) === size &&
      (!item.md5 || String(item.md5).toLowerCase() === md5),
      "云盘已接受请求，文件信息不一致。未操作歌单，请先在云盘核实。");
    return id;
  }
  throw new UploadError("云盘已接受请求，但尚未查到新文件。未操作歌单，请稍后刷新云盘。");
}
