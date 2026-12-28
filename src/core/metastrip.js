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

import { rebuildTiff } from "./tiff-filter.js";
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
  0x9010: { name: "修改时区", level: "mid" },
  0x9011: { name: "拍摄时区", level: "high" },
  0x9012: { name: "数字化时区", level: "high" },
  0x9290: { name: "修改时间小数秒", level: "mid" },
  0x9291: { name: "拍摄时间小数秒", level: "high" },
  0x9292: { name: "数字化时间小数秒", level: "high" },
  0xa001: { name: "色彩空间", level: "low" },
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
  removeXmp: true,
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
    removeXmp: o.removeXmp == null ? o.removeHigh !== false : o.removeXmp === true,
    removeCom: o.removeCom !== false,
    removeApp13: o.removeApp13 !== false,
  };
}

/** 一个开关都不用，就是「什么都不删」。 */
export function isIdentity(opts) {
  const o = normalize(opts);
  return !o.removeHigh && !o.removeMid && !o.removeXmp && !o.removeCom && !o.removeApp13;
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
    if (marker === 0xff) { p++; continue; }
    if (marker === MARK.EOI || marker === 0) break;
    // 无长度的标记
    if (marker === 0xd8 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) {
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
    p + 6 <= seg.end && bytes[p] === 0x45 && bytes[p + 1] === 0x78 &&
    bytes[p + 2] === 0x69 && bytes[p + 3] === 0x66 && !bytes[p + 4] && !bytes[p + 5]
  );
}

/** APP1 段里是不是 "http://ns.adobe.com/xap/1.0/\0" —— XMP。 */
export function isXmpSegment(bytes, seg) {
  const p = seg.start + 4;
  const prefix = new TextDecoder().decode(bytes.subarray(p, Math.min(p + 44, seg.end)));
  return prefix.startsWith("http://ns.adobe.com/xap/1.0/\0") ||
    prefix.startsWith("http://ns.adobe.com/xmp/extension/\0");
}

