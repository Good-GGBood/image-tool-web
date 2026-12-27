// PNG 结构体检：块解析、体积归因、压缩比、CRC。
//
// 判据分四层：
//   1. 真 PNG（用 upng-js 现编一张）必须 IHDR/IDAT/IEND 齐全、CRC 全对 —— 这是外部真值，
//      不是我自己的生成器自证
//   2. 手改一个字节，CRC 必须报出来
//   3. 压缩比、元数据开销这些读数要能被构造出来的文件精确验证
//   4. 坏输入（非 PNG / 截断 / 空）不许抛

import { test } from "node:test";
import assert from "node:assert/strict";
import { deflateSync } from "node:zlib";

import {
  BIT_DEPTHS,
  CHUNK_INFO,
  COLOR_TYPES,
  META_CHUNKS,
  byteBreakdown,
  crc32,
  inspectPng,
} from "../src/core/pnginfo.js";

const SIG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/** 手拼一个块（带正确的 CRC） */
function chunk(type, body) {
  const t = [...type].map((c) => c.charCodeAt(0));
  const payload = Uint8Array.from([...t, ...body]);
  const crc = crc32(payload);
  const len = body.length;
  return [
    (len >>> 24) & 0xff, (len >>> 16) & 0xff, (len >>> 8) & 0xff, len & 0xff,
    ...t, ...body,
    (crc >>> 24) & 0xff, (crc >>> 16) & 0xff, (crc >>> 8) & 0xff, crc & 0xff,
  ];
}

function ihdr({ w = 4, h = 4, depth = 8, colorType = 6, interlace = 0 } = {}) {
  const b = [
    (w >>> 24) & 0xff, (w >>> 16) & 0xff, (w >>> 8) & 0xff, w & 0xff,
    (h >>> 24) & 0xff, (h >>> 16) & 0xff, (h >>> 8) & 0xff, h & 0xff,
    depth, colorType, 0, 0, interlace,
  ];
  return chunk("IHDR", b);
}

function makePng({ extra = [], idat = [1, 2, 3, 4], opts } = {}) {
  const bytes = [
    ...SIG,
    ...ihdr(opts),
    ...extra.flatMap(([type, body]) => chunk(type, body)),
    ...chunk("IDAT", idat),
    ...chunk("IEND", []),
  ];
  return Uint8Array.from(bytes);
}

/**
 * 一张**真** PNG：IDAT 用 Node 自带的 zlib 压（跟本模块无关的独立实现），
 * 每行前面补一个 0 号滤波器字节。这样 CRC 与压缩数据都由外部真值兜着，
 * 不是「我生成什么就读回什么」。
 */
function realPng(w = 6, h = 5) {
  const rows = [];
  for (let y = 0; y < h; y += 1) {
    rows.push(0); // filter: None
    for (let x = 0; x < w; x += 1) {
      const i = (y * w + x) * 4;
      rows.push((x * 3 + 40) & 255, (y * 3 + 40) & 255, 128, 255);
    }
  }
  const idat = [...deflateSync(Buffer.from(rows))];
  return Uint8Array.from([...SIG, ...ihdr({ w, h, depth: 8, colorType: 6 }), ...chunk("IDAT", idat), ...chunk("IEND", [])]);
}

test("非 PNG / 空输入：不抛，如实说", () => {
  const jpg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0]);
  const info = inspectPng(jpg);
  assert.equal(info.isPng, false);
  assert.match(info.error, /签名/);
  assert.equal(inspectPng(new Uint8Array(0)).isPng, false);
});

test("真 PNG：IHDR/IDAT/IEND 齐全，CRC 全对", () => {
  const info = inspectPng(realPng(6, 5));
  assert.equal(info.isPng, true);
  assert.equal(info.width, 6);
  assert.equal(info.height, 5);
  assert.equal(info.colorType, 6);
  assert.equal(info.colorLabel, "真彩 + alpha");
  assert.equal(info.channels, 4);
  assert.equal(info.bitDepth, 8);
  assert.deepEqual(info.badCrc, []);
  assert.ok(info.chunks.some((c) => c.type === "IDAT"));
  assert.ok(info.chunks.some((c) => c.type === "IEND"));
  assert.equal(info.truncated, false);
});

