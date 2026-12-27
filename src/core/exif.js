// EXIF 读取与剥离（仅 JPEG APP1）。零 DOM 依赖。
// 两个用途：一是让用户在导出前知道"这张图带不带 GPS / 相机信息"，
// 二是信息页可以原样删掉 APP1 段再存一份 —— 不动一个像素，比重新编码无损。

const TAG = {
  orientation: 0x0112,
  make: 0x010f,
  model: 0x0110,
  dateTime: 0x0132,
  software: 0x0131,
  gpsPointer: 0x8825,
  exifPointer: 0x8769,
};

// TIFF 字段类型 -> 每个值的字节数
const TYPE_SIZE = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 6: 1, 7: 1, 8: 2, 9: 4, 10: 8, 11: 4, 12: 8 };

// 常见标签的中文名。名字查不到就只显示十六进制 tag，不猜。
const TAG_NAMES = {
  0x0100: "图像宽度",
  0x0101: "图像高度",
  0x010e: "图像描述",
  0x010f: "制造商",
  0x0110: "型号",
  0x0112: "方向",
  0x011a: "水平分辨率",
  0x011b: "垂直分辨率",
  0x011c: "分辨率单位",
  0x0128: "分辨率单位",
  0x0131: "软件",
  0x0132: "修改时间",
  0x013b: "作者",
  0x8298: "版权",
  0x8769: "Exif 子目录",
  0x8825: "GPS 子目录",
  0x829a: "曝光时间(秒)",
  0x829d: "光圈",
  0x8822: "曝光程序",
  0x8827: "ISO",
  0x9000: "Exif 版本",
  0x9003: "拍摄时间",
  0x9004: "数字化时间",
  0x9010: "修改时区偏移",
  0x9011: "拍摄时区偏移",
  0x9012: "数字化时区偏移",
  0x9290: "修改时间小数秒",
  0x9291: "拍摄时间小数秒",
  0x9292: "数字化时间小数秒",
  0x9201: "快门速度",
  0x9202: "光圈值",
  0x9204: "曝光补偿",
  0x9207: "测光模式",
  0x9209: "闪光灯",
  0x920a: "焦距(mm)",
  0xa001: "色彩空间",
  0xa002: "像素宽",
  0xa003: "像素高",
  0xa402: "曝光模式",
  0xa403: "白平衡",
  0xa405: "等效焦距(mm)",
  0xa406: "场景类型",
  0xa432: "镜头规格",
  0xa434: "镜头型号",
  0x0000: "GPS 版本",
  0x0001: "纬度参考",
  0x0002: "纬度",
  0x0003: "经度参考",
  0x0004: "经度",
  0x0005: "高度参考",
  0x0006: "高度",
  0x0007: "时间戳",
  0x001d: "定位日期",
};

const ORIENTATION = {
  1: "正常",
  2: "水平镜像",
  3: "旋转 180°",
  4: "垂直镜像",
  5: "顺时针 90° + 镜像",
  6: "顺时针 90°",
  7: "逆时针 90° + 镜像",
  8: "逆时针 90°",
};

export { ORIENTATION };

