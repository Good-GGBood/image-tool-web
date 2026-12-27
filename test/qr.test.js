// 二维码编码：容量、版本选择、定位图形、掩码确定性、超长报错。
// 正确性另有一轮 jsQR 往返验证（31 + 51 组全绿），这里只钉住不依赖解码器的结构性质。

import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT,
  ECCS,
  capacityOf,
  encodeQr,
  paintQr,
  qrPixels,
} from "../src/core/qr.js";

const get = (qr, r, c) => qr.modules[r * qr.size + c];

test("四个容错级别都在，默认 M", () => {
  assert.deepEqual(ECCS.map(([k]) => k), ["L", "M", "Q", "H"]);
  assert.equal(DEFAULT.ecc, "M");
});

test("容量表对得上标准：1 版与 10 版", () => {
  // 1 版：L 17 / M 14 / Q 11 / H 7 字节
  assert.equal(capacityOf(1, "L"), 17);
  assert.equal(capacityOf(1, "M"), 14);
  assert.equal(capacityOf(1, "Q"), 11);
  assert.equal(capacityOf(1, "H"), 7);
  // 10 版：L 271 / M 213 / Q 151 / H 119 字节
  assert.equal(capacityOf(10, "L"), 271);
  assert.equal(capacityOf(10, "M"), 213);
  assert.equal(capacityOf(10, "Q"), 151);
  assert.equal(capacityOf(10, "H"), 119);
});

test("容量随版本单调不减，随容错级别单调不增", () => {
  for (let v = 2; v <= 10; v += 1) {
    for (const ecc of ["L", "M", "Q", "H"]) {
      assert.ok(capacityOf(v, ecc) >= capacityOf(v - 1, ecc), `${v} 版 ${ecc} 反了`);
    }
  }
  for (let v = 1; v <= 10; v += 1) {
    assert.ok(capacityOf(v, "L") >= capacityOf(v, "M"));
    assert.ok(capacityOf(v, "M") >= capacityOf(v, "Q"));
    assert.ok(capacityOf(v, "Q") >= capacityOf(v, "H"));
  }
});

test("边长随内容长度按 4 的步长往上走", () => {
  const short = encodeQr("hi", { ecc: "M" });
  assert.equal(short.version, 1);
  assert.equal(short.size, 21);
  const mid = encodeQr("x".repeat(40), { ecc: "M" });
  assert.ok(mid.version >= 3);
  assert.equal(mid.size, 17 + 4 * mid.version);
  // 21、25、29… 都是 4 的倍数再加 1
  assert.equal((mid.size - 1) % 4, 0);
});

test("容错级别越低装得越多：同一段文字 L 用更小的版本", () => {
  const text = "x".repeat(100);
  const l = encodeQr(text, { ecc: "L" });
  const h = encodeQr(text, { ecc: "H" });
  assert.ok(l.version < h.version, `L v${l.version} 应该小于 H v${h.version}`);
});

test("三个角上有定位图形：外框一圈黑、内圈 3×3 黑、中间留白", () => {
  const qr = encodeQr("https://example.com", { ecc: "M" });
  const corners = [
    [0, 0],
    [0, qr.size - 7],
    [qr.size - 7, 0],
  ];
  for (const [r0, c0] of corners) {
    // 外框四条边全黑
    for (let i = 0; i < 7; i += 1) {
      assert.equal(get(qr, r0, c0 + i), 1, "上边不黑");
      assert.equal(get(qr, r0 + 6, c0 + i), 1, "下边不黑");
      assert.equal(get(qr, r0 + i, c0), 1, "左边不黑");
      assert.equal(get(qr, r0 + i, c0 + 6), 1, "右边不黑");
    }
    // 第二圈白
    assert.equal(get(qr, r0 + 1, c0 + 1), 0);
    assert.equal(get(qr, r0 + 1, c0 + 5), 0);
    assert.equal(get(qr, r0 + 5, c0 + 1), 0);
    // 心脏 3×3 黑
    for (let r = 2; r <= 4; r += 1) {
      for (let c = 2; c <= 4; c += 1) {
        assert.equal(get(qr, r0 + r, c0 + c), 1, `核心 ${r},${c} 不黑`);
      }
    }
  }
});

test("右下角没有定位图形（那是数据区）", () => {
  const qr = encodeQr("https://example.com", { ecc: "M" });
  const s = qr.size;
  // 右下 7×7 不可能整圈全黑
  let ring = 0;
  for (let i = 0; i < 7; i += 1) {
    ring += get(qr, s - 7, s - 7 + i) + get(qr, s - 1, s - 7 + i);
  }
  assert.ok(ring < 14, "右下角不该是定位图形");
});

