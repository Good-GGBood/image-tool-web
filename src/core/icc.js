// 色彩配置（ICC profile）体检：把"这张图说自己是什么颜色"读出来。
//
// 为什么值得单独一个工具：同一张图在 iPhone 上和在 Windows 上不一样，九成是因为
// 一张带 Display P3 的配置、另一张没带（浏览器就按 sRGB 猜）。而"带没带、带的是哪个"
// 从文件名和扩展名都看不出来 —— 它藏在 PNG 的 iCCP 块、JPEG 的 APP2 段、WebP 的 ICCP 块、
// AVIF 的 colr 盒里，只有解出来才知道。
//
// 三个必须说清的事：
//   1. 配置文件只是"声明"，浏览器/编辑器用不用它由软件决定。带 P3 配置的图在没有色彩管理的
//      软件里会显示成过饱和。
//   2. 认"这是哪个空间"靠两样东西：色彩基色的 XYZ 矩阵（数值比）+ 描述字符串。
//      只有 sRGB 有一张能逐位对上的标准表，其他空间按描述关键字认，认不出就老实说"自定义"。
//   3. 曲线的类型决定 gamma：count=0 是恒等，count=1 是 u8Fixed8 的 gamma 值，
//      count>1 是一张 16 位查找表 —— 表型的要跟 sRGB 曲线比一遍才知道是不是 sRGB 曲线。
//
// 零 DOM、零依赖。容器定位复用 apng.js 的 readChunks（PNG）与本模块自带的小遍历。

import { readChunks } from "./apng.js";

/** 设备类别 */
export const CLASSES = {
  scnr: "输入设备（扫描仪/相机）",
  mntr: "显示设备",
  prtr: "输出设备（打印机）",
  link: "设备链接",
  spac: "色彩空间",
  abst: "抽象配置",
  nmcl: "命名色",
};

/** 数据色彩空间 */
export const DATA_SPACES = {
  "RGB ": "RGB",
  GRAY: "灰度",
  CMYK: "CMYK",
  "Lab ": "Lab",
  "XYZ ": "XYZ",
  "3CLR": "3 色",
  "4CLR": "4 色",
  "5CLR": "5 色",
  "6CLR": "6 色",
};

/** 渲染意图 */
export const INTENTS = ["感知（可感知）", "相对色度", "饱和度", "绝对色度"];

/** sRGB 的 ICC 基色矩阵（D50 适配后，s15Fixed16）。只有这一套能逐位对上 */
export const SRGB_PRIMARIES = {
  r: [0.4360, 0.2225, 0.0139],
  g: [0.3851, 0.7169, 0.0971],
  b: [0.1431, 0.0606, 0.7141],
};

const u16 = (b, at) => (b[at] << 8) | b[at + 1];
const u32 = (b, at) => ((b[at] << 24) | (b[at + 1] << 16) | (b[at + 2] << 8) | b[at + 3]) >>> 0;
const s15 = (b, at) => (u32(b, at) | 0) / 65536;
const fourcc = (b, at) => String.fromCharCode(b[at], b[at + 1], b[at + 2], b[at + 3]);

/* ------------------------------ 容器定位 ------------------------------ */

/** WebP：RIFF 块（长度按偶数字节对齐） */
function webpChunks(b) {
  const out = [];
  const riffSize = ((b[4] | (b[5] << 8) | (b[6] << 16) | (b[7] << 24)) >>> 0) + 8;
  const end = Math.min(b.length, riffSize || b.length);
  let at = 12;
  while (at + 8 <= end) {
    const type = fourcc(b, at);
    const size = (b[at + 4] | (b[at + 5] << 8) | (b[at + 6] << 16) | (b[at + 7] << 24)) >>> 0;
    const body = at + 8;
    if (body + size > end) break;
    out.push({ type, start: body, end: body + size });
    at = body + size + (size & 1);
  }
  return out;
}

/** JPEG：走段，只收 APP2（ICC_PROFILE） */
function jpegApp2(b) {
  const out = [];
  let p = 2;
  while (p + 4 <= b.length) {
    if (b[p] !== 0xff) break;
    const marker = b[p + 1];
    if (marker === 0xd8 || marker === 0xd9 || (marker >= 0xd0 && marker <= 0xd7)) {
      p += 2;
      continue;
    }
    if (marker === 0xda) break;
    const len = u16(b, p + 2);
    if (len < 2) break;
    const body = p + 4;
    const end = p + 2 + len;
    if (end > b.length) break;
    if (marker === 0xe2 && fourcc(b, body) === "ICC_") {
      // "ICC_PROFILE\0" + 序号 + 总数 + 配置数据
      out.push({ seq: b[body + 12], total: b[body + 13], start: body + 14, end });
    }
    p = end;
  }
  return out.sort((x, y) => x.seq - y.seq);
}

