// 动图体检：只看文件字节，不解像素 —— 回答「这份动图到底怎么动的」。
// GIF 走包里已有的 omggif（跟「GIF 拆帧」同一个库），APNG 走 apng.js 的块解析
// （跟「动图 APNG」的自检同一套）。两边都只读结构，所以再大的图也只是一次顺序扫描。
//
// 为什么不引新库：GIF 这边 omggif 的 frameInfo 已经给出 delay / data_length / disposal /
// 局部色表，loopCount() 给出循环次数；APNG 这边要的就是 acTL / fcTL / fdAT 的字段，
// 自己那套块解析已经在用（见 docs/07 的「查过并否决」表）。

import { readChunks, inspectApng } from "./apng.js";

export const KIND_LABEL = { apng: "APNG", gif: "GIF", png: "静态 PNG", unknown: "认不出来" };

/** GIF 的 delay 单位是 1/100 秒 */
export const GIF_UNIT_MS = 10;
/** 浏览器对 0–1 厘秒的兜底：按 10 厘秒（100 ms）播 */
export const SMALL_DELAY_MS = 20;
/** 报告里最多列多少帧，再多就只报总数 */
export const MAX_LIST = 400;

let readerLib = null;

/** omggif 是 CJS，ESM 下默认导出与命名导出两种形态都兜住（跟 gifdecode.js 一致） */
async function loadReader() {
  if (!readerLib) {
    const ns = await import("omggif");
    readerLib = ns.GifReader ? ns : ns.default;
  }
  return readerLib;
}

function isGifBytes(u8) {
  return (
    u8.length >= 6 &&
    u8[0] === 0x47 && u8[1] === 0x49 && u8[2] === 0x46 && u8[3] === 0x38 &&
    (u8[4] === 0x37 || u8[4] === 0x39) && u8[5] === 0x61
  );
}

function isPngBytes(u8) {
  return (
    u8.length >= 8 &&
    u8[0] === 0x89 && u8[1] === 0x50 && u8[2] === 0x4e && u8[3] === 0x47 &&
    u8[4] === 0x0d && u8[5] === 0x0a && u8[6] === 0x1a && u8[7] === 0x0a
  );
}

function base(kind) {
  return {
    kind,
    label: KIND_LABEL[kind],
    animated: false,
    width: 0,
    height: 0,
    frames: 1,
    delays: [],
    rects: [],
    frameBytes: [],
    duration: 0,
    fastest: 0,
    slowest: 0,
    uniform: true,
    loop: null,
    loopLabel: "播一遍就停",
    fullFrames: 0,
    diffFrames: 0,
    palette: false,
    bitDepth: 0,
    transparent: false,
    localPalettes: 0,
    maxColors: 0,
    bytes: 0,
    notes: [],
  };
}

/** 每帧的时长/矩形/字节算完之后统一补上汇总字段 */
function finish(r) {
  const n = r.frames;
  r.duration = r.delays.reduce((a, b) => a + b, 0);
  r.fastest = r.delays.length ? Math.min(...r.delays) : 0;
  r.slowest = r.delays.length ? Math.max(...r.delays) : 0;
  r.uniform = r.delays.every((d) => d === r.delays[0]);
  r.avgFrameBytes = n ? Math.round(r.bytes / n) : 0;
  r.animated = n > 1;
  if (!r.animated && r.kind !== "unknown") {
    r.loopLabel = "不会动";
  }
  return r;
}

/** APNG 每帧占多少字节：fcTL 开一格，fdAT 累加到当前格；默认图是第一帧时 IDAT 也归第 0 帧 */
function apngFrameBytes(chunks, firstIsDefault) {
  const out = [];
  let cur = -1;
  for (const c of chunks) {
    if (c.type === "fcTL") {
      out.push(0);
      cur = out.length - 1;
    } else if (c.type === "fdAT" && cur >= 0) {
      out[cur] += c.length;
    } else if (c.type === "IDAT" && firstIsDefault && cur >= 0) {
      out[cur] += c.length;
    }
  }
  return out;
}

