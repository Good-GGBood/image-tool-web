/**
 * 隐私体检与清理：看出一张图要发出去之前会泄露什么，再决定删哪些。
 *
 * 为什么不是「一键删干净」就完事：
 *   相机原图带的 EXIF 里混着三类东西，价值完全不同 ——
 *     GPS 坐标、相机序列号、原始文件名   删掉，这是隐私
 *     拍摄时间、镜头型号、曝光参数       你相机里留着有用，发出去可能不想让人知道
 *     朝向（Orientation）、色彩空间      删了图会躺倒或变色，必须留
 *   「全删」会把第三类一起干掉，结果图是歪的。所以这个工具先分类再动手。
 *
 * 跟 `exif.js` 的 `stripExif` 的边界（这是它存在的理由）：
 *   `stripExif` 只削 JPEG 的 APP1/Exif 段，一个开关、不看内容。
 *   这里跨 JPEG 和 PNG 两种格式，认 APP1 / APP13(Photoshop IRB) / COM 注释 /
 *   PNG 的 tEXt·iTXt·zTXt·eXIf·tIME，并且按**隐私等级**分类，可以只删高危项。
 *
 * 跟 `metawrite.js` 的边界：
 *   `metawrite` 往文件里**写**描述/作者/版权，不剥离。
 *
 * 零 DOM，只吃字节。
 */

import { crc32 } from "./metawrite.js";

/** 隐私等级：high 必须删，mid 看场合，low 删了会坏图。 */
export const LEVELS = [
  { key: "high", label: "高危", hint: "能定位到你或你的设备" },
  { key: "mid", label: "一般", hint: "设备与拍摄信息" },
  { key: "low", label: "保图", hint: "删了图会歪或变色" },
];

/**
 * JPEG APP1/Exif 里认识的标签。`name` 是给人看的，`level` 决定默认删不删。
 * 不在表里的 tag 一律算 mid —— 不认识的东西不假装安全，也不假装危险。
 */
export const EXIF_TAGS = {
  0x010e: { name: "图像描述", level: "mid" },
  0x010f: { name: "相机制造商", level: "mid" },
  0x0110: { name: "相机型号", level: "mid" },
  0x0112: { name: "朝向", level: "low" },
  0x011a: { name: "水平分辨率", level: "low" },
  0x011b: { name: "垂直分辨率", level: "low" },
  0x0128: { name: "分辨率单位", level: "low" },
  0x0131: { name: "处理软件", level: "mid" },
  0x0132: { name: "修改时间", level: "mid" },
  0x013b: { name: "作者", level: "high" },
  0x8298: { name: "版权", level: "mid" },
  0x829a: { name: "曝光时间", level: "mid" },
  0x829d: { name: "光圈", level: "mid" },
  0x8827: { name: "ISO", level: "mid" },
  0x9003: { name: "拍摄时间", level: "high" },
  0x9004: { name: "数字化时间", level: "high" },
  0x920a: { name: "焦距", level: "mid" },
  0xa002: { name: "像素宽", level: "low" },
  0xa003: { name: "像素高", level: "low" },
  0xa430: { name: "所有者名称", level: "high" },
  0xa431: { name: "机身序列号", level: "high" },
  0xa432: { name: "镜头规格", level: "mid" },
  0xa433: { name: "镜头制造商", level: "mid" },
  0xa434: { name: "镜头型号", level: "mid" },
  0xa435: { name: "镜头序列号", level: "high" },
  0xc4a5: { name: "打印信息", level: "mid" },
};

/** GPS 子 IFD 的标签。整块都算高危 —— 有了经纬度就能知道你在哪。 */
export const GPS_TAGS = {
  0: { name: "GPS 版本", level: "high" },
  1: { name: "纬度参考", level: "high" },
  2: { name: "纬度", level: "high" },
  3: { name: "经度参考", level: "high" },
  4: { name: "经度", level: "high" },
  5: { name: "高度参考", level: "high" },
  6: { name: "高度", level: "high" },
  7: { name: "时间戳", level: "high" },
  12: { name: "速度参考", level: "high" },
  13: { name: "速度", level: "high" },
  16: { name: "移动方向参考", level: "high" },
  17: { name: "移动方向", level: "high" },
  23: { name: "方位参考", level: "high" },
  24: { name: "方位", level: "high" },
  29: { name: "拍摄日期", level: "high" },
  31: { name: "GPS 定位误差", level: "high" },
};

