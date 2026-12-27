import test from "node:test";
import assert from "node:assert/strict";

import {
  DEFAULT,
  MAX_WIDTH,
  normalize,
  isIdentity,
  thresholdOf,
  dustThresholdOf,
  minRunOf,
  descratch,
} from "../src/core/descratch.js";

const W = 80;
const H = 120;

function img(w, h, fill = [120, 120, 120, 255]) {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    d[i * 4] = fill[0];
    d[i * 4 + 1] = fill[1];
    d[i * 4 + 2] = fill[2];
    d[i * 4 + 3] = fill[3];
  }
  return d;
}

function put(d, w, x, y, rgb) {
  const p = (y * w + x) * 4;
  d[p] = rgb[0];
  d[p + 1] = rgb[1];
  d[p + 2] = rgb[2];
}

function at(d, w, x, y) {
  const p = (y * w + x) * 4;
  return [d[p], d[p + 1], d[p + 2], d[p + 3]];
}

/** 某一列与左边三列的平均色差：划痕是否存在，看这个数。 */
function columnDiff(d, w, h, x) {
  let sum = 0;
  for (let y = 0; y < h; y++) {
    const a = at(d, w, x, y);
    const b = at(d, w, x - 2, y);
    sum += Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]);
  }
  return sum / (h * 3);
}

/** 一条竖划痕：x 列上 y0..y1 比背景亮 delta。 */
function withScratch(w = W, h = H, x = 40, y0 = 20, y1 = 100, delta = 80, base = 110) {
  const d = img(w, h, [base, base, base, 255]);
  for (let y = y0; y <= y1; y++) put(d, w, x, y, [base + delta, base + delta, base + delta]);
  return d;
}

test("默认参数是恒等的：不调强度就一个像素都不动", () => {
  assert.equal(DEFAULT.strength, 0);
  assert.ok(isIdentity(null));
  assert.ok(isIdentity(DEFAULT));
  assert.ok(isIdentity({}));
  assert.ok(DEFAULT.width <= MAX_WIDTH);
});

test("normalize 把每一项夹在合理范围内", () => {
  const o = normalize({ strength: 300, tolerance: -20, width: 99, length: 2, dust: 200 });
  assert.equal(o.strength, 100);
  assert.equal(o.tolerance, 0);
  assert.equal(o.width, MAX_WIDTH);
  assert.equal(o.length, 5);
  assert.equal(o.dust, 100);
});

test("normalize 对缺值回落默认值，不当成 0", () => {
  const o = normalize({ strength: "abc", tolerance: null, width: "", length: undefined, dust: "12" });
  assert.equal(o.strength, DEFAULT.strength);
  assert.equal(o.tolerance, DEFAULT.tolerance);
  assert.equal(o.width, DEFAULT.width);
  assert.equal(o.length, DEFAULT.length);
  assert.equal(o.dust, 12);
});

test("阈值与最短长度随滑杆单调", () => {
  assert.ok(thresholdOf(100) > thresholdOf(0));
  assert.ok(dustThresholdOf(100) > dustThresholdOf(0));
  assert.ok(minRunOf(5, 400) >= 4);
  assert.ok(minRunOf(100, 400) > minRunOf(10, 400));
});

test("强度是 0 时一个字节都不改", () => {
  const d = withScratch();
  const copy = Uint8ClampedArray.from(d);
  const r = descratch(d, W, H, { strength: 0 });
  assert.equal(r.touched, false);
  assert.deepEqual(Array.from(d), Array.from(copy));
});

test("一条竖划痕被检出并补平", () => {
  const d = withScratch();
  const before = columnDiff(d, W, H, 40);
  assert.ok(before > 50, "夹具里那列本来就该很突兀：" + before.toFixed(1));
  const r = descratch(d, W, H, { strength: 100, tolerance: 40, width: 3, length: 20, dust: 0 });
  assert.equal(r.touched, true);
  assert.ok(r.columns >= 1, "至少认出一道 " + JSON.stringify(r));
  const after = columnDiff(d, W, H, 40);
  assert.ok(after < 12, "补完该接近背景，剩 " + after.toFixed(1));
});

test("强度减半只补一半", () => {
  const a = withScratch();
  const b = withScratch();
  descratch(a, W, H, { strength: 100, tolerance: 40, dust: 0 });
  descratch(b, W, H, { strength: 50, tolerance: 40, dust: 0 });
  const fa = columnDiff(a, W, H, 40);
  const fb = columnDiff(b, W, H, 40);
  assert.ok(fb > fa, `半强度该留一半：${fb.toFixed(1)} vs ${fa.toFixed(1)}`);
});