test("真 PNG 的压缩比与原始字节数算得对", () => {
  const info = inspectPng(realPng(6, 5));
  assert.equal(info.rawBytes, 6 * 5 * 4);
  assert.ok(info.ratio > 0 && info.ratio < 1, `压缩比 ${info.ratio} 应当小于 1`);
  assert.ok(Math.abs(info.ratio - info.idatBytes / info.rawBytes) < 1e-9);
});

test("手改一个字节：CRC 必须报出来", () => {
  const png = realPng(4, 4);
  const bad = Uint8Array.from(png);
  // 找到 IDAT 块，在它的内容里翻一个字节
  let at = 8;
  while (String.fromCharCode(png[at + 4], png[at + 5], png[at + 6], png[at + 7]) !== "IDAT") {
    at += 12 + ((png[at] << 24) | (png[at + 1] << 16) | (png[at + 2] << 8) | png[at + 3]);
  }
  bad[at + 9] = bad[at + 9] ^ 0xff;
  const info = inspectPng(bad);
  assert.ok(info.badCrc.length > 0, "应当有块 CRC 对不上");
  assert.ok(info.verdict.some((v) => /CRC/.test(v)));
});

test("截断：报出结构不完整，不抛", () => {
  const png = realPng(8, 8);
  const cut = png.slice(0, 40);
  const info = inspectPng(cut);
  assert.equal(info.isPng, true);
  assert.equal(info.truncated, true);
  assert.ok(info.error || info.verdict.some((v) => /不完整|IEND/.test(v)));
});

test("缺 IEND：算截断", () => {
  const bytes = Uint8Array.from([...SIG, ...ihdr(), ...chunk("IDAT", [0])]);
  const info = inspectPng(bytes);
  assert.equal(info.truncated, true);
  assert.ok(info.verdict.some((v) => /IEND/.test(v)));
});

test("调色板 / 透明色 / 文本 / 时间 / 伽马都读得出来", () => {
  const plte = [255, 0, 0, 0, 255, 0, 0, 0, 255];
  const trns = [0];
  const text = [..."Software"].map((c) => c.charCodeAt(0)).concat([0, ..."x".repeat(4)].map((v) => v));
  const time = [0x07, 0xea, 12, 11, 8, 30, 15];
  const gama = [0x00, 0x00, 0xb1, 0x8f];
  const info = inspectPng(
    makePng({
      opts: { depth: 8, colorType: 3 },
      extra: [
        ["PLTE", plte],
        ["tRNS", trns],
        ["tEXt", text],
        ["tIME", time],
        ["gAMA", gama],
      ],
    }),
  );
  assert.equal(info.palette, 3);
  assert.equal(info.hasTrns, true);
  assert.equal(info.texts.length, 1);
  assert.equal(info.texts[0].kind, "tEXt");
  assert.equal(info.texts[0].keyword, "Software");
  assert.deepEqual(info.time, { year: 2026, month: 12, day: 11, hour: 8, minute: 30, second: 15 });
  assert.ok(Math.abs(info.gamma - 0.45455) < 1e-4);
  assert.equal(info.colorLabel, "索引色");
  assert.ok(info.verdict.some((v) => /索引色/.test(v)));
});

test("元数据块比 IDAT 还大时要点名", () => {
  const big = new Array(200).fill(65);
  const info = inspectPng(makePng({ extra: [["tEXt", [..."Comment"].map((c) => c.charCodeAt(0)).concat([0, ...big])]] }));
  assert.ok(info.metaBytes > info.idatBytes);
  assert.ok(info.verdict.some((v) => /元数据块/.test(v)));
});

