// 动图 APNG：把多张图写成 PNG 的动画扩展（acTL / fcTL / fdAT 三块）。
// 与「动图 GIF」的分工：那边只有 256 色、透明只有「全透/全不透」；这边保留 24 位色与 8 位 alpha，
// 渐变、阴影、半透明边缘不会糊成色带。
//
// 与静态 PNG 共用容器写入器，继续使用 upng-js 的量化、滤波和压缩。
// 无损档使用整幅 RGBA，量化档保留差分；避免调色板 APNG 在部分解码器中显示异常。
import { packPng, SIGNATURE } from "./png-chunks.js";

export const APNG_MIME = "image/png";

export const DEFAULT = {
  delay: 200,
  plays: 0, // 0 无限循环，正数表示总播放次数
  colors: 0, // 0 = 无损真彩（每帧整幅）；>0 = 量化 + 帧间差分
};

/** fcTL 的 delay 是 16 位无符号、分母固定 1000 —— 超过 60 秒就写不下。 */
const MAX_DELAY_MS = 60000;
const MIN_DELAY_MS = 20;

function clampDelay(ms) {
  const v = Math.round(Number(ms));
  if (!Number.isFinite(v)) return DEFAULT.delay;
  return Math.max(MIN_DELAY_MS, Math.min(MAX_DELAY_MS, v));
}

function clampColors(n) {
  const v = Math.round(Number(n) || 0);
  if (v <= 0) return 0;
  return Math.max(2, Math.min(256, v));
}

/**
 * @param {Array<{data:Uint8ClampedArray,width:number,height:number}>} frames 尺寸必须一致
 * @param {{delay?:number,colors?:number,plays?:number}} opts delay 毫秒，colors 0 = 无损
 * @returns {Promise<Blob>}
 */
export async function encodeAnimatedPng(frames, opts = {}) {
  const o = { ...DEFAULT, ...opts };
  const list = (Array.isArray(frames) ? frames : []).filter((f) => f && f.width > 0 && f.height > 0);
  if (!list.length) throw new Error("没有可用的帧");

  const w = list[0].width;
  const h = list[0].height;
  for (const f of list) {
    if (f.width !== w || f.height !== h) {
      throw new Error(`帧尺寸不一致：${f.width}×${f.height} 与 ${w}×${h}`);
    }
    if (f.data.length !== w * h * 4) throw new Error("帧数据长度与画幅对不上");
  }

  const delay = clampDelay(o.delay);
  const colors = clampColors(o.colors);
  const count = Math.round(Number(o.plays));
  const plays = Number.isFinite(count) ? Math.max(0, Math.min(0xffffffff, count)) : 0;
  return packPng(list, { colors, delay, plays, trueColor: true });
}

// ---------------------------------------------------------------- 自检：直接解 PNG 的块

function isPng(bytes) {
  for (let i = 0; i < 8; i += 1) if (bytes[i] !== SIGNATURE[i]) return false;
  return true;
}

/** 把 PNG 拆成一串块。长度字段是 32 位大端，块头 4 长度 + 4 类型。 */
export function readChunks(bytes) {
  const src = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (!isPng(src)) throw new Error("不是 PNG：签名不对");
  const out = [];
  let at = 8;
  while (at + 8 <= src.length) {
    const length = src[at] * 0x1000000 + (src[at + 1] << 16) + (src[at + 2] << 8) + src[at + 3];
    const type = String.fromCharCode(src[at + 4], src[at + 5], src[at + 6], src[at + 7]);
    if (at + 12 + length > src.length) throw new Error(`块 ${type} 越界：文件被截断了`);
    out.push({ type, length, body: src.subarray(at + 8, at + 8 + length) });
    at += 12 + length;
    if (type === "IEND") break;
  }
  return out;
}

function u32(body, at) {
  return (body[at] * 0x1000000 + (body[at + 1] << 16) + (body[at + 2] << 8) + body[at + 3]) >>> 0;
}

/**
 * 读回一份 APNG 的结构，用于「写完自己验一遍」。
 * @param {Uint8Array|ArrayBuffer} bytes
 */
export function inspectApng(bytes) {
  const chunks = readChunks(bytes);
  const names = chunks.map((c) => c.type);
  if (names.at(-1) !== "IEND") throw new Error("缺少 IEND，文件被截断了");
  const ihdr = chunks.find((c) => c.type === "IHDR");
  if (!ihdr) throw new Error("没有 IHDR");
  const actl = chunks.find((c) => c.type === "acTL");

  // 序号是 fcTL 与 fdAT 共用的一条计数器，必须从 0 起逐个加一
  let seq = 0;
  let seqOk = true;
  let seqCount = 0;
  const delays = [];
  const rects = [];
  let firstFctlAt = -1;
  let firstIdatAt = -1;

  chunks.forEach((c, i) => {
    if (c.type === "fcTL") {
      if (firstFctlAt < 0) firstFctlAt = i;
      if (u32(c.body, 0) !== seq) seqOk = false;
      seq += 1;
      seqCount += 1;
      const num = (c.body[20] << 8) | c.body[21];
      const den = (c.body[22] << 8) | c.body[23];
      // 分母是 0 时按规范的兜底（当作 100 秒）换算
      delays.push(den ? Math.round((num / den) * 1000) : Math.round((num * 1000) / 100));
      rects.push({
        width: u32(c.body, 4),
        height: u32(c.body, 8),
        x: u32(c.body, 12),
        y: u32(c.body, 16),
        dispose: c.body[24],
        blend: c.body[25],
      });
    } else if (c.type === "fdAT") {
      if (u32(c.body, 0) !== seq) seqOk = false;
      seq += 1;
      seqCount += 1;
    } else if (c.type === "IDAT" && firstIdatAt < 0) {
      firstIdatAt = i;
    }
  });

  return {
    png: true,
    frames: actl ? u32(actl.body, 0) : 1,
    plays: actl ? u32(actl.body, 4) : null,
    width: u32(ihdr.body, 0),
    height: u32(ihdr.body, 4),
    depth: ihdr.body[8],
    ctype: ihdr.body[9],
    seqOk,
    seqCount,
    // 第一块 fcTL 在第一块 IDAT 之前，默认图就是第一帧
    firstIsDefault: firstFctlAt >= 0 && firstIdatAt >= 0 && firstFctlAt < firstIdatAt,
    delays,
    rects,
    palette: names.includes("PLTE"),
    chunks: names,
  };
}
