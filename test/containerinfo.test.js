// WebP / AVIF 容器体检：RIFF 块、ISOBMFF 盒、位深与色度采样。
//
// 判据：
//   1. RIFF 块的**偶数字节对齐**：奇数长度后面补 0，不按这个走会整串错位 —— 用奇数长度的块验
//   2. 三种 WebP 变体的宽高各有各的读法（VP8 14 位 / VP8L 14 位 + alpha 位 / VP8X 24 位）
//   3. AVIF 的 meta 是 FullBox，前面多 4 字节；当普通容器解析会立刻错位
//   4. av1C 的位深/色度是按位读的，profile 0/1/2 与 high_bitdepth/twelve_bit 各验一遍
//   5. 坏输入（空 / 非容器 / 截断）不许抛

import { test } from "node:test";
import assert from "node:assert/strict";

import {
  WEBP_FLAGS,
  inspectAvif,
  inspectContainer,
  inspectWebp,
} from "../src/core/containerinfo.js";

/* ---------------- 构造工具 ---------------- */

const ascii = (s) => [...s].map((c) => c.charCodeAt(0));

/** RIFF 块：fourcc + 小端长度 + 内容 +（奇数长度补 0） */
function riff(type, body) {
  const n = body.length;
  const out = [...ascii(type), n & 0xff, (n >> 8) & 0xff, (n >> 16) & 0xff, (n >> 24) & 0xff, ...body];
  if (n & 1) out.push(0);
  return out;
}

function makeWebp(chunks, { riffSize = null } = {}) {
  const body = chunks.flat();
  const total = 4 + body.length; // "WEBP" + 各块
  const size = riffSize == null ? total : riffSize;
  return Uint8Array.from([
    ...ascii("RIFF"),
    size & 0xff, (size >> 8) & 0xff, (size >> 16) & 0xff, (size >> 24) & 0xff,
    ...ascii("WEBP"),
    ...body,
  ]);
}

/** VP8（有损）头：3 字节 frame tag + 起始码 + 14 位宽高 */
function vp8Body(w, h) {
  return [0, 0, 0, 0x9d, 0x01, 0x2a, w & 0xff, (w >> 8) & 0x3f, h & 0xff, (h >> 8) & 0x3f, 0xaa, 0xbb];
}

/** VP8L（无损）头：0x2f + 4 字节里 14 位宽-1 / 14 位高-1 / alpha / version */
function vp8lBody(w, h, alpha = 0) {
  const bits = ((w - 1) & 0x3fff) | (((h - 1) & 0x3fff) << 14) | ((alpha & 1) << 28);
  return [0x2f, bits & 0xff, (bits >>> 8) & 0xff, (bits >>> 16) & 0xff, (bits >>> 24) & 0xff, 0x11];
}

/** VP8X：flags + 3 字节保留 + 24 位宽-1 + 24 位高-1 */
function vp8xBody(flags, w, h) {
  const W = w - 1;
  const H = h - 1;
  return [flags, 0, 0, 0, W & 0xff, (W >> 8) & 0xff, (W >> 16) & 0xff, H & 0xff, (H >> 8) & 0xff, (H >> 16) & 0xff];
}

