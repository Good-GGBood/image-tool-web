import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT,
  MAX_ROTATE,
  rgbToHsl,
  hslToRgb,
  rotateHue,
  shiftBand,
  applyHue,
  isIdentity,
} from "../src/core/hue.js";

/** 造一块纯色图，返回 data 与第一个像素 */
function solid(r, g, b, a = 255) {
  return new Uint8ClampedArray([r, g, b, a]);
}

/** 逐个通道比较，允许取整误差 */
function near(actual, expected, tol = 2) {
  assert.equal(actual.length, expected.length);
  for (let i = 0; i < expected.length; i++) {
    assert.ok(
      Math.abs(actual[i] - expected[i]) <= tol,
      `通道 ${i}: ${actual[i]} 与 ${expected[i]} 差太多（容差 ${tol}）`,
    );
  }
}

test("默认设置什么都不改", () => {
  assert.equal(DEFAULT.rotate, 0);
  assert.equal(DEFAULT.band, null);
  assert.equal(isIdentity(DEFAULT), true);
  const data = solid(200, 40, 90);
  assert.equal(applyHue(data, 1, 1, { ...DEFAULT }), false);
  near([...data.slice(0, 3)], [200, 40, 90]);
});

test("rgbToHsl / hslToRgb 来回一趟颜色不变", () => {
  const cases = [
    [255, 0, 0],
    [0, 128, 255],
    [17, 200, 90],
    [240, 240, 240],
    [12, 12, 12],
  ];
  for (const [r, g, b] of cases) {
    const [h, s, l] = rgbToHsl(r, g, b);
    const back = hslToRgb(h, s, l);
    near(back, [r, g, b]);
  }
});

test("rgbToHsl 的色相落在正确的区间", () => {
  assert.equal(Math.round(rgbToHsl(255, 0, 0)[0]), 0);
  assert.equal(Math.round(rgbToHsl(0, 255, 0)[0]), 120);
  assert.equal(Math.round(rgbToHsl(0, 0, 255)[0]), 240);
  assert.equal(Math.round(rgbToHsl(255, 255, 0)[0]), 60);
  // 纯灰没有色相可言，饱和度必须是 0
  const [, s, l] = rgbToHsl(128, 128, 128);
  assert.equal(s, 0);
  assert.ok(Math.abs(l - 128 / 255) < 1e-9);
});

test("rotateHue(180) 把红变成青（互补色）", () => {
  const data = solid(255, 0, 0);
  assert.equal(rotateHue(data, 180), true);
  near([...data.slice(0, 3)], [0, 255, 255]);
});

test("rotateHue(360) 与 rotateHue(0) 都算没动", () => {
  const data = solid(120, 60, 200);
  assert.equal(rotateHue(data, 360), false);
  near([...data.slice(0, 3)], [120, 60, 200]);
});

test("rotateHue 不碰 alpha", () => {
  const data = new Uint8ClampedArray([255, 0, 0, 77, 10, 200, 30, 0]);
  rotateHue(data, 90);
  assert.equal(data[3], 77);
  assert.equal(data[7], 0);
});

test("shiftBand 只挪落在区间里的那个颜色", () => {
  // 左红右绿
  const data = new Uint8ClampedArray([220, 30, 40, 255, 30, 200, 60, 255]);
  const ok = shiftBand(data, { center: 0, range: 30, shift: 120, feather: 0 });
  assert.equal(ok, true);
  const [r0, g0, b0] = [data[0], data[1], data[2]];
  const [r1, g1, b1] = [data[4], data[5], data[6]];
  // 红色被推到 ~120 度（绿），绿色原封不动
  assert.ok(g0 > 100, `红色该被推到绿：${r0},${g0},${b0}`);
  near([r1, g1, b1], [30, 200, 60], 0);
});

test("shiftBand 放过中性灰（饱和度太低不硬挪）", () => {
  const data = solid(128, 128, 128);
  shiftBand(data, { center: 0, range: 180, shift: 120, feather: 0 });
  near([...data.slice(0, 3)], [128, 128, 128], 0);
});

test("shiftBand 的 feather 让边界渐变，不是一刀切", () => {
  const hard = new Uint8ClampedArray([255, 200, 0, 255]); // 色相约 47 度
  const soft = new Uint8ClampedArray([255, 200, 0, 255]);
  shiftBand(hard, { center: 0, range: 40, shift: 100, feather: 0 });
  shiftBand(soft, { center: 0, range: 40, shift: 100, feather: 40 });
  // 47 度在 range 外：hard 完全不动；soft 落进羽化带，会被挪一部分
  near([...hard.slice(0, 3)], [255, 200, 0], 0);
  assert.notDeepEqual([...soft], [255, 200, 0, 255]);
});

test("shiftBand 跳过全透明像素", () => {
  const data = new Uint8ClampedArray([255, 0, 0, 0]);
  shiftBand(data, { center: 0, range: 60, shift: 120, feather: 0 });
  near([...data], [255, 0, 0, 0], 0);
});

test("shiftBand 参数不成器时返回 false", () => {
  const data = solid(255, 0, 0);
  assert.equal(shiftBand(data, null), false);
  assert.equal(shiftBand(data, { center: 0, range: 0, shift: 120 }), false);
  assert.equal(shiftBand(data, { center: 0, range: 30, shift: 0 }), false);
});

test("applyHue 两步都跑；尺寸非法直接 false", () => {
  const data = new Uint8ClampedArray([255, 0, 0, 255]);
  assert.equal(
    applyHue(data, 1, 1, { rotate: 0, band: { center: 0, range: 40, shift: 90, feather: 0 } }),
    true,
  );
  assert.equal(applyHue(data, 0, 1, { rotate: 90 }), false);
  assert.equal(applyHue(null, 1, 1, { rotate: 90 }), false);
});

test("isIdentity 认得部分设置", () => {
  assert.equal(isIdentity({ rotate: 0, band: null }), true);
  assert.equal(isIdentity({ rotate: 12, band: null }), false);
  assert.equal(isIdentity({ rotate: 0, band: { center: 0, range: 0, shift: 90 } }), true);
  assert.equal(isIdentity({ rotate: 0, band: { center: 0, range: 30, shift: 90 } }), false);
  assert.equal(isIdentity(null), true);
});

test("MAX_ROTATE 是 180（过半圈等于反向转）", () => {
  assert.equal(MAX_ROTATE, 180);
});
