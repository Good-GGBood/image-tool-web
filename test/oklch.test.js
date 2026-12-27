import { test } from "node:test";
import assert from "node:assert/strict";

import {
  parseHex, formatHex, srgbToOklab, oklabToSrgb, hexToOklch, oklchToHex,
  fitToGamut, rotateHue,
} from "../src/core/oklch.js";

test("解析与格式化十六进制", () => {
  assert.deepEqual(parseHex("#3b7bbf"), [0x3b, 0x7b, 0xbf]);
  assert.deepEqual(parseHex("3b7bbf"), [0x3b, 0x7b, 0xbf]);
  assert.deepEqual(parseHex("#fff"), [255, 255, 255]);
  assert.equal(parseHex("rgb(1,2,3)"), null);
  assert.equal(parseHex(""), null);
  assert.equal(formatHex([59, 123, 191]), "#3b7bbf");
  assert.equal(formatHex([300, -20, 0]), "#ff0000", "越界值夹到 0-255");
});

test("白是 L=1、黑是 L=0、中灰没有彩度", () => {
  assert.ok(Math.abs(hexToOklch("#ffffff").L - 1) < 1e-3);
  assert.ok(hexToOklch("#000000").L < 1e-3);
  const gray = hexToOklch("#808080");
  assert.ok(gray.C < 1e-3, `中灰的彩度应该接近 0，实际 ${gray.C}`);
});

test("sRGB ↔ OKLab 往返不丢精度", () => {
  for (const hex of ["#3b7bbf", "#f2b134", "#0f0f0f", "#7f7f7f", "#c1e7c1"]) {
    const rgb = parseHex(hex);
    const back = oklabToSrgb(srgbToOklab(rgb));
    rgb.forEach((v, i) => assert.ok(Math.abs(v - back[i]) < 0.02, `${hex} 通道 ${i}：${v} → ${back[i]}`));
  }
});

test("十六进制往返：认得出的颜色原样回来", () => {
  for (const hex of ["#3b7bbf", "#f2b134", "#000000", "#ffffff", "#4a5b6c"]) {
    assert.equal(oklchToHex(hexToOklch(hex)), hex);
  }
});

test("色相是 0-360 的角度", () => {
  const red = hexToOklch("#ff0000");
  assert.ok(red.h > 20 && red.h < 40, `红色的 OKLCH 色相约 29°，实际 ${red.h}`);
  const blue = hexToOklch("#0000ff");
  assert.ok(blue.h > 250 && blue.h < 280, `蓝色在 264° 附近，实际 ${blue.h}`);
  assert.equal(rotateHue(10, -30), 340);
  assert.equal(rotateHue(350, 30), 20);
  assert.equal(rotateHue(0, 720), 0);
});

test("越界的彩度被压回色域，但明度和色相不动", () => {
  // 青色在这个明度下放不下 C=0.4
  const wild = { L: 0.55, C: 0.4, h: 195 };
  const fit = fitToGamut(wild);
  assert.ok(fit.C < 0.4, "彩度应该被压小");
  assert.ok(fit.C > 0.05, "但不能压没");
  assert.equal(fit.L, 0.55);
  assert.equal(fit.h, 195);
  const hex = oklchToHex(wild);
  assert.match(hex, /^#[\da-f]{6}$/);
});

test("明度越界被夹进 0-1", () => {
  assert.equal(fitToGamut({ L: 1.4, C: 0.1, h: 0 }).L, 1);
  assert.equal(fitToGamut({ L: -0.3, C: 0.1, h: 0 }).L, 0);
});
