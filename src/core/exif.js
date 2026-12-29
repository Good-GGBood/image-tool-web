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
  0x011c: "像素分量排列",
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

/**
 * 内存字节和本地 File 共用同一个 JPEG 段遍历器。
 * 每次只请求 [start, end) 片段，跳过其他段的载荷，遇到图像数据 SOS 即停止。
 */
function* jpegHeader(size) {
  const scan = { app1: [], info: null, isJpeg: false };
  if (size < 2) return scan;
  const magic = yield [0, 2];
  if (magic[0] !== 0xff || magic[1] !== 0xd8) return scan;
  scan.isJpeg = true;
  let p = 2;
  while (p + 2 <= size) {
    const header = yield [p, Math.min(p + 4, size)];
    if (header[0] !== 0xff) break;
    const marker = header[1];
    if (marker === 0xff) { p++; continue; } // 标记间可以有填充字节
    if (marker === 0xda || marker === 0xd9 || marker === 0) break;
    if (marker === 1 || (marker >= 0xd0 && marker <= 0xd8)) { p += 2; continue; }
    if (header.length < 4) break;
    const length = header[2] * 256 + header[3];
    const end = p + 2 + length;
    if (length < 2 || end > size) break;

    if (marker === 0xe0 && length >= 16 && !scan.jfif) {
      const body = yield [p + 4, p + 18];
      if (String.fromCharCode(...body.subarray(0, 5)) === "JFIF\0") {
        scan.jfif = { unit: body[7], x: body[8] * 256 + body[9], y: body[10] * 256 + body[11] };
      }
    }
    if (marker === 0xe1) {
      const signature = length >= 8 ? yield [p + 4, p + 10] : [];
      const isExif = signature[0] === 0x45 && signature[1] === 0x78 &&
        signature[2] === 0x69 && signature[3] === 0x66 && !signature[4] && !signature[5];
      scan.app1.push({ start: p, end, isExif });
      if (isExif && length >= 16) {
        const bytes = yield [p + 10, end];
        const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
        const marker = view.getUint16(0);
        if ((marker === 0x4949 || marker === 0x4d4d) && view.getUint16(2, marker === 0x4949) === 42) {
          const info = readTiff(view, 0, bytes.byteLength);
          // 某些编辑器会留下多段 EXIF。保留第一份字段，定位提示覆盖所有段。
          if (!scan.info) scan.info = info;
          else scan.info.hasGps ||= info.hasGps;
        }
      }
    }
    p = end;
  }
  return scan;
}

export function scanJpeg(bytes) {
  const scanner = jpegHeader(bytes.byteLength);
  let step = scanner.next();
  while (!step.done) step = scanner.next(bytes.subarray(...step.value));
  return step.value;
}

/** 以 8 KiB 窗口向前读取，单段 EXIF 最多约 64 KiB。切图后不再发起新的读取。 */
export async function inspectFile(file, signal) {
  const scanner = jpegHeader(file.size);
  let step = scanner.next();
  let base = 0;
  let window = new Uint8Array();
  signal?.throwIfAborted();
  while (!step.done) {
    const [start, end] = step.value;
    if (end > base + window.byteLength) {
      base = start;
      const limit = Math.min(file.size, Math.max(end, base + 8192));
      window = new Uint8Array(await file.slice(base, limit).arrayBuffer());
      signal?.throwIfAborted();
      if (window.byteLength < end - base) throw new Error("未能读完 JPEG 文件头");
    }
    step = scanner.next(window.subarray(start - base, end - base));
  }
  const scan = step.value;
  return {
    ...describe(scan),
    jfif: scan.jfif,
    summary: summary(scan.info),
    // 按原文件区间拼接，保留其他 APP1 段（如 XMP）和图像数据。
    withoutExif() {
      const { parts } = keepRanges(file.size, scan.app1, (a, b) => file.slice(a, b));
      return new Blob(parts, { type: file.type || "image/jpeg" });
    },
  };
}

function summary(info) {
  if (!info) return null;
  return {
    orientation: info.orientation ?? 1,
    hasGps: !!info.hasGps,
    make: info.tags?.make ?? null,
    model: info.tags?.model ?? null,
    dateTime: info.tags?.dateTime ?? null,
    original: info.fields.find(field => field.tag === 0x9003)?.value ?? null,
    software: info.tags?.software ?? null,
  };
}

export function readExif(buffer) {
  return summary(scanJpeg(asBytes(buffer)).info);
}

function asBytes(buffer) {
  return buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
}

function describe({ app1, info, isJpeg }) {
  const exifSeg = app1.filter(s => s.isExif);
  return {
    isJpeg,
    hasExif: !!info,
    hasGps: !!info?.hasGps,
    hasExifSub: !!info?.hasExifSub,
    orientation: info?.orientation ?? 1,
    app1Bytes: exifSeg.reduce((n, s) => n + (s.end - s.start), 0),
    app1Count: exifSeg.length,
    fields: info?.fields ?? [],
  };
}

export function inspectImage(buffer) {
  return describe(scanJpeg(asBytes(buffer)));
}

function keepRanges(size, segments, slice) {
  let cursor = 0;
  let removed = 0;
  const parts = [];
  for (const { start, end, isExif } of segments) {
    if (!isExif) continue;
    if (start > cursor) parts.push(slice(cursor, start));
    removed += end - start;
    cursor = end;
  }
  if (cursor < size) parts.push(slice(cursor, size));
  return { parts, removed };
}

/** 只移除 JPEG 头中完整的 APP1/Exif 段。其他数据按原顺序复制。 */
export function stripExif(buffer) {
  const bytes = asBytes(buffer);
  const { app1 } = scanJpeg(bytes);
  const { parts, removed } = keepRanges(bytes.length, app1, (a, b) => bytes.subarray(a, b));
  if (!removed) return { bytes, removed };
  const out = new Uint8Array(bytes.length - removed);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return { bytes: out, removed };
}
