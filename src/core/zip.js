// 打包 ZIP。只做 store（不压缩）：图片本身已经是压缩格式，
// 二次 deflate 收益接近 0 却要多烧几十秒 CPU，所以直接原样塞进去。
// 零 DOM 依赖。

import { baseName, stripExt } from "./format.js";

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

// 每次只把一小块读进 JS 堆。打包时直接引用原始 Blob，不再积累整批数组。
async function crc32(blob, signal) {
  let c = 0xffffffff;
  const step = 1024 * 1024;
  for (let offset = 0; offset < blob.size; offset += step) {
    const bytes = new Uint8Array(await blob.slice(offset, offset + step).arrayBuffer());
    signal?.throwIfAborted();
    for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

const encoder = new TextEncoder();

// TextEncoder 会把孤立的代理项写成 U+FFFD。判重前做同样的转换，避免落盘时重名。
function safeName(raw) {
  const name = baseName(raw).normalize("NFC").replace(/[\ud800-\udfff]/gu, "\ufffd")
    .replace(/[\x00-\x1f<>:"|?*]/g, "_").trim().replace(/[. ]+$/, "") || "image";
  return /^(con|prn|aux|nul|com[1-9]|lpt[1-9]) *(?:\.|$)/i.test(name) ? "_" + name : name;
}

// encodeInto 不会把中文或 emoji 截断在一个码点中间。缓冲区只用于计算可保留的长度。
const budget = new Uint8Array(255);
function fitName(stem, ending) {
  const limit = budget.length - encoder.encode(ending).length;
  const { read } = encoder.encodeInto(stem, budget.subarray(0, limit));
  const prefix = stem.slice(0, read);
  return ending ? prefix + ending : prefix.replace(/[. ]+$/, "") || "image";
}

/** 为调用方固定的压缩包后缀预留空间，源文件名再长也不丢失用途标记。 */
export function zipArchiveName(base, suffix) {
  return fitName(safeName(base), suffix);
}

/** 文件都放在同一层。兼顾 Windows 保留名与按 UTF-8 字节计长的文件系统。 */
export function zipNames(names) {
  const used = new Set();
  const counters = new Map();
  return names.map(raw => {
    const name = safeName(raw);
    const tail = name.slice(stripExt(name).length);
    const ext = encoder.encode(tail).length <= 40 ? tail : "";
    const stem = name.slice(0, name.length - ext.length);
    let candidate = fitName(stem, ext);
    // 不同原名可能截成同一个文件名。共享下一个可用序号，避免每次从 2 开始重试。
    const key = candidate.toUpperCase();
    if (used.has(key)) {
      let n = counters.get(key) ?? 2;
      do {
        candidate = fitName(stem, "-" + n++ + ext);
      } while (used.has(candidate.toUpperCase()));
      counters.set(key, n);
    }
    used.add(candidate.toUpperCase());
    return candidate;
  });
}

function dosTime(d) {
  return (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1);
}

function dosDate(d) {
  return ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
}

/**
 * @param {{name:string, blob:Blob}[]} entries
 * @param {{signal?: AbortSignal}} options
 * @returns {Promise<Blob>}
 */
export async function createZip(entries, { signal } = {}) {
  signal?.throwIfAborted();
  if (entries.length >= 0xffff) throw new Error("ZIP 文件数过多，请分批导出");
  const names = zipNames(entries.map(entry => entry.name)).map(name => encoder.encode(name));
  // 仅支持常规 ZIP。写入 32 位字段前检查整个包，避免溢出后生成损坏的文件。
  let total = 22;
  for (const [i, entry] of entries.entries()) {
    total += 76 + 2 * names[i].length + entry.blob.size;
    if (total >= 0xffffffff) throw new Error("ZIP 达到 4 GiB 上限，请分批导出");
  }
  const parts = [];
  const central = [];
  const now = new Date();
  const time = dosTime(now);
  const date = dosDate(now);
  let offset = 0;

  for (const [i, { blob }] of entries.entries()) {
    signal?.throwIfAborted();
    const nameBytes = names[i];
    const crc = await crc32(blob, signal);

    const local = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true); // local file header
    lv.setUint16(4, 20, true); // version needed
    lv.setUint16(6, 0x0800, true); // flag: 文件名为 UTF-8
    lv.setUint16(8, 0, true); // method: store
    lv.setUint16(10, time, true);
    lv.setUint16(12, date, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, blob.size, true); // compressed size
    lv.setUint32(22, blob.size, true); // uncompressed size
    lv.setUint16(26, nameBytes.length, true);
    local.set(nameBytes, 30);
    parts.push(local, blob);

    const cd = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(cd.buffer);
    cv.setUint32(0, 0x02014b50, true); // central directory header
    cv.setUint16(4, 20, true); // version made by
    cv.setUint16(6, 20, true); // version needed
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 0, true); // store
    cv.setUint16(12, time, true);
    cv.setUint16(14, date, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, blob.size, true);
    cv.setUint32(24, blob.size, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint32(42, offset, true); // 本条目 local header 的偏移
    cd.set(nameBytes, 46);
    central.push(cd);

    offset += local.length + blob.size;
  }

  const cdSize = central.reduce((n, c) => n + c.length, 0);

  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true); // end of central directory
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, cdSize, true);
  ev.setUint32(16, offset, true);

  return new Blob([...parts, ...central, eocd], { type: "application/zip" });
}
