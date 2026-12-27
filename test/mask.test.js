import test from "node:test";
import assert from "node:assert/strict";

import {
  DEFAULT,
  MAX_STROKES,
  MIN_RADIUS,
  MAX_RADIUS,
  clampStroke,
  normalize,
  isIdentity,
  rasterizeMask,
  blendMask,
  maskCoverage,
} from "../src/core/mask.js";

const dot = (x, y, r = 0.1, feather = 0) => ({ x0: x, y0: y, x1: x, y1: y, r, feather });
const at = (bytes, w, x, y) => bytes[y * w + x];

test("空蒙版是恒等", () => {
  assert.equal(isIdentity(DEFAULT), true);
  assert.equal(isIdentity(undefined), true);
  assert.equal(isIdentity({ strokes: [] }), true);
  assert.equal(isIdentity({ strokes: [dot(0.5, 0.5)] }), false);
});

test("参数被夹回范围，坏字段回落到默认", () => {
  const s = clampStroke({ x0: -9, y0: 9, x1: 3, y1: null, r: 99, feather: -3, erase: 1 });
  assert.equal(s.x0, -0.5);
  assert.equal(s.y0, 1.5);
  assert.equal(s.x1, 1.5);
  assert.equal(s.y1, s.y0);
  assert.equal(s.r, MAX_RADIUS);
  assert.equal(s.feather, 0);
  assert.equal(s.erase, true);
  assert.equal(clampStroke(null), null);
  assert.equal(clampStroke("x"), null);
  assert.equal(clampStroke({ r: 0 }).r, MIN_RADIUS);
});

test("normalize 丢掉坏笔画并保留顺序", () => {
  const m = normalize({ strokes: [dot(0.1, 0.1), null, dot(0.9, 0.9), 42], invert: 1 });
  assert.equal(m.strokes.length, 2);
  assert.equal(m.invert, true);
  assert.equal(m.strokes[0].x0, 0.1);
  assert.equal(m.strokes[1].x0, 0.9);
  assert.deepEqual(normalize(undefined), DEFAULT);
});

test("笔画数量有上限，超出丢最早的", () => {
  const many = Array.from({ length: MAX_STROKES + 5 }, (_, i) => dot((i % 10) / 10, 0.5, 0.01));
  const m = normalize({ strokes: many });
  assert.equal(m.strokes.length, MAX_STROKES);
  assert.equal(m.strokes.at(-1).x0, many.at(-1).x0);
});

test("没有笔画时遮罩全 0", () => {
  const bytes = rasterizeMask(DEFAULT, 20, 10);
  assert.equal(bytes.length, 200);
  assert.equal(bytes.every((v) => v === 0), true);
});

test("点一下就是一块实心圆，边缘外是 0", () => {
  const w = 100;
  const h = 100;
  const bytes = rasterizeMask({ strokes: [dot(0.5, 0.5, 0.1, 0)] }, w, h);
  // 半径 0.1 短边 = 10px，中心 49.5/49.5 附近满值
  assert.equal(at(bytes, w, 50, 50), 255);
  assert.equal(at(bytes, w, 45, 50), 255);
  // 离中心 15px 之外应该干净
  assert.equal(at(bytes, w, 65, 50), 0);
  assert.equal(at(bytes, w, 50, 65), 0);
});

test("半径按短边换算：同样是 0.2，宽图与方图画出的物理大小一致", () => {
  const wide = rasterizeMask({ strokes: [dot(0.5, 0.5, 0.2, 0)] }, 400, 100);
  const square = rasterizeMask({ strokes: [dot(0.5, 0.5, 0.2, 0)] }, 100, 100);
  const count = (bytes) => bytes.reduce((n, v) => n + (v > 128 ? 1 : 0), 0);
  // 宽图短边是 100，方图短边也是 100 → 覆盖像素数应该一样
  assert.equal(count(wide), count(square));
});

