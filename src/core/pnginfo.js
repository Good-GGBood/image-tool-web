// PNG 结构体检：只读块，不解像素 —— 回答「这份 PNG 是怎么存的、体积花在哪」。
//
// 跟已有几个工具的分工：
//   png 面板（瘦身）     负责**改**：试几种重编码档位，把体积摆出来让人挑
//   animinfo（动图体检）  负责**动**：几帧、每帧多久、哪些帧整幅
//   info（信息）          负责**元数据**：EXIF 全表 + 一键剥掉
//   pnginfo（这个）       负责**结构**：IHDR 怎么写的、IDAT 占多少、元数据块吃掉多少、
//                         压缩比多少、CRC 对不对 —— 一个字节都不改，一次顺序扫描。
//
// 三个必须说清的事：
//   1. 压缩比 = IDAT 字节 / 原始像素字节。低于 1 是常态；**高于 1** 说明这张几乎压不动
//      （随机噪声、已经是压缩过的图转 PNG），这时候再换编码器也救不了。
//   2. PNG 的滤波器字节在 zlib 流里，不解压看不到。所以这里不给「滤波分布」——
//      硬猜就是编数据。
//   3. CRC 能查出「块内容被改过/传坏了」，但 CRC 对得上的文件也可能语义非法。
//
// 块解析复用 apng.js 的 readChunks（同一套块格式，不重复实现）；这里补的是
// 字段解读、体积归因和 CRC 校验。

import { readChunks } from "./apng.js";

export const COLOR_TYPES = {
  0: { label: "灰度", channels: 1 },
  2: { label: "真彩 RGB", channels: 3 },
  3: { label: "索引色", channels: 1 },
  4: { label: "灰度 + alpha", channels: 2 },
  6: { label: "真彩 + alpha", channels: 4 },
};

/** 位深允许值：按色彩类型不同，但 1/2/4/8/16 这一层通用 */
export const BIT_DEPTHS = [1, 2, 4, 8, 16];

export const CHUNK_INFO = {
  IHDR: "画幅与色彩类型",
  PLTE: "调色板",
  IDAT: "压缩后的像素数据",
  IEND: "结束",
  tRNS: "透明色 / 调色板 alpha",
  gAMA: "伽马",
  cHRM: "色度坐标",
  sRGB: "sRGB 渲染意图",
  iCCP: "ICC 色彩配置",
  sBIT: "有效位深",
  bKGD: "背景色",
  pHYs: "物理像素尺寸",
  tIME: "最后修改时间",
  tEXt: "文本（无压缩）",
  zTXt: "文本（压缩）",
  iTXt: "文本（UTF-8，可压缩）",
  eXIf: "EXIF 块",
  acTL: "APNG 动画控制",
  fcTL: "APNG 帧控制",
  fdAT: "APNG 帧数据",
  cICP: "编码无关色点",
  mDCv: " mastering 显示色量",
  cLLi: "内容亮度",
};

/** 元数据类块：这些字节不影响像素，删了画面不变 */
export const META_CHUNKS = new Set([
  "tEXt", "zTXt", "iTXt", "tIME", "eXIf", "iCCP", "gAMA", "cHRM", "sRGB",
  "sBIT", "bKGD", "pHYs", "cICP", "mDCv", "cLLi",
]);

/* ---------- CRC32（PNG 用的是标准多项式 0xEDB88320） ---------- */

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

/** 对「类型 + 内容」算 CRC（PNG 规范里不含长度字段） */
export function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

const u32 = (b, at) => ((b[at] << 24) | (b[at + 1] << 16) | (b[at + 2] << 8) | b[at + 3]) >>> 0;

const isPng = (b) =>
  !!b && b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 &&
  b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a;

/** 读 IHDR 的 13 个字节 */
function readIhdr(body) {
  if (!body || body.length < 13) return null;
  return {
    width: u32(body, 0),
    height: u32(body, 4),
    bitDepth: body[8],
    colorType: body[9],
    compression: body[10],
    filter: body[11],
    interlace: body[12],
  };
}