test("校正图形出现在 2 版以后，1 版没有", () => {
  const v1 = encodeQr("hi", { ecc: "M" });
  assert.equal(v1.version, 1);
  const v2 = encodeQr("x".repeat(30), { ecc: "M" });
  assert.ok(v2.version >= 2);
  // 2 版中心的校正图形 (18,18)：中心黑、外圈黑、中间白
  const center = 18;
  assert.equal(get(v2, center, center), 1, "校正图形中心应为黑");
  assert.equal(get(v2, center + 1, center), 0, "校正图形内环应为白");
  assert.equal(get(v2, center + 2, center), 1, "校正图形外环应为黑");
});

test("同一输入编两次完全一样（掩码选优是确定的）", () => {
  const a = encodeQr("https://example.com/abc", { ecc: "Q" });
  const b = encodeQr("https://example.com/abc", { ecc: "Q" });
  assert.equal(a.mask, b.mask);
  assert.deepEqual(Array.from(a.modules), Array.from(b.modules));
});

test("不同内容会选出不同的掩码或不同的点阵", () => {
  const a = encodeQr("https://example.com/aaa", { ecc: "M" });
  const b = encodeQr("https://example.com/bbb", { ecc: "M" });
  assert.notDeepEqual(Array.from(a.modules), Array.from(b.modules));
});

test("掩码编号总在 0–7 之间", () => {
  for (const text of ["a", "hello world", "https://example.com", "x".repeat(120)]) {
    const qr = encodeQr(text, { ecc: "M" });
    assert.ok(qr.mask >= 0 && qr.mask <= 7, `掩码 ${qr.mask}`);
  }
});

test("空内容直接报错，不返回一张空白矩阵", () => {
  assert.throws(() => encodeQr(""), /内容还是空的/);
  assert.throws(() => encodeQr(null), /内容还是空的/);
});

test("超长报错说清楚能放多少", () => {
  assert.throws(() => encodeQr("x".repeat(300), { ecc: "M" }), /内容太长：M 级最多放 213 字节/);
});

test("未知容错级别退回 M", () => {
  const qr = encodeQr("hi", { ecc: "Z" });
  assert.equal(qr.ecc, "M");
});

test("maxVersion 卡住上限，够不着就报错", () => {
  const qr = encodeQr("x".repeat(40), { ecc: "M", maxVersion: 3 });
  assert.ok(qr.version <= 3);
  assert.throws(() => encodeQr("x".repeat(200), { ecc: "M", maxVersion: 3 }), /内容太长/);
});

test("中文按 UTF-8 算字节数，不是按字数", () => {
  const qr = encodeQr("中文", { ecc: "M" });
  assert.equal(qr.bytes, 6); // 两个字各 3 字节
});

test("qrPixels 把静区算进去", () => {
  const qr = encodeQr("hi", { ecc: "M" });
  assert.equal(qrPixels(qr, 4, 4), (21 + 8) * 4);
  assert.equal(qrPixels(qr, 10, 0), 210);
});

test("paintQr：先铺浅底再逐模块填，返回含静区的边长", () => {
  const calls = [];
  const ctx = {
    fillStyle: null,
    fillRect(...a) { calls.push(["fillRect", this.fillStyle, ...a]); },
  };
  const qr = encodeQr("hi", { ecc: "M" });
  const side = paintQr(ctx, qr, { x: 10, y: 20, module: 4, quiet: 2 });
  assert.equal(side, (21 + 4) * 4);
  assert.equal(calls[0][1], "#ffffff", "第一笔应是浅底");
  assert.deepEqual(calls[0].slice(2), [10, 20, side, side]);
  const darkCount = calls.filter((c) => c[1] === "#000000").length;
  const darkModules = Array.from(qr.modules).filter((v) => v === 1).length;
  assert.equal(darkCount, darkModules, "每个深色模块一次填充");
  // 偏移量把静区算进去了
  const first = calls[1];
  assert.ok(first[2] >= 10 + 2 * 4, "静区要留出来");
});

test("paintQr 可以不要浅底（叠在别的图上）", () => {
  const calls = [];
  const ctx = { fillStyle: null, fillRect(...a) { calls.push([this.fillStyle, ...a]); } };
  const qr = encodeQr("hi", { ecc: "M" });
  paintQr(ctx, qr, { light: null, module: 2 });
  assert.ok(calls.every((c) => c[0] === "#000000"));
});

test("paintQr 圆角走 arcTo，方角走 fillRect", () => {
  const arcCalls = [];
  const roundCtx = {
    fillStyle: null,
    fillRect() {},
    beginPath() { arcCalls.push("beginPath"); },
    moveTo() {},
    arcTo() { arcCalls.push("arcTo"); },
    closePath() {},
    fill() { arcCalls.push("fill"); },
  };
  paintQr(roundCtx, encodeQr("hi", { ecc: "M" }), { round: 8 });
  assert.ok(arcCalls.includes("arcTo"), "圆角应走 arcTo");
  const flatCalls = [];
  const flatCtx = { fillStyle: null, fillRect() { flatCalls.push("fillRect"); } };
  paintQr(flatCtx, encodeQr("hi", { ecc: "M" }), { round: 0 });
  assert.ok(flatCalls.length > 1);
});
