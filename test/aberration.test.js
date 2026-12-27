import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT,
  MAX_AMOUNT,
  MAX_SHIFT,
  PRESETS,
  normalize,
  isIdentity,
  presetOf,
  ratioOf,
  chromaticAberration,
} from "../src/core/aberration.js";

/** 黑底 + 一条竖白线，线离开中心越远越容易看出错位。 */
function makeLine(w, h, lx) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const on = x === lx;
      data[i] = on ? 255 : 0;
      data[i + 1] = on ? 255 : 0;
      data[i + 2] = on ? 255 : 0;
      data[i + 3] = 255;
    }
  }
  return data;
}

function pixel(data, w, x, y) {
  const i = (y * w + x) * 4;
  return [data[i], data[i + 1], data[i + 2], data[i + 3]];
}

test("aberration: 默认不动像素", () => {
  const data = makeLine(200, 40, 20);
  const copy = new Uint8ClampedArray(data);
  const r = chromaticAberration(data, 200, 40, DEFAULT);
  assert.equal(r.touched, false);
  assert.deepEqual(Array.from(data), Array.from(copy));
});

test("aberration: 没传参数也不动像素", () => {
  const data = makeLine(200, 40, 20);
  const copy = new Uint8ClampedArray(data);
  assert.equal(chromaticAberration(data, 200, 40, undefined).touched, false);
  assert.deepEqual(Array.from(data), Array.from(copy));
});

test("aberration: 强度夹在 ±MAX_AMOUNT 并取整", () => {
  assert.equal(normalize({ amount: 500 }).amount, MAX_AMOUNT);
  assert.equal(normalize({ amount: -500 }).amount, -MAX_AMOUNT);
  assert.equal(normalize({ amount: 12.6 }).amount, 13);
  assert.equal(normalize({ amount: -12.6 }).amount, -13);
});

test("aberration: 缺字段与坏值回落 0", () => {
  assert.equal(normalize({}).amount, 0);
  assert.equal(normalize(null).amount, 0);
  assert.equal(normalize({ amount: null }).amount, 0);
  assert.equal(normalize({ amount: "" }).amount, 0);
  assert.equal(normalize({ amount: undefined }).amount, 0);
  assert.equal(normalize({ amount: "abc" }).amount, 0);
});

test("aberration: isIdentity 只认 0", () => {
  assert.equal(isIdentity(DEFAULT), true);
  assert.equal(isIdentity({ amount: 0.4 }), true, "0.4 四舍五入到 0");
  assert.equal(isIdentity({ amount: 1 }), false);
  assert.equal(isIdentity({ amount: -1 }), false);
});

test("aberration: 预设都合法，除「不加不修」外都真的改像素", () => {
  const data = makeLine(200, 40, 20);
  for (const p of PRESETS) {
    const copy = new Uint8ClampedArray(data);
    const o = normalize(p);
    assert.ok(Math.abs(o.amount) <= MAX_AMOUNT);
    const r = chromaticAberration(copy, 200, 40, p);
    if (p.key === "off") {
      assert.equal(r.touched, false);
      assert.deepEqual(Array.from(copy), Array.from(data));
    } else {
      assert.equal(r.touched, true, p.key);
      assert.notDeepEqual(Array.from(copy), Array.from(data), p.key);
    }
  }
});

test("aberration: 预设是副本，改了不影响下一次", () => {
  const a = presetOf("visible");
  a.amount = 0;
  assert.equal(presetOf("visible").amount, 35);
});

test("aberration: 未知预设键退回默认", () => {
  assert.deepEqual(presetOf("nope"), { ...DEFAULT });
  assert.deepEqual(presetOf(undefined), { ...DEFAULT });
});

test("aberration: ratioOf 把强度换成正负偏差", () => {
  assert.equal(ratioOf({ amount: 0 }), 0);
  assert.equal(ratioOf({ amount: MAX_AMOUNT }), MAX_SHIFT);
  assert.equal(ratioOf({ amount: -MAX_AMOUNT }), -MAX_SHIFT);
  assert.equal(ratioOf({ amount: 50 }), MAX_SHIFT / 2);
});

test("aberration: 绿通道一个像素都不动", () => {
  const w = 200;
  const data = makeLine(w, 40, 20);
  // 先给绿通道铺上与众不同的值，再跑，跑完必须一模一样
  for (let i = 0; i < data.length; i += 4) data[i + 1] = (i / 4) % 256;
  const green = [];
  for (let i = 0; i < data.length; i += 4) green.push(data[i + 1]);
  chromaticAberration(data, w, 40, { amount: 70 });
  const after = [];
  for (let i = 0; i < data.length; i += 4) after.push(data[i + 1]);
  assert.deepEqual(after, green);
});

