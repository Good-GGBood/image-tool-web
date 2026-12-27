// 时间线：把左边那批图的拍摄时间读出来，排成一条时间线，再按它重排列表。
//
// 为什么要有它：列表顺序是所有多图工具的输入 —— 联系表按顺序编号、动图按顺序当帧、
// 拼接按顺序摆、装订按顺序切页。拍完一批图进来，顺序常常是文件名顺序或拖进来的顺序，
// 而用户脑子里的顺序是**拍摄顺序**。这个面板就干这一件事。
//
// 时间从哪来，按可信度分四级：
//   1. EXIF `DateTimeOriginal`（0x9003）—— 快门那一刻，最可信
//   2. EXIF `DateTimeDigitized`（0x9004）—— 数字化/扫描时刻
//   3. EXIF `DateTime`（0x0132）—— 文件最后修改时刻（很多相机写的是同一刻，但不是快门）
//   4. 文件自身的 lastModified —— 只能算"大概"
//
// 时区：EXIF 的 OffsetTimeOriginal（0x9011）记录形如 "+08:00" 的偏移。
// 有偏移就能换算成绝对时刻（exact = true）；没有就只能按**本机时区**理解墙钟时间
// （exact = false）—— 这一点必须如实标出来，跨时区拍的一批图否则会排错。

import { inspectImage } from "./exif.js";

const TAG = {
  original: 0x9003,
  digitized: 0x9004,
  modified: 0x0132,
  offset: 0x9010,
  offsetOriginal: 0x9011,
  offsetDigitized: 0x9012,
  subsec: 0x9290,
  subsecOriginal: 0x9291,
  subsecDigitized: 0x9292,
};

export const SOURCE_LABEL = {
  original: "拍摄",
  digitized: "数字化",
  modified: "修改",
  file: "文件",
};

/** 显示顺序：越可信越前 */
export const SOURCE_ORDER = ["original", "digitized", "modified", "file"];

const pad2 = (n) => String(n).padStart(2, "0");

/** "2024:05:06 07:08:09" → { y, mo, d, h, mi, s }；不合法返回 null */
export function parseExifTime(text) {
  if (typeof text !== "string") return null;
  const m = /^\s*(\d{4})[:\-/](\d{1,2})[:\-/](\d{1,2})[ T](\d{1,2}):(\d{2}):(\d{2})\s*$/.exec(text);
  if (!m) return null;
  const [y, mo, d, h, mi, s] = m.slice(1).map(Number);
  if (y < 1900 || y > 2200) return null;
  if (mo < 1 || mo > 12) return null;
  if (d < 1 || d > daysInMonth(y, mo)) return null;
  if (h > 23 || mi > 59 || s > 60) return null;
  return { y, mo, d, h, mi, s };
}