/**
 * PNG 里会带信息的块。
 * tEXt/iTXt/zTXt 是自由文本，关键词五花八门，一律 mid 起步；
 * eXIf 里可能塞整套 EXIF，按它自己的标签走。
 */
export const PNG_CHUNKS = {
  tEXt: { name: "文本", level: "mid" },
  zTXt: { name: "压缩文本", level: "mid" },
  iTXt: { name: "国际文本", level: "mid" },
  eXIf: { name: "EXIF 数据", level: "high" },
  tIME: { name: "最后修改时间", level: "mid" },
  pHYs: { name: "像素物理尺寸", level: "low" },
  gAMA: { name: "伽马", level: "low" },
  cHRM: { name: "色度", level: "low" },
  sRGB: { name: "色彩空间", level: "low" },
  iCCP: { name: "ICC 配置文件", level: "low" },
  bKGD: { name: "背景色", level: "low" },
  sBIT: { name: "有效位数", level: "low" },
  tRNS: { name: "透明色", level: "low" },
};

/** 默认删哪些等级。low 永远不删 —— 删了图会躺倒或变色。 */
export const DEFAULT = {
  removeHigh: true,
  removeMid: false,
  removeCom: true, // JPEG 注释段，几乎总是导出软件塞的
  removeApp13: true, // Photoshop IRB：XMP、历史记录、缩略图
};

export const MARK = {
  SOI: 0xd8,
  EOI: 0xd9,
  SOS: 0xda,
  APP1: 0xe1,
  APP13: 0xed,
  APP2: 0xe2,
  COM: 0xfe,
};

export function isJpeg(bytes) {
  return bytes.length > 3 && bytes[0] === 0xff && bytes[1] === MARK.SOI;
}

export function isPng(bytes) {
  return (
    bytes.length > 8 &&
    bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47
  );
}

export function normalize(opts) {
  const o = opts ?? {};
  return {
    removeHigh: o.removeHigh !== false,
    removeMid: o.removeMid === true,
    removeCom: o.removeCom !== false,
    removeApp13: o.removeApp13 !== false,
  };
}

/** 一个开关都不用，就是「什么都不删」。 */
export function isIdentity(opts) {
  const o = normalize(opts);
  return !o.removeHigh && !o.removeMid && !o.removeCom && !o.removeApp13;
}

/* ----------------------------------------------------------------- 扫描 */

/**
 * 走一遍 JPEG 的标记段，返回段列表。到 SOS 就停 —— 后面是压缩数据，
 * 里面可能碰巧出现 0xFF,0xE1，当成段就毁了整张图。
 */
export function jpegSegments(bytes) {
  const out = [];
  if (!isJpeg(bytes)) return out;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let p = 2;
  while (p + 4 <= bytes.length) {
    if (bytes[p] !== 0xff) break;
    const marker = bytes[p + 1];
    // 无长度的标记
    if (marker === 0xd8 || marker === 0xd9 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) {
      p += 2;
      continue;
    }
    if (marker === MARK.SOS) break;
    const len = view.getUint16(p + 2);
    if (len < 2 || p + 2 + len > bytes.length) break;
    const end = p + 2 + len;
    out.push({ marker, start: p, end, len, label: markerName(marker) });
    p = end;
  }
  return out;
}

function markerName(m) {
  if (m === MARK.APP1) return "APP1";
  if (m === MARK.APP13) return "APP13";
  if (m === MARK.APP2) return "APP2";
  if (m === MARK.COM) return "COM";
  if (m >= 0xe0 && m <= 0xef) return `APP${m - 0xe0}`;
  if (m >= 0xe0) return `E${m.toString(16)}`;
  return `M${m.toString(16)}`;
}

/** APP1 段里是不是 "Exif\0\0" 开头。 */
export function isExifSegment(bytes, seg) {
  const p = seg.start + 4;
  return (
    bytes[p] === 0x45 && bytes[p + 1] === 0x78 && bytes[p + 2] === 0x69 && bytes[p + 3] === 0x66
  );
}