/** tEXt / zTXt / iTXt 的关键字（到第一个 0 为止） */
function keywordOf(body) {
  if (!body || !body.length) return "";
  let s = "";
  for (let i = 0; i < Math.min(body.length, 80); i += 1) {
    if (body[i] === 0) break;
    s += String.fromCharCode(body[i]);
  }
  return s;
}

/**
 * 体检一份 PNG。
 * @param {Uint8Array|ArrayBuffer} input
 */
export function inspectPng(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  const out = {
    isPng: isPng(bytes),
    bytes: bytes.length,
    width: 0,
    height: 0,
    bitDepth: 0,
    colorType: -1,
    colorLabel: "未知",
    channels: 0,
    interlace: 0,
    chunks: [],
    chunkCount: 0,
    idatBytes: 0,
    idatCount: 0,
    metaBytes: 0,
    rawBytes: 0,
    ratio: 0,
    palette: 0,
    hasTrns: false,
    hasIcc: false,
    gamma: null,
    srgb: null,
    time: null,
    texts: [],
    hasExif: false,
    apng: null,
    unknown: [],
    badCrc: [],
    truncated: false,
    error: null,
    verdict: [],
  };
  if (!out.isPng) {
    out.error = "不是 PNG：签名不对";
    out.verdict.push("这不是 PNG（签名对不上），没有块结构可读。");
    return out;
  }

  let chunks;
  try {
    chunks = readChunks(bytes);
  } catch (err) {
    out.truncated = true;
    out.error = err.message || String(err);
    out.verdict.push(`文件结构不完整：${out.error}`);
    return out;
  }

  const ihdrChunk = chunks.find((c) => c.type === "IHDR");
  const ihdr = ihdrChunk ? readIhdr(ihdrChunk.body) : null;
  if (ihdr) {
    out.width = ihdr.width;
    out.height = ihdr.height;
    out.bitDepth = ihdr.bitDepth;
    out.colorType = ihdr.colorType;
    out.interlace = ihdr.interlace;
    const ct = COLOR_TYPES[ihdr.colorType];
    out.colorLabel = ct ? ct.label : `未知（${ihdr.colorType}）`;
    out.channels = ct ? ct.channels : 0;
  } else {
    out.verdict.push("没有 IHDR：这不是一份完整的 PNG。");
  }

  // 逐块统计 + CRC
  let offset = 8;
  for (const c of chunks) {
    const bodyLen = c.body.length;
    out.chunks.push({ type: c.type, length: bodyLen, known: !!CHUNK_INFO[c.type] });
    out.chunkCount += 1;
    if (c.type === "IDAT") {
      out.idatBytes += bodyLen;
      out.idatCount += 1;
    }
    if (META_CHUNKS.has(c.type)) out.metaBytes += bodyLen;
    if (c.type === "PLTE") out.palette = Math.floor(bodyLen / 3);
    if (c.type === "tRNS") out.hasTrns = true;
    if (c.type === "iCCP") out.hasIcc = true;
    if (c.type === "eXIf") out.hasExif = true;
    if (c.type === "gAMA" && bodyLen >= 4) out.gamma = u32(c.body, 0) / 100000;
    if (c.type === "sRGB" && bodyLen >= 1) out.srgb = c.body[0];
    if (c.type === "tIME" && bodyLen >= 7) {
      out.time = {
        year: (c.body[0] << 8) | c.body[1],
        month: c.body[2],
        day: c.body[3],
        hour: c.body[4],
        minute: c.body[5],
        second: c.body[6],
      };
    }
    if (c.type === "tEXt" || c.type === "zTXt" || c.type === "iTXt") {
      out.texts.push({ kind: c.type, keyword: keywordOf(c.body), length: bodyLen });
    }
    if (c.type === "acTL" && bodyLen >= 8) out.apng = { frames: u32(c.body, 0), plays: u32(c.body, 4) };
    if (!CHUNK_INFO[c.type]) out.unknown.push(c.type);

    // CRC：长度(4) + 类型(4) 之后是内容，再之后 4 字节是 CRC
    const crcAt = offset + 8 + bodyLen;
    if (crcAt + 4 <= bytes.length) {
      const want = u32(bytes, crcAt);
      const got = crc32(bytes.subarray(offset + 4, offset + 8 + bodyLen));
      if (want !== got) out.badCrc.push(c.type);
    }
    offset = crcAt + 4;
    if (c.type === "IEND") break;
  }

  if (out.channels && out.bitDepth) {
    // 原始字节数：宽 × 高 × 通道 × 位深 / 8（1/2/4 位也按实际位数算）
    out.rawBytes = Math.ceil((out.width * out.height * out.channels * out.bitDepth) / 8);
    out.ratio = out.rawBytes ? out.idatBytes / out.rawBytes : 0;
  }

  if (!out.chunks.some((c) => c.type === "IEND")) {
    out.truncated = true;
    out.verdict.push("没有 IEND：文件可能被截断。");
  }
  if (out.badCrc.length) {
    out.verdict.push(`CRC 对不上的块：${[...new Set(out.badCrc)].join("、")} —— 文件被改过或在传输中损坏。`);
  }
  if (out.ratio > 1) {
    out.verdict.push(`压缩比 ${out.ratio.toFixed(2)}：IDAT 比原始像素还大，这张基本压不动（噪声多或已经是压缩图转存）。`);
  } else if (out.ratio && out.ratio < 0.1) {
    out.verdict.push(`压缩比 ${out.ratio.toFixed(2)}：压得很狠，多半是大片纯色或扁平插画。`);
  }
  if (out.idatCount > 1) out.verdict.push(`IDAT 分成 ${out.idatCount} 块：编码器的分块写入，不影响画质。`);
  if (out.metaBytes > out.idatBytes) {
    out.verdict.push(`元数据块（${out.metaBytes} B）比图像数据（${out.idatBytes} B）还大：删掉它们能明显瘦身。`);
  }
  if (out.colorType === 3 && out.bitDepth <= 8 && out.palette) {
    out.verdict.push(`索引色：${out.palette} 色调色板，每像素 ${out.bitDepth} 位。`);
  }
  if (out.colorType === 6 && out.bitDepth === 16) out.verdict.push("16 位真彩 + alpha：每个通道 16 位，文件会比 8 位大一倍左右。");
  if (out.interlace) out.verdict.push("隔行扫描（Adam7）：老式渐进显示，体积通常比不隔行大几个百分点。");
  if (out.apng) out.verdict.push(`这是 APNG：${out.apng.frames} 帧，循环 ${out.apng.plays || "无限"} 次。`);
  if (out.unknown.length) out.verdict.push(`有 ${new Set(out.unknown).size} 种不常见的块：${[...new Set(out.unknown)].join("、")}。`);
  if (!out.verdict.length) out.verdict.push("结构正常：IHDR/IDAT/IEND 齐全，CRC 全对，没有多余块。");
  return out;
}

/** 体积归因：按块类型合并，降序，给面板画占比条 */
export function byteBreakdown(info) {
  const map = new Map();
  for (const c of info.chunks) {
    const cur = map.get(c.type) ?? { type: c.type, bytes: 0, count: 0 };
    cur.bytes += c.length;
    cur.count += 1;
    map.set(c.type, cur);
  }
  const list = [...map.values()].sort((a, b) => b.bytes - a.bytes || a.type.localeCompare(b.type));
  const total = list.reduce((n, x) => n + x.bytes, 0) || 1;
  return list.map((x) => ({ ...x, share: x.bytes / total }));
}
