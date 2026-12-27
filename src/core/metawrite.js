/**
 * 元数据写回：把描述、作者、版权这一行信息写进 JPEG 的 EXIF，或 PNG 的文本块。
 *
 * 为什么单独一个模块：这是唯一"改文件但不改像素"的操作。像素管线一个字节都不碰它，
 * 它只在编码完成之后、下载之前插进去一次。
 *
 * 两个格式的处理完全不同：
 *   - JPEG 是段结构，EXIF 就是一段 APP1。做法是把所有旧的 APP1/Exif 段摘掉，
 *     在 SOI 后面重新插一段自己造的 —— 不试图去改旧段里的字段，因为旧段的方向、
 *     拍摄参数对一个刚被我们重编码过的文件已经没有意义了。
 *   - PNG 是块结构，文本走 iTXt（唯一按 UTF-8 存文本的块），插在 IEND 之前。
 */

import { inspectImage } from "./exif.js";

/** 五个字段：键、界面上的名字、EXIF 标签号、PNG 里的关键字。 */
export const FIELDS = [
  ["desc", "图像描述", 0x010e, "Description"],
  ["artist", "作者", 0x013b, "Author"],
  ["copyright", "版权", 0x8298, "Copyright"],
  ["software", "软件", 0x0131, "Software"],
  ["dateTime", "修改时间", 0x0132, "Creation Time"],
];

export const DEFAULT = {
  desc: "",
  artist: "",
  copyright: "",
  software: "",
  dateTime: "",
};

/** APP1 的长度字段是 16 位，减掉自身与 "Exif\0\0" 之后能用的上限。 */
export const MAX_TIFF = 65533 - 2 - 6;

const ENCODER = new TextEncoder();

/**
 * 修剪与兜底。只留五个已知字段，非字符串一律当空。
 * @param {object|null} meta
 */
export function normalize(meta) {
  const m = meta ?? {};
  const out = { ...DEFAULT };
  for (const [key] of FIELDS) {
    const v = m[key];
    out[key] = typeof v === "string" ? v.trim() : "";
  }
  return out;
}

/** 有没有任何一项要写。 */
export function isEmpty(meta) {
  const m = normalize(meta);
  return FIELDS.every(([key]) => !m[key]);
}

export function countOf(meta) {
  const m = normalize(meta);
  return FIELDS.filter(([key]) => m[key]).length;
}

// ---------------------------------------------------------------- JPEG / EXIF

/**
 * 造一段完整的 APP1（含标记与长度）。没有内容返回 null。
 * 结构：FF E1 | len | "Exif\0\0" | TIFF("II", 42, IFD0 偏移 8) | IFD0 | 字符串区
 * @param {object} meta
 */
export function buildApp1(meta) {
  const m = normalize(meta);
  const items = [];
  for (const [key, , tag] of FIELDS) {
    if (!m[key]) continue;
    const body = ENCODER.encode(m[key]);
    // ASCII 类型按规范以 0 结尾；中文按 UTF-8 存进去，Windows 能认，老软件会显示乱码。
    const bytes = new Uint8Array(body.length + 1);
    bytes.set(body, 0);
    items.push({ tag, bytes });
  }
  if (!items.length) return null;
  items.sort((a, b) => a.tag - b.tag);

  const count = items.length;
  const dataStart = 8 + 2 + count * 12 + 4;
  let dataLen = 0;
  for (const it of items) if (it.bytes.length > 4) dataLen += it.bytes.length;

  const tiff = new Uint8Array(dataStart + dataLen);
  const view = new DataView(tiff.buffer);

  tiff[0] = 0x49; // I
  tiff[1] = 0x49; // I，小端
  view.setUint16(2, 42, true);
  view.setUint32(4, 8, true); // IFD0 紧跟头之后
  view.setUint16(8, count, true);

  let cursor = dataStart;
  items.forEach((it, i) => {
    const e = 10 + i * 12;
    view.setUint16(e, it.tag, true);
    view.setUint16(e + 2, 2, true); // ASCII
    view.setUint32(e + 4, it.bytes.length, true);
    if (it.bytes.length <= 4) {
      tiff.set(it.bytes, e + 8);
    } else {
      view.setUint32(e + 8, cursor, true);
      tiff.set(it.bytes, cursor);
      cursor += it.bytes.length;
    }
  });
  view.setUint32(10 + count * 12, 0, true); // 没有下一个 IFD

  if (tiff.length > MAX_TIFF) {
    throw new Error(`元数据太长：${tiff.length} 字节，EXIF 一段最多 ${MAX_TIFF} 字节`);
  }

  const app1 = new Uint8Array(4 + 6 + tiff.length);
  app1[0] = 0xff;
  app1[1] = 0xe1;
  new DataView(app1.buffer).setUint16(2, 2 + 6 + tiff.length);
  app1.set([0x45, 0x78, 0x69, 0x66, 0, 0], 4);
  app1.set(tiff, 10);
  return app1;
}