async function inspectGif(u8) {
  const { GifReader } = await loadReader();
  let reader;
  try {
    reader = new GifReader(u8);
  } catch (err) {
    throw new Error(`这个 GIF 读不动：${err.message || err}`);
  }

  const r = base("gif");
  r.bytes = u8.length;
  r.width = reader.width;
  r.height = reader.height;
  r.bitDepth = 8;
  r.palette = true;

  const total = reader.numFrames();
  if (!total) throw new Error("这个 GIF 里没有画面");
  r.frames = total;

  const loop = reader.loopCount();
  if (loop === null || loop === undefined) {
    r.loop = 1;
    r.loopLabel = "播一遍就停（文件里没有循环扩展）";
  } else if (loop === 0) {
    r.loop = null;
    r.loopLabel = "无限循环";
  } else {
    // GIF 循环扩展按首次播放后的重复次数计数，对外统一给出总播放次数。
    r.loop = loop + 1;
    r.loopLabel = `播 ${r.loop} 遍`;
  }

  let small = 0;
  let transparentFrames = 0;
  let interlaced = 0;
  for (let i = 0; i < total; i += 1) {
    const f = reader.frameInfo(i);
    r.delays.push(f.delay * GIF_UNIT_MS);
    r.rects.push({ x: f.x, y: f.y, w: f.width, h: f.height });
    r.frameBytes.push(f.data_length);
    if (f.delay * GIF_UNIT_MS < SMALL_DELAY_MS) small += 1;
    if (f.transparent_index !== null && f.transparent_index !== undefined) transparentFrames += 1;
    if (f.interlaced) interlaced += 1;
    if (f.has_local_palette) r.localPalettes += 1;
    r.maxColors = Math.max(r.maxColors, f.palette_size || 0);
    const full = f.x === 0 && f.y === 0 && f.width === reader.width && f.height === reader.height;
    if (full) r.fullFrames += 1;
    else r.diffFrames += 1;
  }
  r.transparent = transparentFrames > 0;

  if (total === 1) r.notes.push("只有 1 帧：这张 GIF 不会动");
  if (small) {
    r.notes.push(`有 ${small} 帧的时长写的是 0–1 厘秒，浏览器一律按 10 厘秒（100 ms）播，实际比文件里写的慢`);
  }
  if (r.diffFrames) r.notes.push(`${r.diffFrames} 帧只写了改动的那块矩形（GIF 的常规做法，省字节）`);
  if (transparentFrames) r.notes.push(`${transparentFrames} 帧带透明索引：GIF 只有全透明，没有半透明`);
  if (interlaced) r.notes.push(`${interlaced} 帧是隔行扫描（老 GIF 的渐进显示）`);
  if (r.localPalettes) r.notes.push(`${r.localPalettes} 帧带自己的局部色表`);
  if (r.maxColors) r.notes.push(`色表最大 ${r.maxColors} 色`);

  return finish(r);
}

function inspectPng(u8) {
  const info = inspectApng(u8); // 签名不对 / 块越界 在这里抛
  const animated = info.plays !== null && info.frames > 1;
  const r = base(animated ? "apng" : "png");
  r.bytes = u8.length;
  r.width = info.width;
  r.height = info.height;
  r.bitDepth = info.depth;
  r.palette = info.palette;
  r.transparent = info.ctype === 4 || info.ctype === 6 || info.chunks.includes("tRNS");
  r.frames = info.frames;

  const chunks = readChunks(u8);
  const bytesPer = apngFrameBytes(chunks, info.firstIsDefault);

  if (info.plays === null) {
    r.delays = [];
    r.rects = [];
    r.frameBytes = [bytesPer.reduce((a, b) => a + b, 0)];
    r.notes.push("没有 acTL：这是静态 PNG，不会动");
    if (info.ctype === 3) r.notes.push("调色板图（ctype 3）：颜色被索引表限制住");
    return finish(r);
  }

  r.delays = info.delays.slice(0, info.frames);
  r.rects = info.rects.slice(0, info.frames).map((q) => ({ x: q.x, y: q.y, w: q.width, h: q.height }));
  r.frameBytes = bytesPer.slice(0, info.frames);
  while (r.frameBytes.length < info.frames) r.frameBytes.push(0);

  if (info.plays === 0) {
    r.loop = null;
    r.loopLabel = "无限循环";
  } else {
    r.loop = info.plays;
    r.loopLabel = `播 ${info.plays} 遍`;
  }

  for (const q of r.rects) {
    const full = q.x === 0 && q.y === 0 && q.w === info.width && q.h === info.height;
    if (full) r.fullFrames += 1;
    else r.diffFrames += 1;
  }

  if (!info.seqOk) {
    r.notes.push("fcTL / fdAT 的序号不连续：严格的播放器会直接放弃这份文件");
  }
  if (!info.firstIsDefault) {
    r.notes.push("默认图不是第一帧：不认 APNG 的软件只会显示那张静态图");
  }
  const zero = r.delays.filter((d) => d === 0).length;
  if (zero) r.notes.push(`有 ${zero} 帧时长是 0：播放器会用自己的最小值，观感上像卡一下`);
  if (r.diffFrames) r.notes.push(`${r.diffFrames} 帧只写改动的那块矩形（帧间差分，省字节）`);
  if (info.palette) r.notes.push("带 PLTE：颜色被调色板限制住，半透明只能二选一");
  if (r.transparent) r.notes.push("带 alpha：APNG 的透明是真 8 位，跟 GIF 的全透明不一样");

  return finish(r);
}