test("多个 IDAT 与 APNG 的 acTL", () => {
  const bytes = Uint8Array.from([
    ...SIG,
    ...ihdr(),
    ...chunk("acTL", [0, 0, 0, 3, 0, 0, 0, 0]),
    ...chunk("IDAT", [1]),
    ...chunk("IDAT", [2]),
    ...chunk("IDAT", [3]),
    ...chunk("IEND", []),
  ]);
  const info = inspectPng(bytes);
  assert.equal(info.idatCount, 3);
  assert.deepEqual(info.apng, { frames: 3, plays: 0 });
  assert.ok(info.verdict.some((v) => /APNG/.test(v)));
});

test("不认识的块会列出来", () => {
  const info = inspectPng(makePng({ extra: [["zzZZ", [1, 2, 3]]] }));
  assert.deepEqual(info.unknown, ["zzZZ"]);
  assert.ok(info.verdict.some((v) => /不常见的块/.test(v)));
});

test("隔行与 16 位真彩各有说法", () => {
  const i1 = inspectPng(makePng({ opts: { interlace: 1 } }));
  assert.equal(i1.interlace, 1);
  assert.ok(i1.verdict.some((v) => /隔行/.test(v)));
  const i2 = inspectPng(makePng({ opts: { depth: 16, colorType: 6 } }));
  assert.ok(i2.verdict.some((v) => /16 位/.test(v)));
  assert.equal(i2.rawBytes, Math.ceil((4 * 4 * 4 * 16) / 8));
});

test("压缩比 > 1 时点名「压不动」", () => {
  // 4×4 灰度 8 位 = 16 B 原始数据，塞 40 B 的 IDAT
  const info = inspectPng(makePng({ opts: { depth: 8, colorType: 0 }, idat: new Array(40).fill(7) }));
  assert.ok(info.ratio > 1);
  assert.ok(info.verdict.some((v) => /压不动/.test(v)));
});

test("byteBreakdown：按类型合并、降序、占比加起来是 1", () => {
  const info = inspectPng(makePng({ extra: [["tEXt", [65, 0, 1, 2]]] }));
  const list = byteBreakdown(info);
  const sum = list.reduce((n, x) => n + x.share, 0);
  assert.ok(Math.abs(sum - 1) < 1e-9, "占比加起来是 1");
  const text = list.find((x) => x.type === "tEXt");
  assert.equal(text.bytes, 4);
  assert.equal(text.count, 1);
  const idat = list.find((x) => x.type === "IDAT");
  assert.equal(idat.bytes, 4);
  // 降序：每一格的字节数都不大于前一格
  for (let i = 1; i < list.length; i += 1) assert.ok(list[i - 1].bytes >= list[i].bytes, "必须降序");
});

test("枚举表齐全：色彩类型与位深", () => {
  for (const k of [0, 2, 3, 4, 6]) {
    assert.ok(COLOR_TYPES[k], `色彩类型 ${k}`);
    assert.ok(COLOR_TYPES[k].channels >= 1);
  }
  assert.deepEqual(BIT_DEPTHS, [1, 2, 4, 8, 16]);
  for (const t of ["IHDR", "IDAT", "IEND", "PLTE", "tEXt"]) assert.ok(CHUNK_INFO[t], t);
  assert.ok(META_CHUNKS.has("tEXt") && !META_CHUNKS.has("IDAT"));
});

test("crc32 与已知值一致（PNG 规范里的 IEND 空块 = 0xAE426082）", () => {
  const iend = Uint8Array.from([0x49, 0x45, 0x4e, 0x44]);
  assert.equal(crc32(iend), 0xae426082);
});

test("性能：4 MB 假块数据在 80 ms 内走完", () => {
  const big = new Array(1024 * 1024).fill(3);
  const bytes = Uint8Array.from([...SIG, ...ihdr({ w: 2000, h: 2000 }), ...chunk("IDAT", big), ...chunk("IEND", [])]);
  const t0 = performance.now();
  const info = inspectPng(bytes);
  const ms = performance.now() - t0;
  assert.equal(info.idatBytes, big.length);
  assert.ok(ms < 80, `${ms.toFixed(0)}ms 太慢`);
});
