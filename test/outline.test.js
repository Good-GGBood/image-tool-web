import assert from "node:assert/strict";
import test from "node:test";

import {
  ALPHA_FLOOR,
  DEFAULT,
  MAX_SOFT,
  MAX_WIDTH,
  blurMask,
  buildOutline,
  dilateMask,
  extractMask,
  hexRgb,
  isIdentity,
  normalize,
  opaqueRatio,
  outlineMask,
} from "../src/core/outline.js";

/** 造一张 width×height 全透明的 RGBA，再把 (x0,y0,w,h) 那块涂成不透明的白 */
function sheet(width, height, x0, y0, w, h, alpha = 255) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = y0; y < y0 + h; y++) {
    for (let x = x0; x < x0 + w; x++) {
      const p = (y * width + x) * 4;
      data[p] = 255;
      data[p + 1] = 255;
      data[p + 2] = 255;
      data[p + 3] = alpha;
    }
  }
  return data;
}

const at = (mask, width, x, y) => mask[y * width + x];

test("默认不动：宽度 0 时 isIdentity 为真，normalize 补齐默认", () => {
  assert.equal(isIdentity(DEFAULT), true);
  assert.equal(isIdentity({ width: 1 }), false);
  assert.deepEqual(normalize(), { width: 0, soft: 0, color: "#ffffff" });
});

test("参数夹范围，坏颜色回落到白色", () => {
  assert.deepEqual(normalize({ width: 999, soft: -4, color: "red" }), {
    width: MAX_WIDTH,
    soft: 0,
    color: "#ffffff",
  });
  assert.deepEqual(normalize({ width: "x", soft: null, color: "#00ff00" }), {
    width: 0,
    soft: 0,
    color: "#00ff00",
  });
  assert.equal(normalize({ soft: 99 }).soft, MAX_SOFT);
});

test("hexRgb 拆三通道，坏输入给白色", () => {
  assert.deepEqual(hexRgb("#ff8000"), [255, 128, 0]);
  assert.deepEqual(hexRgb("0000ff"), [0, 0, 255]);
  assert.deepEqual(hexRgb("#xyz"), [255, 255, 255]);
});

test("extractMask 把 alpha 提出来，低于地板的算 0", () => {
  const data = sheet(4, 1, 0, 0, 4, 1);
  data[3] = ALPHA_FLOOR - 1;
  const mask = extractMask(data, 4, 1);
  assert.equal(mask[0], 0, "alpha 7 应当当地板以下");
  assert.equal(mask[1], 255);
  assert.equal(mask.length, 4);
});

test("灰度 alpha 原样保留（羽化过的边缘不能被二值化）", () => {
  const data = new Uint8ClampedArray(4 * 4);
  data[3] = 128;
  assert.equal(extractMask(data, 1, 1)[0], 128);
});

test("dilateMask 方形膨胀：半径 r 让方块每边各外扩 r 像素", () => {
  const mask = extractMask(sheet(11, 11, 4, 4, 3, 3), 11, 11);
  const grown = dilateMask(mask, 11, 11, 2);
  assert.equal(at(grown, 11, 2, 5), 255, "左边第 2 列应当被覆盖");
  assert.equal(at(grown, 11, 1, 5), 0, "左边第 1 列不该被覆盖");
  assert.equal(at(grown, 11, 5, 2), 255);
  assert.equal(at(grown, 11, 5, 1), 0);
  const corners = [[2, 2], [8, 2], [2, 8], [8, 8]].map(([x, y]) => at(grown, 11, x, y));
  assert.deepEqual(corners, [255, 255, 255, 255], "方形窗口的角也要盖到");
});

test("dilateMask 半径 0 就是原掩模的副本", () => {
  const mask = extractMask(sheet(5, 5, 1, 1, 2, 2), 5, 5);
  const same = dilateMask(mask, 5, 5, 0);
  assert.deepEqual([...same], [...mask]);
  assert.notEqual(same, mask, "必须是新数组，不能把原掩模一起改掉");
});

test("dilateMask 只增不减：膨胀后覆盖面积不会变小", () => {
  const mask = extractMask(sheet(9, 9, 3, 3, 3, 3), 9, 9);
  const grown = dilateMask(mask, 9, 9, 1);
  for (let i = 0; i < mask.length; i++) assert.ok(grown[i] >= mask[i]);
});

test("blurMask 把硬边抹成过渡，半径 0 原样返回", () => {
  const mask = extractMask(sheet(9, 1, 4, 0, 1, 1), 9, 1);
  const soft = blurMask(mask, 9, 1, 1);
  assert.equal(soft[4], 85, "单个像素被 3 格窗口平均成 255/3，实际 " + soft[4]);
  assert.equal(soft[3], 85, "能量不该只往一边漏");
  assert.equal(soft[2], 0, "半径 1 够不到那么远");
  assert.deepEqual([...blurMask(mask, 9, 1, 0)], [...mask]);
});

test("blurMask 在画面边缘不衰减（按窗口实际宽度平均，不补零）", () => {
  const mask = new Uint8Array(6).fill(255);
  const soft = blurMask(mask, 6, 1, 2);
  assert.deepEqual([...soft], [255, 255, 255, 255, 255, 255]);
});

test("outlineMask 先膨胀再柔化；宽度 0 时退回原 alpha", () => {
  const data = sheet(9, 9, 4, 4, 1, 1);
  const flat = outlineMask(data, 9, 9, { width: 0 });
  assert.equal(at(flat, 9, 4, 4), 255);
  assert.equal(at(flat, 9, 6, 4), 0);
  const ring = outlineMask(data, 9, 9, { width: 2 });
  assert.equal(at(ring, 9, 6, 4), 255, "两像素外还在描边里");
  const feather = outlineMask(data, 9, 9, { width: 2, soft: 1 });
  assert.ok(feather[4 * 9 + 6] < 255, "柔化后外缘不是满值，实际 " + feather[4 * 9 + 6]);
});

test("buildOutline 铺纯色，alpha 取掩模值，透明处一个字节都不写", () => {
  const mask = new Uint8Array([0, 128, 255]);
  const out = buildOutline(mask, 3, 1, { color: "#102030" });
  assert.deepEqual([...out.subarray(0, 4)], [0, 0, 0, 0]);
  assert.deepEqual([...out.subarray(4, 8)], [16, 32, 48, 128]);
  assert.deepEqual([...out.subarray(8, 12)], [16, 32, 48, 255]);
});

test("opaqueRatio 数出不透明占比", () => {
  assert.equal(opaqueRatio(extractMask(sheet(4, 4, 0, 0, 4, 4), 4, 4)), 1);
  assert.equal(opaqueRatio(extractMask(sheet(4, 4, 0, 0, 2, 4), 4, 4)), 0.5);
  assert.equal(opaqueRatio(new Uint8Array(0)), 0);
});

test("空图不抛异常", () => {
  assert.equal(dilateMask(new Uint8Array(0), 0, 0, 3).length, 0);
  assert.equal(blurMask(new Uint8Array(0), 0, 0, 3).length, 0);
  assert.equal(buildOutline(new Uint8Array(0), 0, 0).length, 0);
});