/** AVIF：顶层找 colr（subtype 'prof'），盒里直接是配置数据 */
function avifColr(b) {
  let at = 0;
  const found = [];
  while (at + 8 <= b.length) {
    const size = u32(b, at);
    const type = fourcc(b, at + 4);
    if (size < 8 || at + size > b.length) break;
    if (type === "colr" && fourcc(b, at + 8) === "prof") found.push({ start: at + 12, end: at + size });
    at += size;
  }
  return found;
}

/**
 * 找出文件里的 ICC 配置数据（不解析，只定位），返回**数据本身**而不是偏移：
 * 偏移在不同容器里含义不同（块体、段体、盒体），直接给字节最不容易用错。
 * @param {Uint8Array} b
 * @returns {{kind:string, data:Uint8Array, compressed:boolean}|null}
 */
export function locateIcc(b) {
  if (!b || b.length < 12) return null;
  // PNG：iCCP = 关键字 \0 压缩方法(1) zlib 数据
  if (b[0] === 0x89 && b[1] === 0x50) {
    let chunks;
    try {
      chunks = readChunks(b);
    } catch {
      return null;
    }
    const iccp = chunks.find((c) => c.type === "iCCP");
    if (!iccp) return null;
    const body = iccp.body;
    let at = 0;
    while (at < body.length && body[at] !== 0) at += 1;
    // 跳过关键字后的 0 与压缩方法字节，剩下是 zlib 流
    const dataAt = at + 2;
    if (dataAt >= body.length) return null;
    return { kind: "PNG iCCP 块", data: body.subarray(dataAt), compressed: true };
  }
  // JPEG：APP2 ICC_PROFILE（可能分几段，拼起来才算完整）
  if (b[0] === 0xff && b[1] === 0xd8) {
    const segs = jpegApp2(b);
    if (!segs.length) return null;
    // 分段时要按序号拼回完整配置
    if (segs.length === 1) {
      return { kind: "JPEG APP2 段", data: b.subarray(segs[0].start, segs[0].end), compressed: false };
    }
    const total = segs.reduce((n, s) => n + (s.end - s.start), 0);
    const joined = new Uint8Array(total);
    let at = 0;
    for (const s of segs) {
      joined.set(b.subarray(s.start, s.end), at);
      at += s.end - s.start;
    }
    return { kind: `JPEG APP2 段（分 ${segs.length} 段拼接）`, data: joined, compressed: false };
  }
  // WebP：ICCP 块，不压缩
  if (fourcc(b, 0) === "RIFF" && fourcc(b, 8) === "WEBP") {
    const iccp = webpChunks(b).find((c) => c.type === "ICCP");
    if (!iccp) return null;
    return { kind: "WebP ICCP 块", data: b.subarray(iccp.start, iccp.end), compressed: false };
  }
  // AVIF：colr/prof
  if (fourcc(b, 4) === "ftyp") {
    const colr = avifColr(b)[0];
    if (!colr) return null;
    return { kind: "AVIF colr 盒（prof）", data: b.subarray(colr.start, colr.end), compressed: false };
  }
  return null;
}

