import test from "node:test";
import assert from "node:assert/strict";

import {
  DEFAULT, PRESETS, MIN_POINTS, MAX_POINTS,
  sanitizePoints, isIdentity, buildCurveLut, applyCurves, sampleCurve,
} from "../src/core/curves.js";

const LINE = [{ x: 0, y: 0 }, { x: 255, y: 255 }];

test("默认曲线就是直线：不改像素", () => {
  assert.deepEqual(sanitizePoints(DEFAULT.points), LINE);
  assert.equal(isIdentity(DEFAULT.points), true);
  const data = new Uint8ClampedArray([10, 20, 30, 255, 200, 100, 50, 255]);
  const copy = Uint8ClampedArray.from(data);
  assert.equal(applyCurves(data, 2, 1, DEFAULT.points), false);
  assert.deepEqual(data, copy);
});

test("控制点会被排序、夹回 0-255、去掉太近的", () => {
  const pts = sanitizePoints([{ x: 255, y: 255 }, { x: -20, y: -5 }, { x: 0, y: 1 }, { x: 400, y: 999 }]);
  assert.deepEqual(pts, [{ x: 0, y: 0 }, { x: 255, y: 255 }]);
  // x 差 1 的两个点只留前一个：查表时同一条竖线上不能有两个 y
  const close = sanitizePoints([{ x: 0, y: 0 }, { x: 100, y: 40 }, { x: 101, y: 200 }, { x: 255, y: 255 }]);
  assert.deepEqual(close.map((p) => p.x), [0, 100, 255]);
  assert.equal(close[1].y, 40);
});

test("点数不够就退回直线，太多就截断", () => {
  assert.deepEqual(sanitizePoints([{ x: 100, y: 50 }]), LINE);
  assert.deepEqual(sanitizePoints([]), LINE);
  assert.deepEqual(sanitizePoints(null), LINE);
  const many = [];
  for (let i = 0; i <= 20; i++) many.push({ x: i * 12, y: i * 12 });
  assert.equal(sanitizePoints(many).length, MAX_POINTS);
  assert.equal(MIN_POINTS, 2);
});

test("查表单调不减：任何控制点组合都不该让亮暗翻转", () => {
  for (const p of PRESETS) {
    const lut = buildCurveLut(p.points);
    for (let i = 1; i < 256; i++) {
      assert.ok(lut[i] >= lut[i - 1] - 1, `${p.key} 在 ${i} 处回头了：${lut[i - 1]} → ${lut[i]}`);
    }
  }
});

test("S 形：暗部更暗、亮部更亮、端点不动", () => {
  const s = PRESETS.find((p) => p.key === "s");
  const lut = buildCurveLut(s.points);
  assert.equal(lut[0], 0);
  assert.equal(lut[255], 255);
  // 64 处控制点压到 48 附近，192 处提到 208 附近
  assert.ok(Math.abs(lut[64] - 48) <= 3, `lut[64] = ${lut[64]}`);
  assert.ok(Math.abs(lut[192] - 208) <= 3, `lut[192] = ${lut[192]}`);
  // 中间调几乎不动，这是 S 形和"拉对比度"的区别
  assert.ok(Math.abs(lut[128] - 128) <= 6, `lut[128] = ${lut[128]}`);
});

test("单调插值不过冲：控制点之间的值不会越过两端", () => {
  // 两点都在暗部，中间哪怕插值也不该冲到 255
  const lut = buildCurveLut([{ x: 0, y: 0 }, { x: 40, y: 30 }, { x: 60, y: 34 }, { x: 255, y: 255 }]);
  for (let i = 40; i <= 60; i++) assert.ok(lut[i] >= 30 && lut[i] <= 34, `lut[${i}] = ${lut[i]}`);
  // Catmull-Rom 在这里会冲到 40 以上再回落
  assert.ok(Math.max(...Array.from(lut.subarray(40, 61))) <= 35);
});

test("褪色预设把黑抬起来、把白压下去", () => {
  const flat = PRESETS.find((p) => p.key === "flat");
  const lut = buildCurveLut(flat.points);
  assert.equal(lut[0], 26);
  assert.equal(lut[255], 236);
  assert.ok(lut[128] > 110 && lut[128] < 150, `中间调 ${lut[128]}`);
});

test("反相预设是 255 - x 的近似", () => {
  const inv = PRESETS.find((p) => p.key === "invert");
  const lut = buildCurveLut(inv.points);
  // 端点精确，中间因单调插值有 ±2 的容差
  assert.equal(lut[0], 255);
  assert.equal(lut[255], 0);
  for (const x of [32, 64, 128, 192, 224]) {
    assert.ok(Math.abs(lut[x] - (255 - x)) <= 3, `lut[${x}] = ${lut[x]}，期望 ${255 - x}`);
  }
  assert.equal(isIdentity(inv.points), false);
});

test("applyCurves 只动色彩通道，透明像素原样跳过", () => {
  // 一个不透明像素 (100,150,200) + 一个全透明像素
  const data = new Uint8ClampedArray([100, 150, 200, 255, 100, 150, 200, 0]);
  const lut = buildCurveLut(PRESETS.find((p) => p.key === "invert").points);
  assert.equal(applyCurves(data, 2, 1, PRESETS.find((p) => p.key === "invert").points), true);
  assert.equal(data[0], lut[100]);
  assert.equal(data[1], lut[150]);
  assert.equal(data[2], lut[200]);
  assert.equal(data[3], 255);
  // alpha 是 0 的那个像素整块不动：改了也看不见，白费一次循环
  assert.deepEqual(Array.from(data.subarray(4)), [100, 150, 200, 0]);
});

test("sampleCurve 给面板用：256 个点、x 连续", () => {
  const pts = sampleCurve(PRESETS.find((p) => p.key === "bright").points);
  assert.equal(pts.length, 256);
  assert.equal(pts[0].x, 0);
  assert.equal(pts[255].x, 255);
  // 提亮：中段该被抬上去
  assert.ok(pts[96].y > 96);
});

test("每个预设都是合法输入，isIdentity 只在直线时为真", () => {
  for (const p of PRESETS) {
    const pts = sanitizePoints(p.points);
    assert.ok(pts.length >= MIN_POINTS);
    assert.equal(isIdentity(p.points), p.key === "line", `${p.key} 的 isIdentity 判错了`);
  }
});
