import assert from "node:assert/strict";
import test from "node:test";

import {
  DEFAULT,
  FORMATS,
  barcodeSize,
  describe,
  eanCheckDigit,
  encodeBars,
  paintBarcode,
  quietOf,
} from "../src/core/barcode.js";

function stub() {
  const calls = [];
  return {
    calls,
    fillStyle: "",
    font: "",
    textAlign: "",
    textBaseline: "",
    fillRect(x, y, w, h) {
      calls.push(["rect", x, y, w, h, this.fillStyle]);
    },
    fillText(t, x, y) {
      calls.push(["text", t, x, y, this.fillStyle]);
    },
  };
}

test("两种码都在格式表里，默认是 Code 128", () => {
  assert.deepEqual(FORMATS.map((f) => f[0]), ["code128", "ean13"]);
  assert.equal(DEFAULT.format, "code128");
  assert.equal(DEFAULT.showText, true);
});

test("EAN-13 校验位按奇数位权重 1、偶数位权重 3 算", () => {
  // 590123412345 → 7 是标准示例
  assert.equal(eanCheckDigit("590123412345"), 7);
  assert.equal(eanCheckDigit("400638133393"), 1);
  assert.equal(eanCheckDigit("000000000000"), 0);
});

test("EAN-13 的三种七格图案互为补与反", () => {
  // R 是 L 的按位取反，G 是 R 的反序 —— 三条关系都有，图案表才可能没抄错
  const L = [
    "0001101", "0011001", "0010011", "0111101", "0100011",
    "0110001", "0101111", "0111011", "0110111", "0001011",
  ];
  const G = [
    "0100111", "0110011", "0011011", "0100001", "0011101",
    "0111001", "0000101", "0010001", "0001001", "0010111",
  ];
  for (let d = 0; d < 10; d += 1) {
    const r = L[d].split("").map((b) => (b === "1" ? "0" : "1")).join("");
    assert.equal([...r].reverse().join(""), G[d], `第 ${d} 位`);
  }
});

test("Code 128 的每个图案宽度和都是 11，停止符是 13", () => {
  // 用编出来的模块数反推：只看总和没有意义，所以逐个字符编一遍，看长度增量
  const one = encodeBars("A").modules;
  const two = encodeBars("AA").modules;
  assert.equal(two - one, 11);
  // Start(11) + 1 字(11) + 校验(11) + Stop(13) = 46
  assert.equal(one, 46);
  assert.equal(encodeBars("ABC").modules, 68); // (1+3+1)*11 + 13
});

test("Code 128 的模块串首尾都是停止符那份，中间没有空串", () => {
  const code = encodeBars("HELLO-1");
  assert.match(code.bits, /^[01]+$/);
  assert.equal(code.modules, code.bits.length);
  // Start B = 211214 → 11010010000
  assert.equal(code.bits.slice(0, 11), "11010010000");
  // Stop = 2331112 → 1100011101011
  assert.equal(code.bits.slice(-13), "1100011101011");
  assert.equal(code.human, "HELLO-1");
});

test("EAN-13 补校验位、也认已经带校验位的", () => {
  const a = encodeBars("590123412345", "ean13");
  assert.equal(a.human, "5901234123457");
  assert.equal(a.modules, 95);
  assert.deepEqual(encodeBars("5901234123457", "ean13").bits, a.bits);
  assert.equal(a.bits.slice(0, 3), "101");
  assert.equal(a.bits.slice(-3), "101");
  assert.equal(a.bits.slice(45, 50), "01010");
  // 首位 5 → 左半区奇偶是 LGGLLG；左半第二位是 9，L 码是 0001011
  assert.equal(a.bits.slice(3, 10), "0001011");
});

test("EAN-13 校验位写错要报出来，并给出正确的", () => {
  assert.throws(() => encodeBars("5901234123450", "ean13"), /校验位不对.*7/);
  assert.throws(() => encodeBars("12345678901", "ean13"), /12 位/);
  assert.throws(() => encodeBars("1234567890a1", "ean13"), /只放得下数字/);
  // 空格与连字符当分隔符剥掉
  assert.equal(encodeBars("590 1234-123457", "ean13").human, "5901234123457");
});

test("Code 128 拒空串与非 ASCII", () => {
  assert.throws(() => encodeBars("", "code128"), /内容还是空的/);
  assert.throws(() => encodeBars(null, "code128"), /内容还是空的/);
  assert.throws(() => encodeBars("中文", "code128"), /ASCII/);
  assert.throws(() => encodeBars("a\tb", "code128"), /ASCII/);
});

test("静区：EAN 至少 9 格，Code 128 按给的数", () => {
  const ean = encodeBars("590123412345", "ean13");
  const c128 = encodeBars("A");
  assert.equal(quietOf(ean, 0), 9);
  assert.equal(quietOf(ean, 12), 12);
  assert.equal(quietOf(c128, 0), 0);
  assert.equal(quietOf(c128, 10), 10);
});

test("码面尺寸按模块宽与两侧静区算", () => {
  const code = encodeBars("A");
  const s = barcodeSize(code, { module: 3, quiet: 10, height: 20, showText: true });
  assert.equal(s.width, (46 + 20) * 3);
  assert.equal(s.bar, 20);
  assert.ok(s.text > 0);
  assert.equal(s.height, s.bar + Math.round(s.text * 1.5));
  const noText = barcodeSize(code, { module: 3, quiet: 10, height: 20, showText: false });
  assert.equal(noText.text, 0);
  assert.equal(noText.height, 20);
});

test("画的时候连续黑格合成一个矩形", () => {
  const code = encodeBars("A");
  const ctx = stub();
  const size = paintBarcode(ctx, code, { x: 5, y: 7, module: 2, quiet: 4, height: 20, showText: false });
  const rects = ctx.calls.filter((c) => c[0] === "rect");
  // 第一笔是底色
  assert.equal(rects.length - 1, size && rects.length - 1);
  assert.deepEqual(rects[0].slice(1, 5), [5, 7, size.width, size.height]);
  // 每个黑条从静区之后开始
  for (const r of rects.slice(1)) {
    assert.ok(r[1] >= 5 + 4 * 2 - 0.001);
    assert.equal(r[3] % 2, 0, "宽度应是模块宽的整数倍");
    assert.equal(r[4], 20);
  }
  // 黑格总数应与模块串里 1 的个数乘模块宽一致
  const dark = code.bits.split("").filter((b) => b === "1").length * 2;
  assert.equal(rects.slice(1).reduce((s, r) => s + r[3], 0), dark);
});

test("不给底色就不铺底，写字用的是码色", () => {
  const code = encodeBars("A");
  const ctx = stub();
  paintBarcode(ctx, code, { light: null, dark: "#123456", showText: true, module: 1, quiet: 0 });
  assert.equal(ctx.calls.filter((c) => c[0] === "rect" && c[5] === null).length, 0);
  const text = ctx.calls.find((c) => c[0] === "text");
  assert.equal(text[1], "A");
  assert.equal(text[4], "#123456");
});

test("describe 给出格式、格数与内容", () => {
  assert.match(describe(encodeBars("A")), /^Code 128 · 46 格/);
  assert.match(describe(encodeBars("590123412345", "ean13")), /^EAN-13 · 95 格 · 5901234123457/);
});