/** PNG 的 iCCP 是 zlib 压过的，得先解开。浏览器与 Node 都有 DecompressionStream。 */
export async function inflateIcc(bytes) {
  if (typeof DecompressionStream === "undefined") throw new Error("当前环境不支持解压 iCCP 块");
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/* ------------------------------ 解析 ------------------------------ */

/** 读一个 tag 的内容（返回原始字节切片） */
function tagBytes(b, offset, size) {
  if (offset + size > b.length || size < 8) return null;
  return b.subarray(offset, offset + size);
}

/** 'XYZ ' 类型：4 字节保留 + 3 个 s15Fixed16 */
function readXyz(b, t) {
  if (!t || fourcc(t, 0) !== "XYZ " || t.length < 20) return null;
  return [s15(t, 8), s15(t, 12), s15(t, 16)];
}

/** 'desc'（v2 textDescription）：ASCII 描述 */
function readDesc(b, t) {
  if (!t) return "";
  if (fourcc(t, 0) === "desc" && t.length > 12) {
    const n = u32(t, 8);
    let s = "";
    for (let i = 0; i < Math.min(n, 200); i += 1) {
      const c = t[12 + i];
      if (c === 0) break;
      s += String.fromCharCode(c);
    }
    return s.trim();
  }
  // 'mluc'（v4 多语言）：取第一条 UTF-16BE 记录
  if (fourcc(t, 0) === "mluc" && t.length > 28) {
    const count = u32(t, 8);
    if (!count) return "";
    const len = u32(t, 20);
    const off = u32(t, 24);
    let s = "";
    for (let i = 0; i + 1 < len && i < 200; i += 2) {
      const c = u16(t, off + i);
      if (!c) break;
      s += String.fromCharCode(c);
    }
    return s.trim();
  }
  if (fourcc(t, 0) === "text" && t.length > 4) {
    let s = "";
    for (let i = 4; i < t.length; i += 1) {
      if (!t[i]) break;
      s += String.fromCharCode(t[i]);
    }
    return s.trim();
  }
  return "";
}

/** sRGB 的传输函数 */
function srgbCurve(x) {
  return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
}

/** 曲线的含义：恒等 / 单一 gamma / 查找表（'para' 参数型另走 readPara） */
function readCurve(b, t) {
  if (!t) return null;
  if (fourcc(t, 0) === "para") return readPara(t);
  if (fourcc(t, 0) !== "curv" || t.length < 12) return null;
  const count = u32(t, 8);
  if (count === 0) return { kind: "identity", label: "线性（恒等）", gamma: 1 };
  if (count === 1) {
    const g = u16(t, 12) / 256;
    return { kind: "gamma", label: `gamma ${g.toFixed(2)}`, gamma: g };
  }
  // 查找表：按比例抽样跟 sRGB 曲线比一遍，误差够小就认成 sRGB
  let maxErr = 0;
  const samples = Math.min(count, 256);
  for (let i = 0; i < samples; i += 1) {
    const idx = samples === 1 ? 0 : Math.round((i / (samples - 1)) * (count - 1));
    const x = count === 1 ? 0 : idx / (count - 1);
    const v = u16(t, 12 + idx * 2) / 65535;
    maxErr = Math.max(maxErr, Math.abs(v - srgbCurve(x)));
  }
  if (maxErr < 0.01) return { kind: "srgb", label: `sRGB 曲线（${count} 项查找表）`, gamma: null, maxErr };
  return { kind: "table", label: `${count} 项查找表（自定义曲线）`, gamma: null, maxErr };
}

/**
 * 参数型曲线 'para'：ICC v4 的正规写法，真实配置（Chrome、相机、厂商显示器）基本都用它。
 * funcType 0→Y=X^g，1→(aX+b)^g，2→(aX+b)^g+c，3→分段 (aX+b)^g / cX，4→分段 (aX+b)^g+e / cX+f
 */
function readPara(t) {
  if (t.length < 12) return null;
  const fn = u16(t, 8);
  const p = [];
  for (let i = 0; i < 7; i += 1) {
    const at = 12 + i * 4;
    p.push(at + 4 <= t.length ? s15(t, at) : 0);
  }
  const [g, a, bb, c, d, e, f] = p;
  if (fn === 0) return { kind: "gamma", label: `gamma ${g.toFixed(2)}（参数型）`, gamma: g };
  if (fn < 1 || fn > 4) return { kind: "parametric", label: `参数曲线 func ${fn}（未知类型）`, gamma: null };
  const evalAt = (x) => {
    if (fn === 1) return x >= -bb / a ? (a * x + bb) ** g : 0;
    if (fn === 2) return (a * x + bb) ** g + c;
    if (fn === 3) return x >= d ? (a * x + bb) ** g : c * x;
    return x >= d ? (a * x + bb) ** g + e : c * x + f;
  };
  let maxErr = 0;
  for (let i = 0; i <= 100; i += 1) {
    const x = i / 100;
    const v = Math.min(1, Math.max(0, evalAt(x)));
    maxErr = Math.max(maxErr, Math.abs(v - srgbCurve(x)));
  }
  if (maxErr < 0.01) return { kind: "srgb", label: `sRGB 曲线（参数型 func ${fn}）`, gamma: null, maxErr };
  return { kind: "parametric", label: `参数曲线 func ${fn}（非 sRGB）`, gamma: null, maxErr };
}

/** 基色矩阵跟 sRGB 的标准表差多少（逐分量绝对值求和） */
export function primariesError(primaries) {
  if (!primaries || !primaries.r) return Infinity;
  let err = 0;
  for (const k of ["r", "g", "b"]) {
    for (let i = 0; i < 3; i += 1) err += Math.abs(primaries[k][i] - SRGB_PRIMARIES[k][i]);
  }
  return err;
}

/** 认空间：只有 sRGB 有逐位对得上的标准表，其他按描述关键字认 */
export function identifySpace(parsed) {
  const err = primariesError(parsed.primaries);
  if (err < 0.02) return { name: "sRGB", how: "基色矩阵与标准表一致" };
  const d = (parsed.description || "").toLowerCase();
  const known = [
    ["display p3", "Display P3"],
    ["p3", "Display P3"],
    ["adobe rgb", "Adobe RGB (1998)"],
    ["prophoto", "ProPhoto RGB"],
    ["rec. 2020", "Rec. 2020"],
    ["rec2020", "Rec. 2020"],
    ["apple rgb", "Apple RGB"],
    ["srgb", "sRGB"],
    ["gray", "灰度"],
    ["gamma 2.2", "灰度 gamma 2.2"],
  ];
  for (const [key, name] of known) if (d.includes(key)) return { name, how: `按描述「${parsed.description}」判断` };
  return { name: "自定义", how: "基色矩阵对不上标准表，描述里也没有已知关键字" };
}

/**
 * 解析一份 ICC 配置。
 * @param {Uint8Array} b
 */
export function parseIcc(b) {
  const out = {
    valid: false,
    size: 0,
    declaredSize: 0,
    version: "",
    className: "",
    classCode: "",
    dataSpace: "",
    pcs: "",
    intent: 0,
    intentLabel: "",
    whitePoint: null,
    primaries: null,
    trc: null,
    gamma: null,
    description: "",
    copyright: "",
    date: null,
    tagCount: 0,
    tags: [],
    space: null,
    error: null,
    verdict: [],
  };
  if (!b || b.length < 132) {
    out.error = "太短，不是 ICC 配置";
    return out;
  }
  if (fourcc(b, 36) !== "acsp") {
    out.error = "没有 acsp 签名：不是 ICC 配置";
    return out;
  }
  out.valid = true;
  out.declaredSize = u32(b, 0);
  out.size = b.length;
  const major = b[8];
  const minor = b[9];
  const bug = b[10];
  out.version = `${major}.${minor >> 4}.${bug}`;
  out.classCode = fourcc(b, 12);
  out.className = CLASSES[out.classCode] || out.classCode;
  out.dataSpace = DATA_SPACES[fourcc(b, 16)] || fourcc(b, 16).trim();
  out.pcs = DATA_SPACES[fourcc(b, 20)] || fourcc(b, 20).trim();
  out.intent = u32(b, 64);
  out.intentLabel = INTENTS[out.intent] || `未知（${out.intent}）`;
  out.date = { year: u16(b, 24), month: u16(b, 26), day: u16(b, 28), hour: u16(b, 30), minute: u16(b, 32) };
  out.whitePoint = [s15(b, 68), s15(b, 72), s15(b, 76)];

  const count = u32(b, 128);
  out.tagCount = count;
  const map = new Map();
  for (let i = 0; i < count; i += 1) {
    const at = 132 + i * 12;
    if (at + 12 > b.length) break;
    const sig = fourcc(b, at);
    const off = u32(b, at + 4);
    const size = u32(b, at + 8);
    const t = tagBytes(b, off, size);
    if (!t) continue;
    map.set(sig, t);
    out.tags.push({ sig, size, type: fourcc(t, 0) });
  }

  const r = readXyz(b, map.get("rXYZ"));
  const g = readXyz(b, map.get("gXYZ"));
  const bl = readXyz(b, map.get("bXYZ"));
  if (r && g && bl) out.primaries = { r, g, b: bl };
  const trc = readCurve(b, map.get("kTRC")) || readCurve(b, map.get("rTRC"));
  out.trc = trc;
  out.gamma = trc?.gamma ?? null;
  out.description = readDesc(b, map.get("desc")) || readDesc(b, map.get("dmnd")) || readDesc(b, map.get("dmdd"));
  const cprt = readDesc(b, map.get("cprt"));
  if (cprt) out.copyright = cprt;

  out.space = identifySpace(out);
  if (out.declaredSize && Math.abs(out.declaredSize - out.size) > 4) {
    out.verdict.push(`头部声明的长度 ${out.declaredSize} B 与实际 ${out.size} B 不一致：配置可能被截断。`);
  }
  if (out.classCode === "prtr") out.verdict.push("这是打印机的输出配置（prtr）：套在屏幕上会偏，打印预览才有意义。");
  if (out.space.name === "Display P3") {
    out.verdict.push("Display P3：色域比 sRGB 宽，在没有色彩管理的软件里会显示成过饱和。");
  }
  if (!out.description) out.verdict.push("没有描述字符串：认空间只能靠基色矩阵。");
  if (!out.verdict.length) out.verdict.push(`看起来正常：${out.space.name}，${out.className}，${out.pcs} PCS。`);
  return out;
}