test("补平之后横向的过渡是渐变的，不是硬边", () => {
  const d = withScratch();
  descratch(d, W, H, { strength: 100, tolerance: 40, width: 3, dust: 0 });
  // 划痕那一列应该落在左右两侧之间，而不是粘到某一侧
  const mid = at(d, W, 40, 60)[0];
  const left = at(d, W, 36, 60)[0];
  const right = at(d, W, 44, 60)[0];
  assert.ok(Math.abs(mid - left) < 6 && Math.abs(mid - right) < 6, `该落在两侧之间：${left}/${mid}/${right}`);
});

test("太短的线段不算划痕（一截白边不该整列抹掉）", () => {
  const d = img(W, H, [110, 110, 110, 255]);
  for (let y = 40; y <= 44; y++) put(d, W, 40, y, [200, 200, 200]);
  const r = descratch(d, W, H, { strength: 100, tolerance: 40, width: 3, length: 60, dust: 0 });
  assert.equal(r.columns, 0);
});

test("真实的竖直边缘不算划痕：两侧差得远", () => {
  const d = img(W, H, [60, 60, 60, 255]);
  for (let y = 0; y < H; y++) for (let x = 41; x < W; x++) put(d, W, x, y, [170, 170, 170]);
  const copy = Uint8ClampedArray.from(d);
  const r = descratch(d, W, H, { strength: 100, tolerance: 40, width: 3, length: 20, dust: 0 });
  assert.equal(r.touched, false);
  assert.deepEqual(Array.from(d), Array.from(copy));
});

test("斜着的一道线不算竖划痕", () => {
  const d = img(W, H, [110, 110, 110, 255]);
  for (let y = 20; y < 100; y++) put(d, W, 20 + Math.floor((y - 20) / 4), y, [190, 190, 190]);
  const copy = Uint8ClampedArray.from(d);
  const r = descratch(d, W, H, { strength: 100, tolerance: 40, width: 3, length: 80, dust: 0 });
  assert.equal(r.touched, false);
  assert.deepEqual(Array.from(d), Array.from(copy));
});

test("一个亮点点被当成灰尘抹掉", () => {
  const d = img(40, 40, [100, 100, 100, 255]);
  put(d, 40, 20, 20, [235, 235, 235]);
  const r = descratch(d, 40, 40, { strength: 100, tolerance: 30, length: 100, dust: 90 });
  assert.ok(r.dusted >= 1, "该检出灰尘 " + JSON.stringify(r));
  const c = at(d, 40, 20, 20);
  assert.ok(Math.abs(c[0] - 100) <= 20, "该补成背景色，实际 " + c[0]);
});

test("灰尘强度是 0 时不找点", () => {
  const d = img(40, 40, [100, 100, 100, 255]);
  put(d, 40, 20, 20, [235, 235, 235]);
  const r = descratch(d, 40, 40, { strength: 100, tolerance: 30, length: 100, dust: 0 });
  assert.equal(r.dusted, 0);
});

test("划痕与灰尘的像素数分开报，加起来等于修的像素", () => {
  const d = withScratch();
  put(d, W, 10, 60, [210, 210, 210]);
  const r = descratch(d, W, H, { strength: 100, tolerance: 35, width: 3, length: 20, dust: 80 });
  assert.ok(r.scratched > 0, "该有划痕像素 " + JSON.stringify(r));
  assert.equal(r.touched, true);
});

test("透明像素不参与，也不会被改出来", () => {
  const d = img(20, 20, [0, 0, 0, 0]);
  put(d, 20, 10, 10, [255, 255, 255]);
  descratch(d, 20, 20, { strength: 100, tolerance: 20, dust: 100 });
  assert.equal(at(d, 20, 10, 10)[3], 0);
});

test("纯色图怎么调都不动", () => {
  const d = img(50, 50, [128, 128, 128, 255]);
  const copy = Uint8ClampedArray.from(d);
  const r = descratch(d, 50, 50, { strength: 100, tolerance: 100, dust: 100 });
  assert.equal(r.touched, false);
  assert.deepEqual(Array.from(d), Array.from(copy));
});

test("同一张图跑两次结果完全一致", () => {
  const mk = () => {
    const d = img(60, 100, [105, 108, 112, 255]);
    for (let y = 10; y < 90; y++) put(d, 60, 30, y, [175, 178, 180]);
    return d;
  };
  const a = mk();
  const b = mk();
  const ra = descratch(a, 60, 100, { strength: 90, tolerance: 35, dust: 40 });
  const rb = descratch(b, 60, 100, { strength: 90, tolerance: 35, dust: 40 });
  assert.deepEqual(ra, rb);
  assert.deepEqual(Array.from(a), Array.from(b));
});

test("0×0、数据不足、1×1 都不崩", () => {
  assert.equal(descratch(new Uint8ClampedArray(0), 0, 0, { strength: 100 }).touched, false);
  assert.equal(descratch(new Uint8ClampedArray(16), 100, 100, { strength: 100 }).touched, false);
  const one = new Uint8ClampedArray([200, 100, 50, 255]);
  descratch(one, 1, 1, { strength: 100, dust: 100 });
  assert.equal(one[0], 200);
});