test("羽化让边缘出现中间值，硬边没有", () => {
  const hard = rasterizeMask({ strokes: [dot(0.5, 0.5, 0.1, 0)] }, 60, 60);
  const soft = rasterizeMask({ strokes: [dot(0.5, 0.5, 0.1, 0.8)] }, 60, 60);
  const mids = (bytes) => bytes.filter((v) => v > 10 && v < 245).length;
  assert.equal(mids(hard), 0);
  assert.ok(mids(soft) > 50, `羽化边缘应有中间值，实测 ${mids(soft)}`);
});

test("拖一条线，两端都实、中间也实", () => {
  const w = 80;
  const h = 20;
  const bytes = rasterizeMask({ strokes: [{ x0: 0.1, y0: 0.5, x1: 0.9, y1: 0.5, r: 0.2, feather: 0 }] }, w, h);
  assert.equal(at(bytes, w, 8, 10), 255);
  assert.equal(at(bytes, w, 40, 10), 255);
  assert.equal(at(bytes, w, 71, 10), 255);
  assert.equal(at(bytes, w, 40, 1), 0);
});

test("擦除只挖掉已画的部分，不会把整块变白", () => {
  const w = 40;
  const h = 40;
  const paint = rasterizeMask({ strokes: [dot(0.5, 0.5, 0.3, 0)] }, w, h);
  const erased = rasterizeMask({ strokes: [dot(0.5, 0.5, 0.3, 0), { x0: 0.5, y0: 0.5, x1: 0.5, y1: 0.5, r: 0.05, feather: 0, erase: true }] }, w, h);
  assert.equal(at(paint, w, 20, 20), 255);
  assert.equal(at(erased, w, 20, 20), 0);
  // 挖洞之外的环还在
  assert.equal(at(erased, w, 20, 30), 255);
});

test("反相把没画的地方变成 255", () => {
  const w = 30;
  const h = 30;
  const bytes = rasterizeMask({ strokes: [dot(0.5, 0.5, 0.1, 0)], invert: true }, w, h);
  assert.equal(at(bytes, w, 15, 15), 0);
  assert.equal(at(bytes, w, 0, 0), 255);
});

test("blendMask 按遮罩混合，255 保留效果、0 回原样", () => {
  const plain = new Uint8ClampedArray([10, 10, 10, 255, 10, 10, 10, 255, 10, 10, 10, 255]);
  const effected = new Uint8ClampedArray([200, 100, 50, 255, 200, 100, 50, 255, 200, 100, 50, 255]);
  const soft = blendMask(effected, plain, new Uint8Array([255, 0, 128]));
  assert.equal(soft, 1);
  assert.deepEqual([...effected.slice(0, 3)], [200, 100, 50]);
  assert.deepEqual([...effected.slice(4, 7)], [10, 10, 10]);
  // 128/255 ≈ 0.502 → 10 + (200-10)*0.502 ≈ 105
  assert.ok(Math.abs(effected[8] - 105) <= 1, `实测 ${effected[8]}`);
});

test("blendMask 不动 alpha", () => {
  const plain = new Uint8ClampedArray([10, 10, 10, 200]);
  const effected = new Uint8ClampedArray([200, 100, 50, 200]);
  blendMask(effected, plain, new Uint8Array([0]));
  assert.equal(effected[3], 200);
});

test("maskCoverage 数的是盖住的面积", () => {
  assert.equal(maskCoverage(new Uint8Array(0)), 0);
  assert.equal(maskCoverage(new Uint8Array([0, 0, 255, 255])), 0.5);
  // 低于 8 的算没盖住（羽化最外圈的噪声不该算进面积）
  assert.equal(maskCoverage(new Uint8Array([4, 8, 0, 0])), 0.25);
});

test("1×1 与空尺寸不崩", () => {
  const bytes = rasterizeMask({ strokes: [dot(0.5, 0.5, 0.5, 1)] }, 1, 1);
  assert.equal(bytes.length, 1);
  assert.equal(bytes[0] > 0, true);
  // 尺寸至少按 1×1 处理，不返回空数组（下游按长度算行宽，0 会除零）
  assert.equal(rasterizeMask(DEFAULT, 0, 0).length, 1);
});