/** 找出所有 APP1/Exif 段的范围（不含 SOS 之后的图像数据）。 */
function exifSegments(bytes) {
  const out = [];
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let p = 2;
  while (p + 4 <= bytes.length && bytes[p] === 0xff) {
    const marker = bytes[p + 1];
    if (marker === 0xd8 || marker === 0xd9 || (marker >= 0xd0 && marker <= 0xd7)) {
      p += 2;
      continue;
    }
    if (marker === 0xda) break;
    const len = view.getUint16(p + 2);
    if (len < 2) break;
    const end = p + 2 + len;
    if (
      marker === 0xe1 &&
      bytes[p + 4] === 0x45 &&
      bytes[p + 5] === 0x78 &&
      bytes[p + 6] === 0x69 &&
      bytes[p + 7] === 0x66
    ) {
      out.push([p, end]);
    }
    p = end;
  }
  return out;
}

export function isJpeg(bytes) {
  return bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8;
}

export function isPng(bytes) {
  return (
    bytes.length > 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  );
}

/**
 * 写 JPEG：摘掉旧 EXIF，在 SOI 之后插新的一段。
 * @param {Uint8Array} bytes
 * @param {object} meta
 */
export function writeJpegMeta(bytes, meta) {
  if (!isJpeg(bytes)) return { bytes, added: 0 };
  const app1 = buildApp1(meta);
  const drop = exifSegments(bytes);
  const skip = new Set();
  for (const [a, b] of drop) for (let i = a; i < b; i += 1) skip.add(i);

  const keep = bytes.length - skip.size;
  const out = new Uint8Array(keep + (app1 ? app1.length : 0));
  out[0] = bytes[0];
  out[1] = bytes[1];
  let w = 2;
  if (app1) {
    out.set(app1, w);
    w += app1.length;
  }
  for (let i = 2; i < bytes.length; i += 1) if (!skip.has(i)) out[w++] = bytes[i];
  return { bytes: out, added: app1 ? app1.length : 0 };
}

// ---------------------------------------------------------------- PNG / iTXt

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

export function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

const IEND = new Set(["IEND"]);

function chunkName(bytes, p) {
  return String.fromCharCode(bytes[p + 4], bytes[p + 5], bytes[p + 6], bytes[p + 7]);
}

/** 走一遍块，返回 [{ type, start, end }]。 */
function pngChunks(bytes) {
  const out = [];
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let p = 8;
  while (p + 12 <= bytes.length) {
    const len = view.getUint32(p);
    const end = p + 12 + len;
    if (end > bytes.length) break;
    const type = chunkName(bytes, p);
    out.push({ type, start: p, end, len });
    if (type === "IEND") break;
    p = end;
  }
  return out;
}

function makeChunk(type, data) {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  for (let i = 0; i < 4; i += 1) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  const crcInput = out.subarray(4, 8 + data.length);
  view.setUint32(8 + data.length, crc32(crcInput));
  return out;
}

/**
 * iTXt：keyword\0 压缩标志(0) 压缩方法(0) 语言标签\0 译名\0 正文（UTF-8）
 * 用 iTXt 而不是 tEXt，是因为 tEXt 按规范是 Latin-1，中文写进去观感上就废了。
 */
function makeItxt(keyword, text) {
  const key = ENCODER.encode(keyword);
  const body = ENCODER.encode(text);
  const data = new Uint8Array(key.length + 1 + 2 + 1 + 1 + body.length);
  data.set(key, 0);
  let p = key.length + 1;
  data[p++] = 0; // 不压缩
  data[p++] = 0; // 压缩方法
  data[p++] = 0; // 语言标签结束
  data[p++] = 0; // 译名结束
  data.set(body, p);
  return makeChunk("iTXt", data);
}

/**
 * 读 PNG 里的 iTXt / tEXt。坏 CRC 或结构不对就跳过。
 * @param {Uint8Array} bytes
 * @returns {Record<string, string>}
 */