/** 从 TIFF 结构里读一个值，返回可直接显示的字符串 */
function readValue(view, start, end, type, num, valOff, little) {
  const size = TYPE_SIZE[type] ?? 1;
  const total = size * num;
  if (total <= 0 || total > 1 << 20) return null;
  const at = total <= 4 ? valOff : start + view.getUint32(valOff, little);
  if (at + total > end) return null;

  if (type === 2) {
    // ASCII 段按 UTF-8 试解：我们自己写出去的描述/作者都是 UTF-8 字节，按 latin1 逐字节解
    // 中文必然乱码；老文件里的纯 ASCII 与 Latin-1 也不会因此变样（UTF-8 解码失败就退回逐字节）。
    let n = 0;
    while (n < num && view.getUint8(at + n) !== 0) n += 1;
    const raw = new Uint8Array(view.buffer, view.byteOffset + at, n);
    let s = "";
    try {
      s = new TextDecoder("utf-8", { fatal: true }).decode(raw);
    } catch {
      for (let k = 0; k < n; k += 1) s += String.fromCharCode(raw[k]);
    }
    return s.trim() || null;
  }

  const reads = Math.min(num, 8);
  const vals = [];
  for (let k = 0; k < reads; k++) {
    const o = at + k * size;
    switch (type) {
      case 1:
      case 7:
        vals.push(String(view.getUint8(o)));
        break;
      case 3:
        vals.push(String(view.getUint16(o, little)));
        break;
      case 4:
        vals.push(String(view.getUint32(o, little)));
        break;
      case 9:
        vals.push(String(view.getInt32(o, little)));
        break;
      case 5: {
        const n = view.getUint32(o, little);
        const d = view.getUint32(o + 4, little) || 1;
        vals.push(d === 1 ? String(n) : `${n}/${d}`);
        break;
      }
      case 10: {
        const n = view.getInt32(o, little);
        const d = view.getInt32(o + 4, little) || 1;
        vals.push(d === 1 ? String(n) : `${n}/${d}`);
        break;
      }
      default:
        vals.push(`${type}#${k}`);
    }
  }
  if (num > reads) vals.push(`…共 ${num} 项`);
  return vals.join(", ");
}

/** 读一个 IFD，把字段推进 out.fields，并顺着 Exif/GPS 指针往下走 */
/** 把「178/100」这类分数换成读得懂的形式；不认识的原样返回 */
const UNITS = { 0x0128: { 1: "无单位", 2: "英寸", 3: "厘米" } };
const RATIOS = {
  0x829d: (v) => `f/${v}`,     // 光圈
  0x920a: (v) => `${v} mm`,    // 焦距
};

function pretty(tag, value) {
  if (UNITS[tag]) return UNITS[tag][Number(value)] ?? value;
  const fmt = RATIOS[tag];
  if (fmt && /^\d+\/\d+$/.test(value)) {
    const [n, d] = value.split("/").map(Number);
    if (d) return fmt((n / d).toFixed(2).replace(/\.?0+$/, ""));
  }
  return value;
}

function readIfd(view, start, end, offset, little, name, out, depth) {
  if (depth > 2) return;
  const base = start + offset;
  if (base + 2 > end) return;

  const u16 = (o) => view.getUint16(o, little);
  const count = u16(base);
  if (count > 512) return;

  for (let i = 0; i < count; i++) {
    const entry = base + 2 + i * 12;
    if (entry + 12 > end) return;

    const tag = u16(entry);
    const type = u16(entry + 2);
    const num = view.getUint32(entry + 4, little);
    const valOff = entry + 8;

    if (tag === TAG.exifPointer || tag === TAG.gpsPointer) {
      const next = view.getUint32(valOff, little);
      if (tag === TAG.exifPointer) {
        out.hasExifSub = true;
        if (name === "") readIfd(view, start, end, next, little, "Exif", out, depth + 1);
      } else {
        out.hasGps = true;
        if (name === "") readIfd(view, start, end, next, little, "GPS", out, depth + 1);
      }
      continue;
    }

    const value = readValue(view, start, end, type, num, valOff, little);
    if (value == null) continue;

    if (name === "") {
      if (tag === TAG.orientation) out.orientation = Number(value) || 1;
      else if (tag === TAG.make) out.tags.make = value;
      else if (tag === TAG.model) out.tags.model = value;
      else if (tag === TAG.dateTime) out.tags.dateTime = value;
      else if (tag === TAG.software) out.tags.software = value;
    }

    out.fields.push({
      ifd: name || "IFD0",
      tag,
      name: TAG_NAMES[tag] ?? null,
      value:
        tag === TAG.orientation
          ? `${value}（${ORIENTATION[Number(value)] ?? "未知"}）`
          : pretty(tag, value),
    });
  }
}

function readTiff(view, start, end) {
  const little = view.getUint16(start) === 0x4949;
  const out = { orientation: 1, tags: {}, fields: [], hasGps: false, hasExifSub: false };
  const ifd0 = start + view.getUint32(start + 4, little);
  if (ifd0 + 2 > end) return out;
  readIfd(view, start, end, view.getUint32(start + 4, little), little, "", out, 0);
  return out;
}