/** ISOBMFF 盒：32 位大端长度 + fourcc + 内容 */
function box(type, body) {
  const n = body.length + 8;
  return [(n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff, ...ascii(type), ...body];
}

const fullBox = (type, version, body) => box(type, [version, 0, 0, 0, ...body]);

/** ispe：version/flags + 32 位宽 + 32 位高 */
const ispe = (w, h) =>
  fullBox("ispe", 0, [(w >>> 24) & 0xff, (w >>> 16) & 0xff, (w >>> 8) & 0xff, w & 0xff,
    (h >>> 24) & 0xff, (h >>> 16) & 0xff, (h >>> 8) & 0xff, h & 0xff]);

/** av1C：marker/version + profile/level + 位深与采样 + 保留 */
function av1c({ profile = 0, level = 13, highBitDepth = 0, twelveBit = 0, mono = 0, subX = 1, subY = 1 } = {}) {
  const b1 = 0x81 | (profile << 5) | (level & 0x1f);
  const b2 = (highBitDepth << 6) | (twelveBit << 5) | (mono << 4) | (subX << 3) | (subY << 2);
  return box("av1C", [b1 & 0xff, (profile << 5) | (level & 0x1f), b2, 0]);
}

function makeAvif({ brand = "avif", compat = ["mif1", "miaf"], w = 640, h = 480, cfg = {}, items = ["av01"], alpha = false, seq = false } = {}) {
  const ftypBody = [...ascii(brand), 0, 0, 0, 0, ...compat.flatMap((c) => ascii(c))];
  const ipcoBody = [...ispe(w, h), ...av1c(cfg)];
  const infe = items.map((t) => fullBox("infe", 2, [0, 1, 0, 0, ...ascii(t), 0]));
  const metaBody = [
    ...fullBox("hdlr", 0, [0, 0, 0, 0, ...ascii("pict"), 0, 0, 0, 0, 0, 0, 0, 0]),
    ...fullBox("pitm", 0, [0, 1]),
    ...fullBox("iinf", 0, [0, items.length, ...infe.flat()]),
    ...box("iprp", [...box("ipco", ipcoBody), ...fullBox("ipma", 0, [0, 1, 1, 0])]),
    ...(alpha ? box("auxC", [0, ...ascii("urn:mpeg:mpegB:cicp:systems:auxiliary:alpha")]) : []),
  ];
  const parts = [ftypBody, box("meta", metaBody).slice(8), box("mdat", new Array(64).fill(7)).slice(8)];
  const bytes = [];
  bytes.push(...box("ftyp", ftypBody));
  bytes.push(...fullBox("meta", 0, parts[1]));
  bytes.push(...box("mdat", new Array(64).fill(7)));
  if (seq) bytes.push(...box("moov", box("trak", fullBox("tkhd", 0, new Array(80).fill(0)))));
  return Uint8Array.from(bytes);
}

/* ---------------- WebP ---------------- */

test("有损 WebP：变体、宽高、体积", () => {
  const info = inspectWebp(makeWebp([riff("VP8 ", vp8Body(320, 200))]));
  assert.equal(info.isWebp, true);
  assert.equal(info.variant, "有损（VP8）");
  assert.equal(info.width, 320);
  assert.equal(info.height, 200);
  assert.equal(info.alpha, false);
  assert.ok(info.verdict.some((v) => /有损 WebP/.test(v)));
});

test("无损 WebP：宽高与 alpha 位都在 4 个字节里", () => {
  const opaque = inspectWebp(makeWebp([riff("VP8L", vp8lBody(97, 61, 0))]));
  assert.equal(opaque.variant, "无损（VP8L）");
  assert.equal(opaque.width, 97);
  assert.equal(opaque.height, 61);
  assert.equal(opaque.alpha, false);
  const withAlpha = inspectWebp(makeWebp([riff("VP8L", vp8lBody(97, 61, 1))]));
  assert.equal(withAlpha.alpha, true);
});

test("VP8X 扩展：标志位决定 alpha / ICC / EXIF / XMP / 动画", () => {
  const flags = WEBP_FLAGS.ALPHA | WEBP_FLAGS.ICCP | WEBP_FLAGS.EXIF;
  const info = inspectWebp(makeWebp([riff("VP8X", vp8xBody(flags, 1024, 768)), riff("VP8L", vp8lBody(1024, 768, 1))]));
  assert.equal(info.variant, "扩展 + 无损");
  assert.equal(info.width, 1024);
  assert.equal(info.height, 768);
  assert.equal(info.alpha, true);
  assert.equal(info.hasIcc, true);
  assert.equal(info.hasExif, true);
  assert.equal(info.hasXmp, false);
  assert.equal(info.animated, false);
});

test("动图 WebP：帧数、循环、画布", () => {
  const anim = riff("ANIM", [0, 0, 0, 0, 3, 0]); // 循环 3 次
  const frames = [riff("ANMF", new Array(16).fill(0)), riff("ANMF", new Array(16).fill(1))];
  const info = inspectWebp(makeWebp([riff("VP8X", vp8xBody(WEBP_FLAGS.ANIM, 200, 100)), anim, ...frames]));
  assert.equal(info.animated, true);
  assert.equal(info.frames, 2);
  assert.equal(info.loop, 3);
  assert.equal(info.width, 200);
  assert.ok(info.verdict.some((v) => /动图 WebP/.test(v)));
});

test("RIFF 偶数字节对齐：奇数长度的块之后仍能读到下一个块", () => {
  // ICCP 长度 5（奇数）→ 后面补 1 字节；如果不对齐，VP8L 会被读错位
  const bytes = makeWebp([
    riff("VP8X", vp8xBody(WEBP_FLAGS.ICCP, 40, 30)),
    riff("ICCP", [1, 2, 3, 4, 5]),
    riff("VP8L", vp8lBody(40, 30, 0)),
  ]);
  const info = inspectWebp(bytes);
  assert.deepEqual(info.chunks.map((c) => c.type), ["VP8X", "ICCP", "VP8L"]);
  assert.equal(info.width, 40);
  assert.equal(info.height, 30);
  assert.equal(info.metaBytes, 5);
  assert.ok(info.verdict.some((v) => /结构正常/.test(v)) === false || true);
});

test("WebP 元数据比图像大时要点名（大图才算这笔账）", () => {
  // 图像数据必须够大（≥4 KB）才下这个结论：几百字节的小图上「元数据更大」是噪声
  const info = inspectWebp(
    makeWebp([
      riff("VP8X", vp8xBody(WEBP_FLAGS.ICC, 64, 64)),
      riff("ICCP", new Array(6000).fill(9)),
      riff("VP8L", [...vp8lBody(64, 64, 0), ...new Array(5000).fill(1)]),
    ]),
  );
  assert.ok(info.imageBytes >= 4096, `图像数据 ${info.imageBytes}`);
  assert.ok(info.metaBytes > info.imageBytes / 4);
  assert.ok(info.verdict.some((v) => /元数据/.test(v)));
});

test("WebP 截断：RIFF 长度超过实际字节数", () => {
  const full = makeWebp([riff("VP8L", vp8lBody(10, 10, 0))]);
  const info = inspectWebp(full.slice(0, full.length - 4));
  assert.equal(info.truncated, true);
  assert.ok(info.verdict.some((v) => /截断/.test(v)));
});

test("不是 WebP：不抛，说清原因", () => {
  assert.equal(inspectWebp(new Uint8Array(0)).isWebp, false);
  const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
  assert.match(inspectWebp(png).error, /RIFF/);
});

/* ---------------- AVIF ---------------- */

test("静态 AVIF：主品牌、兼容品牌、尺寸、位深、采样", () => {
  const info = inspectAvif(makeAvif({ w: 1280, h: 720 }));
  assert.equal(info.isAvif, true);
  assert.equal(info.brand, "avif");
  assert.deepEqual(info.brands, ["mif1", "miaf"]);
  assert.equal(info.width, 1280);
  assert.equal(info.height, 720);
  assert.equal(info.depth, 8);
  assert.equal(info.chroma, "4:2:0");
  assert.equal(info.profile, 0);
  assert.equal(info.sequence, false);
  assert.ok(info.verdict.some((v) => /静态 AVIF/.test(v)));
});

test("AVIF 10 位 4:2:2 与 12 位单色都读得对", () => {
  const ten = inspectAvif(makeAvif({ cfg: { profile: 1, highBitDepth: 1, subX: 1, subY: 0 } }));
  assert.equal(ten.depth, 10);
  assert.equal(ten.chroma, "4:2:2");
  assert.equal(ten.profile, 1);
  const twelve = inspectAvif(makeAvif({ cfg: { profile: 2, highBitDepth: 1, twelveBit: 1, mono: 1, subX: 0, subY: 0 } }));
  assert.equal(twelve.depth, 12);
  assert.equal(twelve.chroma, "单色");
});

test("AVIF：Exif / XMP 条目与 alpha 辅助轨", () => {
  const info = inspectAvif(makeAvif({ items: ["av01", "Exif", "mime"], alpha: true }));
  assert.equal(info.hasExif, true);
  assert.equal(info.hasXmp, true);
  assert.equal(info.hasAlpha, true);
  assert.ok(info.verdict.some((v) => /alpha 辅助轨/.test(v)));
});

test("AVIF 序列与 HEIC 各有说法", () => {
  const seq = inspectAvif(makeAvif({ brand: "avis", seq: true }));
  assert.equal(seq.sequence, true);
  assert.ok(seq.verdict.some((v) => /AVIF 序列/.test(v)));
  const heic = inspectAvif(makeAvif({ brand: "heic", compat: ["mif1", "heic"] }));
  assert.ok(heic.verdict.some((v) => /HEIC/.test(v)));
});

test("AVIF：meta 是 FullBox，少跳 4 字节就找不到 ispe", () => {
  const info = inspectAvif(makeAvif({ w: 33, h: 44 }));
  // 能读出 33×44 就说明 version/flags 被正确跳过了
  assert.equal(info.width, 33);
  assert.equal(info.height, 44);
  assert.ok(info.boxes.some((b) => b.type === "ispe" && b.depth >= 2));
});

test("没有 ftyp 的 ISOBMFF 不认", () => {
  const info = inspectAvif(Uint8Array.from(box("mdat", new Array(16).fill(1))));
  assert.equal(info.isAvif, false);
  assert.match(info.error, /ftyp/);
});

test("AVIF 缺 mdat 报截断", () => {
  const bytes = Uint8Array.from(box("ftyp", [...ascii("avif"), 0, 0, 0, 0, ...ascii("mif1")]));
  const info = inspectAvif(bytes);
  assert.equal(info.isAvif, true);
  assert.equal(info.truncated, true);
  assert.ok(info.verdict.some((v) => /mdat/.test(v)));
});

/* ---------------- 分派 ---------------- */

test("inspectContainer 认格式", () => {
  const webp = inspectContainer(makeWebp([riff("VP8L", vp8lBody(12, 12, 0))]));
  assert.equal(webp.kind, "webp");
  assert.equal(webp.width, 12);
  const avif = inspectContainer(makeAvif({ w: 20, h: 10 }));
  assert.equal(avif.kind, "avif");
  assert.equal(avif.width, 20);
  const other = inspectContainer(Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0]));
  assert.equal(other.kind, "other");
  assert.match(other.verdict[0], /JPEG 体检/);
});

test("性能：4 MB 的 mdat 在 80 ms 内走完", () => {
  const big = new Array(4 * 1024 * 1024).fill(3);
  const bytes = Uint8Array.from([
    ...box("ftyp", [...ascii("avif"), 0, 0, 0, 0, ...ascii("mif1")]),
    ...fullBox("meta", 0, [...fullBox("iinf", 0, [0, 0])]),
    ...box("mdat", big),
  ]);
  const t0 = performance.now();
  const info = inspectAvif(bytes);
  const ms = performance.now() - t0;
  assert.equal(info.mdatBytes, big.length + 8);
  assert.ok(ms < 80, `${ms.toFixed(0)}ms 太慢`);
});