/**
 * 体检一份动图字节。只读结构，不解像素。
 * @param {Uint8Array|ArrayBuffer} bytes
 * @returns {Promise<object>} 报告（字段见 base() + finish()）
 */
export async function inspectAnimation(bytes) {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (isGifBytes(u8)) return inspectGif(u8);
  if (isPngBytes(u8)) return inspectPng(u8);
  const r = base("unknown");
  r.bytes = u8.length;
  r.notes.push("开头既不是 GIF87a/89a，也不是 PNG 签名");
  return finish(r);
}

/** 一句话结论，给面板的结果行用 */
export function summarize(r) {
  if (r.kind === "unknown") return `认不出来：${r.bytes} 字节，不像 GIF 也不像 PNG`;
  if (!r.animated) return `${r.label} · 静态一张，不会动`;
  const secs = (r.duration / 1000).toFixed(2);
  return `${r.label} · ${r.frames} 帧 · ${secs} 秒 · ${r.loopLabel}`;
}

/** 每帧一行：序号、时长、矩形、是否整幅、字节 */
export function frameLine(r, i) {
  const d = r.delays[i] ?? 0;
  const q = r.rects[i] ?? { x: 0, y: 0, w: r.width, h: r.height };
  const full = q.x === 0 && q.y === 0 && q.w === r.width && q.h === r.height;
  const size = `${q.w}×${q.h}${full ? " 整幅" : ` 差分@${q.x},${q.y}`}`;
  return `#${String(i + 1).padStart(2, "0")}  ${String(d).padStart(5)} ms  ${size.padEnd(20)}  ${r.frameBytes[i] ?? 0} B`;
}

/** 可复制的整份报告 */
export function reportText(r) {
  const lines = [summarize(r), `画幅 ${r.width} × ${r.height}`, `文件 ${r.bytes} B · 平均每帧 ${r.avgFrameBytes} B`];
  if (r.animated) {
    lines.push(`时长 ${(r.duration / 1000).toFixed(2)} 秒 · 最快 ${r.fastest} ms · 最慢 ${r.slowest} ms · ${r.uniform ? "每帧一样长" : "帧长不等"}`);
    lines.push(`整幅帧 ${r.fullFrames} · 差分帧 ${r.diffFrames}`);
  }
  if (r.kind === "gif") lines.push(`调色板：8 位索引，最大 ${r.maxColors} 色，局部色表 ${r.localPalettes} 帧`);
  if (r.kind === "apng" || r.kind === "png") lines.push(`位深 ${r.bitDepth} · ${r.palette ? "带调色板" : "真彩"} · ${r.transparent ? "带 alpha" : "不透明"}`);
  if (r.notes.length) lines.push("", ...r.notes.map((n) => `· ${n}`));
  if (r.animated) {
    lines.push("");
    const shown = Math.min(r.frames, MAX_LIST);
    for (let i = 0; i < shown; i += 1) lines.push(frameLine(r, i));
    if (r.frames > shown) lines.push(`…还有 ${r.frames - shown} 帧没列（只列前 ${shown} 帧）`);
  }
  return lines.join("\n");
}
