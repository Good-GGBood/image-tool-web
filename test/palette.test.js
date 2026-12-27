import test from "node:test";
import assert from "node:assert/strict";

import { extractPalette, dominantColor, luma, textOn } from "../src/core/palette.js";

/** 造一张 w×h 的 RGBA 数据，颜色按列分块，便于断言 */
function stripes(blocks, cols = 100, rows = 100) {
  const width = cols * blocks.length;
  const data = new Uint8ClampedArray(width * rows * 4);
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < width; x++) {
      const [r, g, b] = blocks[Math.floor(x / cols)];
      const i = (y * width + x) * 4;
      data[i] = r;
      data[i + 1] = g;
      data[i + 2] = b;
      data[i + 3] = 255;
    }
  }
  return data;
}

test("三种纯色条纹给出三个主色，顺序按占比降序", () => {
  // 红块占一半（两列），绿蓝各占四分之一
  const data = stripes([[255, 0, 0], [255, 0, 0], [0, 255, 0], [0, 0, 255]]);
  const palette = extractPalette(data, 3);
  assert.equal(palette.length, 3);
  const hexes = palette.map((p) => p.hex);
  assert.equal(hexes[0], "#ff0000");
  assert.ok(hexes.includes("#00ff00"));
  assert.ok(hexes.includes("#0000ff"));
  assert.ok(Math.abs(palette[0].ratio - 0.5) < 0.02);
});

test("纯红图只得到一个颜色", () => {
  const data = stripes([[255, 0, 0]]);
  const palette = extractPalette(data, 6);
  assert.equal(palette.length, 1);
  assert.equal(palette[0].hex, "#ff0000");
  assert.equal(palette[0].ratio, 1);
});

test("全透明图返回空数组，不会崩", () => {
  const data = new Uint8ClampedArray(100 * 100 * 4); // alpha 全 0
  assert.deepEqual(extractPalette(data, 6), []);
  assert.equal(dominantColor(data), "#ffffff");
});

test("空数据返回空数组", () => {
  assert.deepEqual(extractPalette(new Uint8ClampedArray(0), 5), []);
});

test("count 被夹在 1..32", () => {
  const data = stripes([[10, 20, 30], [200, 100, 50], [0, 200, 200]]);
  assert.ok(extractPalette(data, 0).length >= 1);
  assert.ok(extractPalette(data, 999).length <= 32);
});

test("dominantColor 取占比最高的那个", () => {
  const data = stripes([[0, 0, 0], [255, 255, 255], [255, 255, 255], [255, 255, 255]]);
  assert.equal(dominantColor(data), "#ffffff");
});

test("luma 与 textOn 方向正确", () => {
  assert.ok(luma("#ffffff") > 0.9);
  assert.ok(luma("#000000") < 0.01);
  assert.equal(textOn("#ffffff"), "#000000");
  assert.equal(textOn("#000000"), "#ffffff");
  assert.equal(textOn("bad-input"), "#ffffff"); // 解析不出就按最暗处理，给白字
});

test("像素多时按步长采样，仍能认出主色", () => {
  // 3000×1000 = 300 万像素，超过 200 万会跳采样
  const data = stripes([[0, 128, 255], [0, 128, 255]], 1000, 1500);
  const [first] = extractPalette(data, 1);
  assert.equal(first.hex, "#0080ff");
});