test("aberration: 中心列不动（半径 0 处没有错位）", () => {
  const w = 201; // 中心正好是第 100 列
  const data = makeLine(w, 21, 100);
  const before = pixel(data, w, 100, 10);
  chromaticAberration(data, w, 21, { amount: 100 });
  assert.deepEqual(pixel(data, w, 100, 10), before);
});

test("aberration: 正向让红线往外、蓝线往里", () => {
  const w = 200;
  const h = 41;
  const data = makeLine(w, h, 20);
  chromaticAberration(data, w, h, { amount: MAX_AMOUNT });
  // 中心 cx=99.5；线在 20（dx=-79.5）；k=0.05 → 红落在 99.5-79.5*1.05≈16，蓝落在 99.5-79.5*0.95≈24
  const redSide = pixel(data, w, 16, 20);
  const blueSide = pixel(data, w, 24, 20);
  assert.ok(redSide[0] > 200, `x=16 该偏红，实际 ${redSide}`);
  assert.ok(redSide[2] < 60, `x=16 红通道不该有蓝，实际 ${redSide}`);
  assert.ok(blueSide[2] > 200, `x=24 该偏蓝，实际 ${blueSide}`);
  assert.ok(blueSide[0] < 60, `x=24 蓝通道不该有红，实际 ${blueSide}`);
});

test("aberration: 负向把红蓝换个方向", () => {
  const w = 200;
  const h = 41;
  const data = makeLine(w, h, 20);
  chromaticAberration(data, w, h, { amount: -MAX_AMOUNT });
  const near = pixel(data, w, 16, 20);
  const far = pixel(data, w, 24, 20);
  assert.ok(near[2] > 200, `负向时 x=16 该偏蓝，实际 ${near}`);
  assert.ok(far[0] > 200, `负向时 x=24 该偏红，实际 ${far}`);
});

test("aberration: 纯色图不出彩边（没有边可错位）", () => {
  const w = 64;
  const h = 64;
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = 120;
    data[i + 1] = 130;
    data[i + 2] = 140;
    data[i + 3] = 255;
  }
  chromaticAberration(data, w, h, { amount: 100 });
  for (let i = 0; i < data.length; i += 4) {
    assert.ok(Math.abs(data[i] - 120) <= 1, `红 ${data[i]}`);
    assert.ok(Math.abs(data[i + 2] - 140) <= 1, `蓝 ${data[i + 2]}`);
  }
});

test("aberration: 透明像素原样不动", () => {
  const w = 80;
  const h = 40;
  const data = makeLine(w, h, 8);
  for (let i = 0; i < data.length; i += 4) data[i + 3] = 0;
  const copy = new Uint8ClampedArray(data);
  chromaticAberration(data, w, h, { amount: 100 });
  // 全透明时一个像素都不该被重采样（RGB 保持原值，只是 alpha 是 0）
  assert.deepEqual(Array.from(data), Array.from(copy));
});

test("aberration: alpha 一律不改", () => {
  const w = 120;
  const h = 30;
  const data = makeLine(w, h, 15);
  for (let i = 0; i < data.length; i += 4) data[i + 3] = 200;
  chromaticAberration(data, w, h, { amount: 80 });
  for (let i = 0; i < data.length; i += 4) assert.equal(data[i + 3], 200);
});

test("aberration: 同参数两次结果一致", () => {
  const a = makeLine(160, 30, 12);
  const b = makeLine(160, 30, 12);
  chromaticAberration(a, 160, 30, { amount: 45 });
  chromaticAberration(b, 160, 30, { amount: 45 });
  assert.deepEqual(Array.from(a), Array.from(b));
});

test("aberration: 强度越大边缘偏色越明显", () => {
  const measure = (amount) => {
    const w = 200;
    const h = 41;
    const data = makeLine(w, h, 20);
    chromaticAberration(data, w, h, { amount });
    // 数「红蓝通道差得明显」的像素
    let n = 0;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] && Math.abs(data[i] - data[i + 2]) > 40) n++;
    }
    return n;
  };
  assert.equal(measure(0), 0);
  assert.ok(measure(30) > 0);
  assert.ok(measure(90) >= measure(30));
});

test("aberration: 1×1 与空缓冲不崩", () => {
  const one = new Uint8ClampedArray([10, 20, 30, 255]);
  const r = chromaticAberration(one, 1, 1, { amount: 100 });
  assert.equal(r.touched, true);
  assert.deepEqual(Array.from(one), [10, 20, 30, 255]);
  assert.equal(chromaticAberration(new Uint8ClampedArray(0), 0, 0, { amount: 50 }).touched, false);
});

test("aberration: 返回实际用到的偏差", () => {
  const data = makeLine(60, 20, 10);
  const r = chromaticAberration(data, 60, 20, { amount: 50 });
  assert.equal(r.touched, true);
  assert.ok(Math.abs(r.k - MAX_SHIFT / 2) < 1e-9);
});