/** APP1 段里是不是 "http://ns.adobe.com/xap/1.0/\0" —— XMP。 */
export function isXmpSegment(bytes, seg) {
  const p = seg.start + 4;
  return (
    bytes[p] === 0x68 && bytes[p + 1] === 0x74 && bytes[p + 2] === 0x74 && bytes[p + 3] === 0x70
  );
}

/**
 * 读 TIFF 里的 IFD，把每个标签摊平成 { tag, name, level, ifd }。
 * 只读不写 —— 剥离是整个段一起删的，不需要重建 TIFF。
 */
export function readIfdEntries(bytes, tiffStart, tiffEnd) {
  const out = [];
  if (tiffEnd - tiffStart < 8) return out;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let little;
  if (bytes[tiffStart] === 0x49 && bytes[tiffStart + 1] === 0x49) little = true;
  else if (bytes[tiffStart] === 0x4d && bytes[tiffStart + 1] === 0x4d) little = false;
  else return out;
  const magic = view.getUint16(tiffStart + 2, little);
  if (magic !== 42) return out;
  const ifd0 = tiffStart + view.getUint32(tiffStart + 4, little);
  const seen = new Set();
  // tiffStart 必须一路带下去：IFD 里的指针是相对 TIFF 头的偏移，
  // 少了它子 IFD 一律算错位置。这个函数第一版在这里写了个永远返回 0 的假
  // tiffStart()，结果 GPS 与 Exif 子 IFD 全读不出来。
  readOneIfd(view, ifd0, tiffEnd, little, "IFD0", out, seen, 0, tiffStart);
  return out;
}

function readOneIfd(view, start, end, little, label, out, seen, depth, tiffStart) {
  if (depth > 3 || seen.has(start) || start < 0 || start + 2 > end) return;
  seen.add(start);
  const count = view.getUint16(start, little);
  if (count > 512) return; // 明显不对，别硬读
  for (let i = 0; i < count; i++) {
    const p = start + 2 + i * 12;
    if (p + 12 > end) break;
    const tag = view.getUint16(p, little);
    // 两个指针 IFD：GPS(0x8825) 与 Exif 子 IFD(0x8769)
    if (tag === 0x8825 || tag === 0x8769) {
      const off = view.getUint32(p + 8, little);
      const sub = tiffStart + off;
      if (off > 0 && sub < end) {
        readOneIfd(view, sub, end, little, tag === 0x8825 ? "GPS" : "Exif", out, seen, depth + 1, tiffStart);
      }
      continue;
    }
    const info = label === "GPS" ? GPS_TAGS[tag] : EXIF_TAGS[tag];
    out.push({
      tag,
      ifd: label,
      name: info?.name ?? (label === "GPS" ? `GPS 0x${tag.toString(16)}` : `0x${tag.toString(16)}`),
      level: info?.level ?? "mid",
    });
  }
}

/**
 * 体检。返回这张图会泄露什么，按等级分好组。
 *
 * @returns {{format:string, groups:Array, total:number, worstLevel:string|null, segments:Array}}
 */
export function inspect(bytes) {
  if (isPng(bytes)) return inspectPng(bytes);
  if (isJpeg(bytes)) return inspectJpeg(bytes);
  return { format: "unknown", groups: [], total: 0, worstLevel: null, segments: [] };
}