function daysInMonth(y, mo) {
  if (mo === 2) return (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0 ? 29 : 28;
  return [4, 6, 9, 11].includes(mo) ? 30 : 31;
}

/** "+08:00" → 480 分钟；"-05:30" → −330；认不出返回 null */
export function parseOffset(text) {
  if (typeof text !== "string") return null;
  const m = /^\s*([+-])(\d{2}):?(\d{2})\s*$/.exec(text);
  if (!m) return null;
  const h = Number(m[2]);
  const mi = Number(m[3]);
  if (h > 14 || mi > 59 || (h === 14 && mi !== 0)) return null;
  return (m[1] === "-" ? -1 : 1) * (h * 60 + mi);
}

/** 从字段表里按 tag 取原始值（inspectImage 的 fields 里有所有 tag） */
function fieldOf(fields, tag) {
  for (const f of fields) if (f.tag === tag && typeof f.value === "string") return f.value;
  return null;
}

function msFromParts(p, offsetMin, subsec) {
  const frac = subsec && /^\d+$/.test(subsec) ? Number(subsec.slice(0, 3).padEnd(3, "0")) : 0;
  if (offsetMin == null) {
    // 没有时区：按本机墙钟理解
    return new Date(p.y, p.mo - 1, p.d, p.h, p.mi, p.s, frac).getTime();
  }
  return Date.UTC(p.y, p.mo - 1, p.d, p.h, p.mi, p.s, frac) - offsetMin * 60000;
}

export function formatTime(ms) {
  if (!Number.isFinite(ms)) return "—";
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
}

/**
 * 从一份文件字节里读拍摄时间。
 * @param {ArrayBuffer|Uint8Array} buffer
 * @returns {{ ms:number, source:string, exact:boolean, offset:number|null, text:string }|null}
 */
export function captureFromBytes(buffer) {
  try {
    return captureFromFields(inspectImage(buffer).fields);
  } catch {
    return null;
  }
}

export function captureFromFields(fields) {
  if (!fields || !fields.length) return null;

  const tries = [
    ["original", TAG.original, TAG.offsetOriginal, TAG.subsecOriginal],
    ["digitized", TAG.digitized, TAG.offsetDigitized, TAG.subsecDigitized],
    ["modified", TAG.modified, TAG.offset, TAG.subsec],
  ];
  for (const [source, tag, offTag, fractionTag] of tries) {
    const text = fieldOf(fields, tag);
    const parts = parseExifTime(text);
    if (!parts) continue;
    const offset = parseOffset(fieldOf(fields, offTag));
    const subsec = fieldOf(fields, fractionTag);
    const ms = msFromParts(parts, offset, subsec);
    if (!Number.isFinite(ms)) continue;
    return { ms, source, exact: offset != null, offset, text: formatTime(ms) };
  }
  return null;
}

/**
 * 一条记录：优先 EXIF，退回文件时间。
 * @param {{ name:string, capture?:ReturnType<typeof captureFromFields>, buffer?:ArrayBuffer|Uint8Array, lastModified?:number, size?:number }} item
 */
export function rowOf(item) {
  const fromExif = item.capture ?? (item.buffer ? captureFromBytes(item.buffer) : null);
  if (fromExif) {
    return { name: item.name, size: item.size ?? 0, ...fromExif };
  }
  const ms = Number.isFinite(item.lastModified) ? item.lastModified : null;
  return {
    name: item.name,
    size: item.size ?? 0,
    ms,
    source: "file",
    exact: false,
    offset: null,
    text: ms == null ? "—" : formatTime(ms),
  };
}

/** 相邻两张的间隔（任一张没时间就跳过） */
export function gapsOf(rows) {
  const out = [];
  for (let i = 1; i < rows.length; i += 1) {
    const a = rows[i - 1].ms;
    const b = rows[i].ms;
    if (a == null || b == null) continue;
    out.push({ at: i, ms: b - a });
  }
  return out;
}

export function formatGap(ms) {
  const abs = Math.abs(ms);
  if (abs < 1000) return `${ms} 毫秒`;
  const s = Math.round(abs / 1000);
  const sign = ms < 0 ? "-" : "";
  if (s < 60) return `${sign}${s} 秒`;
  const mi = Math.floor(s / 60);
  if (mi < 60) return `${sign}${mi} 分 ${s % 60} 秒`;
  const h = Math.floor(mi / 60);
  if (h < 24) return `${sign}${h} 小时 ${mi % 60} 分`;
  const d = Math.floor(h / 24);
  return `${sign}${d} 天 ${h % 24} 小时`;
}

/**
 * 建时间线：按时间升序排（没有时间的留在最后、保持原序），并算出跨度、最大间隔、同秒重复。
 * @param {Array<{name:string, buffer?:any, lastModified?:number, size?:number}>} items
 */
export function buildTimeline(items) {
  const rows = items.map((it) => rowOf(it));
  const order = orderFor(rows, { desc: false });
  const sorted = order.map((i) => rows[i]);
  const times = sorted.filter((r) => r.ms != null);
  const gaps = gapsOf(sorted);
  let biggest = null;
  for (const g of gaps) if (!biggest || g.ms > biggest.ms) biggest = g;
  const seen = new Map();
  let sameSecond = 0;
  for (const r of times) {
    if (r.ms == null) continue;
    const key = Math.floor(r.ms / 1000);
    if (seen.has(key)) sameSecond += 1;
    else seen.set(key, true);
  }
  const stats = {
    count: rows.length,
    timed: times.length,
    exact: times.filter((r) => r.exact).length,
    fromExif: times.filter((r) => r.source !== "file").length,
    spanMs: times.length > 1 ? times[times.length - 1].ms - times[0].ms : 0,
    biggest,
    sameSecond,
  };
  return { rows, sorted, order, stats };
}

/**
 * 重排用的下标表：有时间按时间排，没时间的一律留在末尾（保持原有相对顺序）。
 * @param {Array<{ms:number|null}>} rows
 * @param {{ desc?: boolean }} opts
 */
export function orderFor(rows, opts = {}) {
  const desc = !!opts.desc;
  const timed = [];
  const missing = [];
  rows.forEach((r, i) => {
    if (r.ms == null) missing.push(i);
    else timed.push(i);
  });
  timed.sort((a, b) => (rows[a].ms - rows[b].ms) * (desc ? -1 : 1) || a - b);
  return [...timed, ...missing];
}
