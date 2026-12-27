// APNG 拆帧：把一份 APNG 里每一帧切出来，变成一张**合法的静态 PNG**。
//
// 不自己写 inflate —— 每帧的压缩数据（fdAT / IDAT 的负载）本来就是一份 zlib 流，
// 只要把 IHDR 的宽高改成那一帧矩形的宽高，别的字段原样保留，再补齐 CRC，
// 就是一张浏览器能直接解的 PNG。像素由浏览器（或测试里的 upng）去解，
// 这里只做块手术：分组、拼装、算 CRC。
//
// 与「GIF 拆帧」对称：那个用 omggif 解像素，这个把解码交给浏览器 ——
// APNG 没有等价的纯 JS 解码器可用（upng 的 decode 对调色板 APNG 不可信，最后一帧还不填）。

import { readChunks, inspectApng } from "./apng.js";

/** 一次最多切这么多帧（跟 gifdecode 的 MAX_FRAMES 一致） */
export const MAX_FRAMES = 60;

/** 这些块跟着走，否则颜色会被浏览器按另一套解释 */
const CARRY = ["PLTE", "tRNS", "iCCP", "sRGB", "gAMA", "cHRM"];

const SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

const CRC_TABLE = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c;
  }
  return t;
})();

/** PNG 块用的 CRC-32（多项式 0xedb88320，初值与末值都取反） */
export function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function u32(v) {
  return new Uint8Array([(v >>> 24) & 0xff, (v >>> 16) & 0xff, (v >>> 8) & 0xff, v & 0xff]);
}

/** 拼一个完整块：长度 + 类型 + 数据 + CRC */
export function makeChunk(type, body) {
  const data = body instanceof Uint8Array ? body : new Uint8Array(body);
  const typeBytes = new Uint8Array([...type].map((ch) => ch.charCodeAt(0)));
  const typed = new Uint8Array(4 + data.length);
  typed.set(typeBytes, 0);
  typed.set(data, 4);
  const out = new Uint8Array(12 + data.length);
  out.set(u32(data.length), 0);
  out.set(typed, 4);
  out.set(u32(crc32(typed)), 8 + data.length);
  return out;
}

function concat(parts) {
  let total = 0;
  for (const p of parts) total += p.length;
  const out = new Uint8Array(total);
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

/** 把 IHDR 的宽高换成这一帧的矩形宽高，其余字段（位深、色彩类型、压缩、滤波、隔行）原样 */
function frameHeader(ihdrBody, width, height) {
  const body = ihdrBody.slice();
  body.set(u32(width), 0);
  body.set(u32(height), 4);
  return body;
}

/** 一张静态 PNG：签名 + IHDR + 携带块 + IDAT + IEND */
function buildPng(ihdrBody, carryChunks, data) {
  const parts = [new Uint8Array(SIGNATURE), makeChunk("IHDR", ihdrBody)];
  for (const c of carryChunks) parts.push(makeChunk(c.type, c.body));
  parts.push(makeChunk("IDAT", concat(data)));
  parts.push(makeChunk("IEND", new Uint8Array(0)));
  return concat(parts);
}

/**
 * 把 APNG 切成每帧一张静态 PNG。
 * @param {Uint8Array|ArrayBuffer} bytes
 * @param {{maxFrames?:number}} opts
 * @returns {{width:number,height:number,plays:number|null,total:number,
 *   frames:Array<{index:number,x:number,y:number,w:number,h:number,dispose:number,blend:number,delay:number,isDefault:boolean,png:Uint8Array}>,
 *   truncated:boolean}}
 */
export function framePngs(bytes, { maxFrames = MAX_FRAMES } = {}) {
  const src = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const info = inspectApng(src); // 签名不对 / 块越界 在这里抛
  const chunks = readChunks(src);
  const ihdr = chunks.find((c) => c.type === "IHDR");
  if (!ihdr) throw new Error("没有 IHDR");

  const carry = chunks
    .filter((c) => CARRY.includes(c.type))
    .map((c) => ({ type: c.type, body: c.body }));

  // 静态 PNG：整份文件就是那一帧
  if (info.plays === null) {
    return {
      width: info.width,
      height: info.height,
      plays: null,
      total: 1,
      truncated: false,
      frames: [
        {
          index: 0,
          x: 0,
          y: 0,
          w: info.width,
          h: info.height,
          dispose: 0,
          blend: 0,
          delay: 0,
          isDefault: true,
          png: src.slice(),
        },
      ],
    };
  }

  const total = info.frames;
  const limit = Math.max(1, Math.min(total, maxFrames));
  const buckets = [];
  let cur = -1;
  let idatForDefault = [];

  for (const c of chunks) {
    if (c.type === "fcTL") {
      if (buckets.length >= limit) break;
      const rect = info.rects[buckets.length];
      buckets.push({
        index: buckets.length,
        x: rect.x,
        y: rect.y,
        w: rect.width,
        h: rect.height,
        dispose: rect.dispose,
        blend: rect.blend,
        delay: info.delays[buckets.length] ?? 0,
        isDefault: buckets.length === 0 && info.firstIsDefault,
        parts: [],
      });
      cur = buckets.length - 1;
    } else if (c.type === "fdAT") {
      if (cur < 0) throw new Error("第一块 fcTL 之前就出现了 fdAT");
      // fdAT 的前 4 字节是序号，后面才是帧数据
      buckets[cur].parts.push(c.body.subarray(4));
    } else if (c.type === "IDAT" && info.firstIsDefault) {
      idatForDefault.push(c.body);
    }
  }

  if (!buckets.length) throw new Error("这个 APNG 里没有帧");
  if (buckets[0].isDefault) buckets[0].parts = idatForDefault;

  for (const f of buckets) {
    if (!f.parts.length) throw new Error(`第 ${f.index + 1} 帧没有数据`);
    f.png = buildPng(frameHeader(ihdr.body, f.w, f.h), carry, f.parts);
  }

  return {
    width: info.width,
    height: info.height,
    plays: info.plays,
    total,
    truncated: limit < total,
    frames: buckets.map(({ parts, ...rest }) => rest),
  };
}
