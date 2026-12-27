// 时间线：EXIF 时间解析、四级来源回退、排序与间隔。
//
// 判据分四层：
//   1. 解析 —— 合法日期认得出，非法日期（2 月 30 日、25 点）必须拒
//   2. 时区 —— 有 +08:00 就换算成绝对时刻，没有就按本机墙钟并标 exact = false
//   3. 回退 —— 拍摄 → 数字化 → 修改 → 文件时间，逐级退，退到哪级要说得出来
//   4. 排序 —— 稳定的时间序；没时间的留在末尾且保持原序

import test from "node:test";
import assert from "node:assert/strict";

import {
  SOURCE_LABEL,
  SOURCE_ORDER,
  buildTimeline,
  captureFromBytes,
  formatGap,
  formatTime,
  gapsOf,
  orderFor,
  parseExifTime,
  parseOffset,
  rowOf,
} from "../src/core/timeline.js";

/* ---------------- 造一份带 EXIF 的 JPEG ---------------- */

const ENC = new TextEncoder();

function concat(...parts) {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

/**
 * 造 APP1/Exif 段：IFD0 里放 0x0132（可选）+ Exif 子目录指针，子目录里放
 * 每种时间使用各自的时区偏移和小数秒。
 * 全部按小端、ASCII 类型写 —— 跟真相机一致。
 */
function buildExifApp1({ modified, original, digitized, offset, offsetOriginal, offsetDigitized,
  subsec, subsecOriginal, subsecDigitized } = {}) {
  const items = [];
  const push = (tag, text) => {
    if (!text) return;
    const body = ENC.encode(text);
    const bytes = new Uint8Array(body.length + 1);
    bytes.set(body, 0);
    items.push({ tag, bytes });
  };
  push(0x0132, modified);
  push(0x9003, original);
  push(0x9004, digitized);
  push(0x9010, offset);
  push(0x9011, offsetOriginal);
  push(0x9012, offsetDigitized);
  push(0x9290, subsec);
  push(0x9291, subsecOriginal);
  push(0x9292, subsecDigitized);

  const ifd0Items = items.filter((it) => it.tag < 0x8000);
  const subItems = items.filter((it) => it.tag >= 0x8000);
  // IFD0：ifd0Items + 1 个 Exif 指针
  const ifd0Count = ifd0Items.length + (subItems.length ? 1 : 0);
  const ifd0Start = 8;
  const ifd0Len = 2 + ifd0Count * 12 + 4;
  const subStart = ifd0Start + ifd0Len;
  const subLen = subItems.length ? 2 + subItems.length * 12 + 4 : 0;
  const dataStart = subStart + subLen;

  let dataLen = 0;
  for (const it of items) if (it.bytes.length > 4) dataLen += it.bytes.length;

  const tiff = new Uint8Array(dataStart + dataLen);
  const view = new DataView(tiff.buffer);
  tiff[0] = 0x49;
  tiff[1] = 0x49;
  view.setUint16(2, 42, true);
  view.setUint32(4, ifd0Start, true);

  let cursor = dataStart;
  const writeIfd = (start, list) => {
    view.setUint16(start, list.length, true);
    list.forEach((it, i) => {
      const e = start + 2 + i * 12;
      view.setUint16(e, it.tag, true);
      view.setUint16(e + 2, 2, true); // ASCII
      view.setUint32(e + 4, it.bytes.length, true);
      if (it.bytes.length <= 4) tiff.set(it.bytes, e + 8);
      else {
        view.setUint32(e + 8, cursor, true);
        tiff.set(it.bytes, cursor);
        cursor += it.bytes.length;
      }
    });
    view.setUint32(start + 2 + list.length * 12, 0, true);
  };

  const ifd0List = [...ifd0Items];
  if (subItems.length) ifd0List.push({ tag: 0x8769, bytes: Uint8Array.of(0, 0, 0, 0) });
  writeIfd(ifd0Start, ifd0List);
  if (subItems.length) {
    // Exif 指针的值是"相对 TIFF 头"的偏移，要写进它的 4 字节值槽
    const ptr = ifd0Start + 2 + ifd0Items.length * 12;
    view.setUint32(ptr + 8, subStart, true);
    writeIfd(subStart, subItems);
  }

  const seg = new Uint8Array(2 + 2 + 6 + tiff.length);
  seg[0] = 0xff;
  seg[1] = 0xe1;
  new DataView(seg.buffer).setUint16(2, 2 + 6 + tiff.length);
  seg.set(Uint8Array.from([0x45, 0x78, 0x69, 0x66, 0, 0]), 4);
  seg.set(tiff, 10);
  return seg;
}

function makeJpeg(app1) {
  const soi = Uint8Array.from([0xff, 0xd8]);
  const sos = Uint8Array.from([0xff, 0xda, 0x00, 0x08, 1, 1, 0, 0, 0x3f, 0]);
  const scan = Uint8Array.from([0x11, 0x22, 0x33, 0xff, 0xd9]);
  return app1 ? concat(soi, app1, sos, scan) : concat(soi, sos, scan);
}

const jpegWith = (opts) => makeJpeg(buildExifApp1(opts));

/* ---------------- 解析 ---------------- */

test("parseExifTime 认标准写法，也认 1 位月日", () => {
  assert.deepEqual(parseExifTime("2024:05:06 07:08:09"), { y: 2024, mo: 5, d: 6, h: 7, mi: 8, s: 9 });
  assert.deepEqual(parseExifTime("2024:5:6 7:08:09"), { y: 2024, mo: 5, d: 6, h: 7, mi: 8, s: 9 });
  assert.deepEqual(parseExifTime("  2024-05-06T07:08:09  "), { y: 2024, mo: 5, d: 6, h: 7, mi: 8, s: 9 });
});

test("parseExifTime 拒掉不存在的日期与越界的钟点", () => {
  assert.equal(parseExifTime("2024:02:30 00:00:00"), null, "2 月没有 30 日");
  assert.equal(parseExifTime("2023:02:29 00:00:00"), null, "2023 不是闰年");
  assert.equal(parseExifTime("2024:02:29 00:00:00").d, 29, "2024 是闰年");
  assert.equal(parseExifTime("2024:13:01 00:00:00"), null);
  assert.equal(parseExifTime("2024:05:06 24:00:00"), null);
  assert.equal(parseExifTime("2024:05:06 07:60:00"), null);
  assert.equal(parseExifTime("2024:05:06"), null);
  assert.equal(parseExifTime(""), null);
  assert.equal(parseExifTime(null), null);
  assert.equal(parseExifTime("0000:00:00 00:00:00"), null, "相机没设时间时常写 0000");
});

test("parseOffset 识别带或不带冒号的时区偏移并拒绝越界值", () => {
  assert.equal(parseOffset("+08:00"), 480);
  assert.equal(parseOffset("-05:30"), -330);
  assert.equal(parseOffset("+0800"), 480);
  assert.equal(parseOffset("+00:00"), 0);
  assert.equal(parseOffset("Z"), null, "EXIF 不用 Z，别乱猜");
  assert.equal(parseOffset("+15:00"), null, "超过 ±14 小时不算");
  assert.equal(parseOffset("-14:01"), null);
  assert.equal(parseOffset("+14:00"), 840);
  assert.equal(parseOffset(""), null);
});

/* ---------------- 从字节读 ---------------- */

test("EXIF 的拍摄、数字化和修改时间必须分别匹配自己的时区和小数秒", () => {
  const stamp = "2025:01:01 01:02:03";
  const options = {
    original: stamp, digitized: stamp, modified: stamp,
    offsetOriginal: "+08:00", offsetDigitized: "-04:00", offset: "+00:00",
    subsecOriginal: "456789", subsecDigitized: "2", subsec: "01",
  };
  for (const [key, ms] of [
    ["original", "2024-12-31T17:02:03.456Z"],
    ["digitized", "2025-01-01T05:02:03.200Z"],
    ["modified", "2025-01-01T01:02:03.010Z"],
  ]) {
    const got = captureFromBytes(jpegWith(options));
    assert.equal(got.source, key);
    assert.equal(got.ms, Date.parse(ms));
    delete options[key];
  }
  assert.equal(captureFromBytes(jpegWith({ original: stamp, offset: "+08:00" })).exact, false);
});

test("跨时区排序以绝对时间为准，原始字节视图前后的无关数据不干扰解析", () => {
  const a = jpegWith({ original: "2025:05:01 10:00:00", offsetOriginal: "+08:00" });
  const b = jpegWith({ original: "2025:05:01 09:00:00", offsetOriginal: "-05:00" });
  const combined = concat(a, b, a);
  const { order, stats } = buildTimeline([
    { name: "b", buffer: combined.subarray(a.length, a.length + b.length) }, { name: "a", buffer: a },
  ]);
  assert.deepEqual(order, [1, 0]);
  assert.equal(stats.spanMs, 12 * 3600 * 1000);
});

test("captureFromBytes：有 0x9003 就优先用拍摄时间", () => {
  const bytes = jpegWith({ original: "2024:05:06 07:08:09", modified: "2024:06:01 00:00:00" });
  const got = captureFromBytes(bytes);
  assert.equal(got.source, "original");
  assert.equal(got.text, "2024-05-06 07:08:09");
  assert.equal(got.exact, false, "没有时区就是墙钟时间");
});

test("captureFromBytes：有 +08:00 时换算成绝对时刻", () => {
  const bytes = jpegWith({ original: "2024:05:06 07:08:09", offsetOriginal: "+08:00" });
  const got = captureFromBytes(bytes);
  assert.equal(got.exact, true);
  assert.equal(got.offset, 480);
  // 07:08:09+08:00 = 前一天 23:08:09 UTC
  assert.equal(got.ms, Date.UTC(2024, 4, 5, 23, 8, 9));
});

test("captureFromBytes：没有拍摄时间就退到数字化，再退到修改时间", () => {
  const a = captureFromBytes(jpegWith({ digitized: "2023:01:02 03:04:05" }));
  assert.equal(a.source, "digitized");
  const b = captureFromBytes(jpegWith({ modified: "2022:01:02 03:04:05" }));
  assert.equal(b.source, "modified");
});

test("captureFromBytes：时间字段是垃圾就继续往下退", () => {
  const got = captureFromBytes(jpegWith({ original: "0000:00:00 00:00:00", modified: "2022:01:02 03:04:05" }));
  assert.equal(got.source, "modified");
});

test("captureFromBytes：SubSecTimeOriginal 进毫秒", () => {
  const a = captureFromBytes(jpegWith({ original: "2024:05:06 07:08:09", subsecOriginal: "250" }));
  const b = captureFromBytes(jpegWith({ original: "2024:05:06 07:08:09" }));
  assert.equal(a.ms - b.ms, 250);
});

test("captureFromBytes：没有 EXIF、不是 JPEG、空字节都返回 null", () => {
  assert.equal(captureFromBytes(makeJpeg(null)), null);
  assert.equal(captureFromBytes(new Uint8Array([1, 2, 3, 4])), null);
  assert.equal(captureFromBytes(new Uint8Array(0)), null);
});

/* ---------------- 回退到文件时间 ---------------- */

test("rowOf：没有 EXIF 就用文件时间，并标明来源是文件", () => {
  const t = Date.UTC(2020, 0, 1, 12, 0, 0);
  const row = rowOf({ name: "a.png", buffer: new Uint8Array([1, 2, 3]), lastModified: t });
  assert.equal(row.source, "file");
  assert.equal(row.ms, t);
  assert.equal(row.exact, false);
  assert.equal(row.name, "a.png");
});

test("rowOf：EXIF 优先于文件时间", () => {
  const row = rowOf({
    name: "b.jpg",
    buffer: jpegWith({ original: "2024:05:06 07:08:09" }),
    lastModified: Date.UTC(2020, 0, 1),
  });
  assert.equal(row.source, "original");
  assert.ok(row.ms > Date.UTC(2020, 0, 1));
});

test("rowOf：连文件时间都没有就记 null，不抛异常", () => {
  const row = rowOf({ name: "c.bin" });
  assert.equal(row.ms, null);
  assert.equal(row.text, "—");
});

/* ---------------- 排序 ---------------- */

const rowsOf = (times) => times.map((ms, i) => ({ name: `d${i}`, ms }));

test("orderFor：升序、降序都对", () => {
  const rows = rowsOf([300, 100, 200]);
  assert.deepEqual(orderFor(rows, { desc: false }), [1, 2, 0]);
  assert.deepEqual(orderFor(rows, { desc: true }), [0, 2, 1]);
});

test("orderFor：没时间的一律留在末尾，且保持原有相对顺序", () => {
  const rows = rowsOf([300, null, 100, null, 200]);
  assert.deepEqual(orderFor(rows, { desc: false }), [2, 4, 0, 1, 3]);
  assert.deepEqual(orderFor(rows, { desc: true }), [0, 4, 2, 1, 3]);
});

test("orderFor：同一时刻按原下标排（稳定）", () => {
  const rows = rowsOf([100, 100, 100]);
  assert.deepEqual(orderFor(rows, { desc: false }), [0, 1, 2]);
  assert.deepEqual(orderFor(rows, { desc: true }), [0, 1, 2], "倒序也不能把同刻的打乱");
});

test("orderFor：全是没时间时原样返回", () => {
  assert.deepEqual(orderFor(rowsOf([null, null]), {}), [0, 1]);
});

/* ---------------- 统计 ---------------- */

test("buildTimeline：张数、有时间的张数、跨度、最大间隔、同秒重复", () => {
  const t0 = Date.UTC(2024, 0, 1, 10, 0, 0);
  const items = [
    { name: "a.jpg", buffer: jpegWith({ original: "2024:01:01 18:00:00", offsetOriginal: "+08:00" }) }, // t0
    { name: "b.jpg", buffer: jpegWith({ original: "2024:01:01 18:05:00", offsetOriginal: "+08:00" }) },
    { name: "c.jpg", buffer: jpegWith({ original: "2024:01:01 18:00:00", offsetOriginal: "+08:00" }) }, // 与 a 同刻
    { name: "d.png", buffer: new Uint8Array([1]) },
  ];
  const { rows, stats, order } = buildTimeline(items);
  assert.equal(rows.length, 4);
  assert.equal(stats.count, 4);
  assert.equal(stats.timed, 3);
  assert.equal(stats.exact, 3);
  assert.equal(stats.fromExif, 3);
  assert.equal(stats.spanMs, 5 * 60000);
  assert.equal(stats.biggest.ms, 5 * 60000);
  assert.equal(stats.sameSecond, 1, "a 与 c 同一秒");
  assert.equal(order[3], 3, "没有时间的排在最后");
  assert.equal(rows[3].source, "file");
});

test("gapsOf：跳过没时间的相邻对", () => {
  const rows = rowsOf([100, null, 400, 1000]);
  const g = gapsOf(rows);
  assert.equal(g.length, 1);
  assert.equal(g[0].ms, 600);
  assert.equal(g[0].at, 3);
});

test("formatGap 分档读得懂", () => {
  assert.equal(formatGap(500), "500 毫秒");
  assert.equal(formatGap(3000), "3 秒");
  assert.equal(formatGap(192000), "3 分 12 秒");
  assert.equal(formatGap(3600000 + 120000), "1 小时 2 分");
  assert.equal(formatGap(86400000 * 2 + 3600000), "2 天 1 小时");
  assert.equal(formatGap(-192000), "-3 分 12 秒");
});

test("formatTime 按本机时区显示", () => {
  const ms = new Date(2024, 4, 6, 7, 8, 9).getTime();
  assert.equal(formatTime(ms), "2024-05-06 07:08:09");
  assert.equal(formatTime(null), "—");
});

test("来源标签与顺序是配套的", () => {
  for (const k of SOURCE_ORDER) assert.equal(typeof SOURCE_LABEL[k], "string");
  assert.equal(Object.keys(SOURCE_LABEL).length, SOURCE_ORDER.length);
});

test("性能：200 条记录建时间线在 200 ms 内", () => {
  const items = Array.from({ length: 200 }, (_, i) => ({
    name: `p${i}.png`,
    buffer: new Uint8Array([1, 2, 3]),
    lastModified: 1700000000000 + ((i * 7919) % 100000),
  }));
  const t0 = performance.now();
  const { stats } = buildTimeline(items);
  const ms = performance.now() - t0;
  assert.equal(stats.count, 200);
  assert.equal(stats.timed, 200);
  assert.ok(ms < 200, `${ms.toFixed(0)}ms 太慢`);
});