/** 遍历 JPEG 段，找 APP1/Exif，返回 {app1, info, isJpeg} */
export function scanJpeg(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const app1 = [];
  let exifStart = -1;
  let exifEnd = -1;

  let p = 2;
  while (p + 4 <= bytes.length) {
    if (bytes[p] !== 0xff) break;
    const marker = bytes[p + 1];
    if (marker === 0xd8 || marker === 0xd9 || (marker >= 0xd0 && marker <= 0xd7)) {
      p += 2;
      continue;
    }
    if (marker === 0xda) break; // SOS，后面是图像数据
    const len = view.getUint16(p + 2);
    if (len < 2) break;
    const segStart = p;
    const segEnd = p + 2 + len;

    if (marker === 0xe1) {
      const isExif =
        bytes[segStart + 4] === 0x45 && // E
        bytes[segStart + 5] === 0x78 && // x
        bytes[segStart + 6] === 0x69 && // i
        bytes[segStart + 7] === 0x66; //  f
      app1.push({ start: segStart, end: segEnd, isExif });
      if (isExif) {
        exifStart = segStart + 10;
        exifEnd = segEnd;
      }
    }
    p = segEnd;
  }

  let info = null;
  if (exifStart > 0 && exifEnd > exifStart) {
    try {
      info = readTiff(view, exifStart, exifEnd);
    } catch {
      info = null;
    }
  }
  return { app1, info, isJpeg: bytes[0] === 0xff && bytes[1] === 0xd8 };
}

/**
 * 读取 EXIF 概览。非 JPEG 返回 null。
 * @param {ArrayBuffer} buffer
 */
export function readExif(buffer) {
  const bytes = new Uint8Array(buffer);
  const { info, isJpeg } = scanJpeg(bytes);
  if (!isJpeg) return null;
  if (!info) return null;
  return {
    orientation: info.orientation ?? 1,
    hasGps: !!info.hasGps,
    make: info.tags?.make ?? null,
    model: info.tags?.model ?? null,
    dateTime: info.tags?.dateTime ?? null,
    software: info.tags?.software ?? null,
  };
}

/**
 * 信息页用：完整字段表 + APP1 段字节数。
 * 非 JPEG 也返回对象（isJpeg=false），便于页面统一处理。
 * @param {ArrayBuffer} buffer
 */
export function inspectImage(buffer) {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  const { app1, info, isJpeg } = scanJpeg(bytes);
  const exifSeg = app1.filter((s) => s.isExif);
  return {
    isJpeg,
    hasExif: exifSeg.length > 0 && !!info,
    hasGps: !!info?.hasGps,
    hasExifSub: !!info?.hasExifSub,
    orientation: info?.orientation ?? 1,
    app1Bytes: exifSeg.reduce((n, s) => n + (s.end - s.start), 0),
    app1Count: exifSeg.length,
    fields: info?.fields ?? [],
  };
}

/**
 * 剥离所有 APP1/Exif 段，返回新的 JPEG bytes（不是 JPEG 则原样返回）。
 * 注意：只处理元数据，不动像素。
 * @param {ArrayBuffer} buffer
 * @returns {{bytes: Uint8Array, removed: number}}
 */
export function stripExif(buffer) {
  const bytes = new Uint8Array(buffer);
  const { app1, isJpeg } = scanJpeg(bytes);
  if (!isJpeg) return { bytes, removed: 0 };

  const targets = app1.filter((s) => s.isExif);
  if (!targets.length) return { bytes, removed: 0 };

  const skip = new Set();
  for (const t of targets) {
    for (let i = t.start; i < t.end; i++) skip.add(i);
  }
  const out = new Uint8Array(bytes.length - skip.size);
  let w = 0;
  for (let i = 0; i < bytes.length; i++) if (!skip.has(i)) out[w++] = bytes[i];
  return { bytes: out.subarray(0, w), removed: targets.reduce((n, t) => n + (t.end - t.start), 0) };
}