function inspectJpeg(bytes) {
  const segs = jpegSegments(bytes);
  const items = [];
  for (const seg of segs) {
    if (seg.marker === MARK.APP1) {
      if (isExifSegment(bytes, seg)) {
        const entries = readIfdEntries(bytes, seg.start + 10, seg.end);
        const gps = entries.filter((e) => e.ifd === "GPS");
        const rest = entries.filter((e) => e.ifd !== "GPS");
        for (const e of gps) items.push({ kind: "exif", seg, tag: e.tag, name: e.name, level: e.level, group: "GPS 坐标" });
        for (const e of rest) items.push({ kind: "exif", seg, tag: e.tag, name: e.name, level: e.level, group: "相机与拍摄" });
      } else if (isXmpSegment(bytes, seg)) {
        items.push({ kind: "xmp", seg, name: "XMP 元数据", level: "mid", group: "其他" });
      } else {
        items.push({ kind: "app1", seg, name: "APP1（非 EXIF）", level: "mid", group: "其他" });
      }
    } else if (seg.marker === MARK.APP13) {
      items.push({ kind: "app13", seg, name: "Photoshop 资源块", level: "mid", group: "其他" });
    } else if (seg.marker === MARK.COM) {
      items.push({ kind: "com", seg, name: "注释段", level: "mid", group: "其他" });
    } else if (seg.marker === MARK.APP2) {
      items.push({ kind: "app2", seg, name: "APP2（ICC）", level: "low", group: "保图" });
    }
  }
  return buildResult("jpeg", items, segs);
}

function inspectPng(bytes) {
  const chunks = pngChunks(bytes);
  const items = [];
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (const c of chunks) {
    const info = PNG_CHUNKS[c.type];
    if (!info) continue;
    let name = info.name;
    let level = info.level;
    // tEXt 系列：把关键词读出来，比「文本」有用得多
    if (c.type === "tEXt" || c.type === "iTXt" || c.type === "zTXt") {
      const kw = pngKeyword(bytes, c);
      if (kw) name = `文本：${kw}`;
      // 关键词里出现这些词，一律升级
      if (/gps|location|author|creator|copyright|owner|serial/i.test(kw)) level = "high";
    }
    items.push({ kind: "chunk", chunk: c, name, level, group: level === "low" ? "保图" : "其他" });
  }
  return buildResult("png", items, chunks);
}

/** PNG 文本块的关键词（前 79 字节，0 结尾）。 */
function pngKeyword(bytes, c) {
  const start = c.start + 8;
  const stop = start + Math.min(79, c.len);
  let z = start;
  while (z < stop && bytes[z] !== 0) z += 1;
  if (z === start) return "";
  try {
    return new TextDecoder("latin1").decode(bytes.subarray(start, z));
  } catch {
    return "";
  }
}