/**
 * 读 TIFF 里的 IFD，把每个标签摊平成 { tag, name, level, ifd }。
 * 保存字段条目位置，供选择性重建时取回原始值。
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
      tag, entry: p, known: !!info,
      ifd: label,
      name: info?.name ?? (label === "GPS" ? `GPS 0x${tag.toString(16)}` : `0x${tag.toString(16)}`),
      level: label === "GPS" ? "high" : info?.level ?? "mid",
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
        addExifItems(items, bytes, seg.start + 10, seg.end, { seg });
      } else if (isXmpSegment(bytes, seg)) {
        items.push({ kind: "xmp", seg, name: "JPEG XMP 元数据", level: "high", group: "其他" });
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

function addExifItems(items, bytes, start, end, container) {
  const entries = readIfdEntries(bytes, start, end);
  if (!entries.length) {
    items.push({ kind: "exif", ...container, name: "无法识别字段的 EXIF 段", level: "high", group: "其他" });
  }
  for (const e of entries) {
    items.push({
      kind: "exif", ...container, tag: e.tag, name: e.name, level: e.level,
      group: e.ifd === "GPS" ? "GPS 坐标" : "相机与拍摄",
    });
  }
}

function inspectPng(bytes) {
  const chunks = pngChunks(bytes);
  const items = [];
  for (const c of chunks) {
    if (c.type === "eXIf") {
      addExifItems(items, bytes, c.start + 8, c.end - 4, { chunk: c });
      continue;
    }
    const info = PNG_CHUNKS[c.type];
    if (!info) continue;
    let name = info.name;
    let level = info.level;
    // tEXt 系列：把关键词读出来，比「文本」有用得多
    if (c.type === "tEXt" || c.type === "iTXt" || c.type === "zTXt") {
      const kw = pngKeyword(bytes, c);
      if (kw) name = `文本：${kw}`;
      // 关键词里出现这些词，一律升级
      if (sensitiveKeyword(kw)) level = "high";
    }
    items.push({ kind: "chunk", chunk: c, name, level, group: level === "low" ? "保图" : "其他" });
  }
  return buildResult("png", items, chunks);
}

function sensitiveKeyword(keyword) {
  return /gps|location|author|creator|copyright|owner|serial|xmp|exif|latitude|longitude/i.test(keyword);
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
 * EXIF 只重建需要更改的目录，其他数据按原始区间复制，不重编码像素。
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

// 返回 undefined 表示原样保留，null 表示没有可保留字段，其他情况返回重建后的 TIFF。
function filterExif(bytes, start, end, o) {
  if (!o.removeMid && !o.removeHigh) return;
  const entries = readIfdEntries(bytes, start, end);
  if (!entries.length) return o.removeHigh ? null : undefined;
  if (!entries.some(e => shouldRemove(e.level, o))) return;
  // 未识别的字段可能含旧文件偏移或厂商私有数据，不能逐字复制到新目录。
  return rebuildTiff(bytes, start, end, entries.filter(e => e.known && !shouldRemove(e.level, o)));
}

function applyEdits(bytes, edits) {
  const kinds = [...new Set(edits.map(edit => edit.kind))];
  if (!edits.length) return { bytes, removed: 0, removedBytes: 0, kinds };
  const removedBytes = edits.reduce((sum, e) => sum + e.end - e.start - (e.replacement?.length ?? 0), 0);
  const out = new Uint8Array(bytes.length - removedBytes);
  let read = 0;
  let write = 0;
  for (const { start, end, replacement } of edits) {
    out.set(bytes.subarray(read, start), write);
    write += start - read;
    if (replacement) {
      out.set(replacement, write);
      write += replacement.length;
    }
    read = end;
  }
  out.set(bytes.subarray(read), write);
  return { bytes: out, removed: kinds.length, removedBytes, kinds };
}

function stripJpeg(bytes, o) {
  const edits = [];
  for (const seg of jpegSegments(bytes)) {
    if (seg.marker === MARK.APP1 && isExifSegment(bytes, seg)) {
      const tiff = filterExif(bytes, seg.start + 10, seg.end, o);
      if (tiff === undefined) continue;
      let replacement = null;
      if (tiff) {
        replacement = new Uint8Array(10 + tiff.length);
        replacement.set(bytes.subarray(seg.start, seg.start + 10));
        new DataView(replacement.buffer).setUint16(2, tiff.length + 8);
        replacement.set(tiff, 10);
      }
      edits.push({ ...seg, kind: "exif", replacement });
    } else if (seg.marker === MARK.APP1) {
      const xmp = isXmpSegment(bytes, seg);
      if (xmp ? o.removeXmp : o.removeMid) edits.push({ ...seg, kind: xmp ? "xmp" : "app1" });
    } else if (seg.marker === MARK.APP13 && o.removeApp13) edits.push({ ...seg, kind: "app13" });
    else if (seg.marker === MARK.COM && o.removeCom) edits.push({ ...seg, kind: "com" });
  }
  return applyEdits(bytes, edits);
}

function stripPng(bytes, o) {
  const edits = [];
  for (const c of pngChunks(bytes)) {
    if (c.type === "eXIf") {
      const tiff = filterExif(bytes, c.start + 8, c.end - 4, o);
      if (tiff === undefined) continue;
      let replacement = null;
      if (tiff) {
        replacement = new Uint8Array(12 + tiff.length);
        const view = new DataView(replacement.buffer);
        view.setUint32(0, tiff.length);
        replacement.set(bytes.subarray(c.start + 4, c.start + 8), 4);
        replacement.set(tiff, 8);
        view.setUint32(8 + tiff.length, crc32(replacement.subarray(4, -4)));
      }
      edits.push({ ...c, kind: c.type, replacement });
      continue;
    }
    const info = PNG_CHUNKS[c.type];
    if (!info) continue;
    const text = ["tEXt", "iTXt", "zTXt"].includes(c.type);
    const level = text && sensitiveKeyword(pngKeyword(bytes, c)) ? "high" : info.level;
    if (shouldRemove(level, o)) edits.push({ ...c, kind: c.type });
  }
  return applyEdits(bytes, edits);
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
  if (!result || result.format === "unknown") return "此格式未检查，仅支持 JPEG 和 PNG。";
  if (result.total === 0) return "未发现工具能识别的元数据。";
  const high = result.groups.find((g) => g.level === "high");
  const mid = result.groups.find((g) => g.level === "mid");
  const bits = [];
  if (high) {
    const gps = high.items.some((i) => /GPS|纬度|经度|高度/.test(i.name));
    bits.push(gps ? `${high.items.length} 项高危，含位置信息` : `${high.items.length} 项高危`);
  }
  if (mid) bits.push(`${mid.items.length} 项一般信息`);
  return bits.length ? `检测到 ${bits.join("、")}。` : "仅发现用于显示图片的字段。";
}

/** 人类可读的字节数差。 */
export function describeStrip(res) {
  if (!res || (!res.removedBytes && !res.removed)) return "没删东西";
  if (res.removedBytes <= 0) return "已重建 EXIF 字段";
  return `删掉 ${res.removedBytes} B（${res.kinds.join("、")}）`;
}

export { crc32 };