export function readPngText(bytes) {
  const out = {};
  if (!isPng(bytes)) return out;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (const c of pngChunks(bytes)) {
    if (c.type !== "iTXt" && c.type !== "tEXt") continue;
    const data = bytes.subarray(c.start + 8, c.start + 8 + c.len);
    const want = view.getUint32(c.start + 8 + c.len);
    if (crc32(bytes.subarray(c.start + 4, c.start + 8 + c.len)) !== want) continue;
    let z = 0;
    while (z < data.length && data[z] !== 0) z += 1;
    const keyword = new TextDecoder("latin1").decode(data.subarray(0, z));
    if (!keyword) continue;
    if (c.type === "tEXt") {
      out[keyword] = new TextDecoder("latin1").decode(data.subarray(z + 1));
      continue;
    }
    let p = z + 1;
    const compressed = data[p] === 1;
    p += 2;
    while (p < data.length && data[p] !== 0) p += 1; // 语言标签
    p += 1;
    while (p < data.length && data[p] !== 0) p += 1; // 译名
    p += 1;
    if (compressed) continue; // 我们自己只写不压缩的，压缩的留给别人
    out[keyword] = new TextDecoder("utf-8").decode(data.subarray(p));
  }
  return out;
}

/**
 * 写 PNG：删掉同名关键字的旧块，在 IEND 之前插入新的 iTXt。
 * @param {Uint8Array} bytes
 * @param {object} meta
 */
export function writePngMeta(bytes, meta) {
  if (!isPng(bytes)) return { bytes, added: 0 };
  const m = normalize(meta);
  const wanted = FIELDS.filter(([key]) => m[key]).map(([key, , , kw]) => [kw, m[key]]);

  // 旧块里哪些关键字要替换
  const stale = new Set(wanted.map(([kw]) => kw));
  const chunks = pngChunks(bytes);
  const parts = [];
  let w = 0;
  parts.push(bytes.subarray(0, 8));
  w += 8;

  const fresh = wanted.map(([kw, text]) => makeItxt(kw, text));
  let added = 0;
  for (const c of chunks) {
    if (c.type === "iTXt" || c.type === "tEXt") {
      const data = bytes.subarray(c.start + 8, c.start + 8 + c.len);
      let z = 0;
      while (z < data.length && data[z] !== 0) z += 1;
      const keyword = new TextDecoder("latin1").decode(data.subarray(0, z));
      if (stale.has(keyword)) continue;
    }
    if (c.type === "IEND") {
      for (const f of fresh) {
        parts.push(f);
        w += f.length;
        added += f.length;
      }
    }
    parts.push(bytes.subarray(c.start, c.end));
    w += c.end - c.start;
  }

  const out = new Uint8Array(w);
  let p = 0;
  for (const part of parts) {
    out.set(part, p);
    p += part.length;
  }
  return { bytes: out, added };
}

/**
 * 按格式分派。认不出的格式原样返回。
 * @param {ArrayBuffer|Uint8Array} input
 * @param {object} meta
 * @param {{format?:string}} [opts]
 */
export function writeMeta(input, meta, opts = {}) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  const hint = (opts.format ?? "").toLowerCase();
  if (isPng(bytes) || hint === "png") {
    const r = writePngMeta(bytes, meta);
    return { ...r, format: "png" };
  }
  if (isJpeg(bytes) || hint === "jpeg" || hint === "jpg") {
    const r = writeJpegMeta(bytes, meta);
    return { ...r, format: "jpeg" };
  }
  return { bytes, added: 0, format: "" };
}

/** 这个格式能不能写元数据。 */
export function supports(format) {
  const f = (format ?? "").toLowerCase();
  return f === "jpeg" || f === "jpg" || f === "png";
}

/**
 * 从字节里把能认出来的那几个字段读回来。
 * JPEG 走自家 EXIF 读取器（按标签号认），PNG 走 iTXt/tEXt 的关键字。
 * 读不到的一律给空字符串，界面上就是空的。
 * @param {ArrayBuffer|Uint8Array} input
 */
export function readMeta(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  const out = { ...DEFAULT };

  if (isPng(bytes)) {
    const byWord = new Map(FIELDS.map(([key, , , word]) => [word.toLowerCase(), key]));
    for (const [word, value] of Object.entries(readPngText(bytes))) {
      const key = byWord.get(word.trim().toLowerCase());
      if (key && !out[key]) out[key] = value;
    }
    return out;
  }

  const byTag = new Map(FIELDS.map(([key, , tag]) => [tag, key]));
  for (const f of inspectImage(bytes)?.fields ?? []) {
    const key = byTag.get(f.tag);
    if (key && !out[key] && typeof f.value === "string") out[key] = f.value;
  }
  return out;
}