function buildResult(format, items, segments) {
  const groups = new Map();
  for (const it of items) {
    const key = it.level;
    if (!groups.has(key)) groups.set(key, { level: key, items: [] });
    groups.get(key).items.push(it);
  }
  const order = { high: 0, mid: 1, low: 2 };
  const sorted = [...groups.values()].sort((a, b) => order[a.level] - order[b.level]);
  for (const g of sorted) {
    const seen = new Set();
    g.items = g.items.filter((it) => {
      const k = `${it.name}|${it.tag ?? ""}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  }
  const total = items.length;
  const worstLevel = sorted.length ? sorted[0].level : null;
  return { format, groups: sorted, total, worstLevel, segments };
}

/* ----------------------------------------------------------------- 剥离 */

/**
 * 按选项删。返回新字节数组，不动传入的。
 *
 * 原则：**只删整个段/块，永远不改剩下的字节。** 重新编码像素是另一个操作，
 * 这里一个像素都不碰 —— 所以剥完的图跟原图看起来完全一样（除了那些看不见的信息）。
 */
export function strip(bytes, opts) {
  const o = normalize(opts);
  if (isPng(bytes)) return stripPng(bytes, o);
  if (isJpeg(bytes)) return stripJpeg(bytes, o);
  return { bytes, removed: 0, removedBytes: 0, kinds: [] };
}

function shouldRemove(level, o) {
  if (level === "low") return false; // 永远保
  if (level === "high") return o.removeHigh;
  return o.removeMid;
}

function stripJpeg(bytes, o) {
  const segs = jpegSegments(bytes);
  const kill = new Set();
  const kinds = new Set();
  for (const seg of segs) {
    let level = "low";
    let kind = null;
    if (seg.marker === MARK.APP1) {
      if (isExifSegment(bytes, seg)) {
        // EXIF 整段删 —— 段内混着高低危标签，单独摘某个标签要重建 TIFF，
        // 那比整段删风险大得多，而且重建后偏移容易错。
        // 除非只删低危（不可能），所以这里看「有没有任何高/中危标签要删」。
        const entries = readIfdEntriesSafe(bytes, seg);
        level = entries.some((e) => shouldRemove(e.level, o)) ? "high" : "low";
        kind = "exif";
      } else {
        level = "mid";
        kind = isXmpSegment(bytes, seg) ? "xmp" : "app1";
      }
    } else if (seg.marker === MARK.APP13) {
      level = o.removeApp13 ? "high" : "low";
      kind = "app13";
    } else if (seg.marker === MARK.COM) {
      level = o.removeCom ? "high" : "low";
      kind = "com";
    } else {
      continue; // APP2(ICC)、APP0(JFIF) 等一律不动
    }
    if (level === "low") continue;
    if (kind === "app13" && !o.removeApp13) continue;
    if (kind === "com" && !o.removeCom) continue;
    for (let i = seg.start; i < seg.end; i++) kill.add(i);
    kinds.add(kind);
  }
  if (!kill.size) return { bytes, removed: 0, removedBytes: 0, kinds: [] };
  const out = new Uint8Array(bytes.length - kill.size);
  let w = 0;
  for (let i = 0; i < bytes.length; i++) if (!kill.has(i)) out[w++] = bytes[i];
  const removedBytes = kill.size;
  return { bytes: out, removed: kinds.size, removedBytes, kinds: [...kinds] };
}

/** EXIF 段整段删，所以这里读失败也当「有高/中危」处理 —— 宁可多删。 */
function readIfdEntriesSafe(bytes, seg) {
  try {
    const entries = readIfdEntries(bytes, seg.start + 10, seg.end);
    return entries.length ? entries : [{ level: "mid" }];
  } catch {
    return [{ level: "mid" }];
  }
}

function stripPng(bytes, o) {
  const chunks = pngChunks(bytes);
  const kill = new Set();
  const kinds = new Set();
  for (const c of chunks) {
    const info = PNG_CHUNKS[c.type];
    if (!info) continue;
    let level = info.level;
    if (c.type === "tEXt" || c.type === "iTXt" || c.type === "zTXt") {
      const kw = pngKeyword(bytes, c);
      if (/gps|location|author|creator|copyright|owner|serial/i.test(kw)) level = "high";
    }
    if (!shouldRemove(level, o)) continue;
    for (let i = c.start; i < c.end; i++) kill.add(i);
    kinds.add(c.type);
  }
  if (!kill.size) return { bytes, removed: 0, removedBytes: 0, kinds: [] };
  const out = new Uint8Array(bytes.length - kill.size);
  let w = 0;
  for (let i = 0; i < bytes.length; i++) if (!kill.has(i)) out[w++] = bytes[i];
  return { bytes: out, removed: kinds.size, removedBytes: kill.size, kinds: [...kinds] };
}

/** 走一遍 PNG 块，返回 [{ type, start, end, len }]，到 IEND 停。 */
export function pngChunks(bytes) {
  const out = [];
  if (!isPng(bytes)) return out;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let p = 8;
  while (p + 12 <= bytes.length) {
    const len = view.getUint32(p);
    const end = p + 12 + len;
    if (end > bytes.length) break;
    const type = String.fromCharCode(bytes[p + 4], bytes[p + 5], bytes[p + 6], bytes[p + 7]);
    out.push({ type, start: p, end, len });
    if (type === "IEND") break;
    p = end;
  }
  return out;
}

/** 帮面板写一句结论。 */
export function verdict(result) {
  if (!result || result.total === 0) return "这张图很干净，看不出什么能定位到你。";
  const high = result.groups.find((g) => g.level === "high");
  const mid = result.groups.find((g) => g.level === "mid");
  const bits = [];
  if (high) {
    const gps = high.items.some((i) => /GPS|纬度|经度|高度/.test(i.name));
    bits.push(gps ? `${high.items.length} 项高危，含位置信息` : `${high.items.length} 项高危`);
  }
  if (mid) bits.push(`${mid.items.length} 项一般信息`);
  return `这张图带 ${bits.join("、")}。`;
}

/** 人类可读的字节数差。 */
export function describeStrip(res) {
  if (!res || !res.removedBytes) return "没删东西";
  return `删掉 ${res.removedBytes} B（${res.kinds.join("、")}）`;
}

export { crc32 };
