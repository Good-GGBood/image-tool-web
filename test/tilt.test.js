import test from "node:test";
import assert from "node:assert/strict";

import { DEFAULT, MAX_BLUR, PRESETS, applyTilt, isIdentity, normalize, zoneAt } from "../src/core/tilt.js";

// 左半黑右半白：用来量"边缘还是不是硬的"
function split(w, h, alpha = 255) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const v = x < w / 2 ? 0 : 255;
      data[i] = v;
      data[i + 1] = v;
      data[i + 2] = v;
      data[i + 3] = alpha;
    }
  }
  return data;
}

// 一整行里从黑到白的过渡宽度：0 表示硬边
function edgeWidth(data, width, row) {
  let first = -1;
  let last = -1;
  for (let x = 0; x < width; x++) {
    const v = data[(row * width + x) * 4];
    if (v > 8 && first < 0) first = x;
    if (v < 247) last = x;
  }
  return Math.max(0, last - first + 1);
}

test("默认参数是恒等，什么都不动", () => {
  assert.equal(isIdentity(DEFAULT), true);
  const data = split(32, 32);
  const before = [...data];
  assert.equal(applyTilt(data, 32, 32, DEFAULT), false);
  assert.deepEqual([...data], before);
});

test("焦点带正中是清晰的，外侧是虚的", () => {
  const w = 40;
  const h = 40;
  const opts = { amount: 8, focus: 0.15, feather: 0.2, angle: 0 };
  assert.equal(zoneAt(w / 2, h / 2, w, h, opts), 0);
  // 上下两条边的中点是离横带最远的地方
  assert.ok(zoneAt(w / 2, 0, w, h, opts) > 0.99);
  assert.ok(zoneAt(w / 2, h - 1, w, h, opts) > 0.99);
});

test("焦点带里像素一个字节都不动，带外被糊开", () => {
  const w = 64;
  const h = 64;
  const base = split(w, h);
  const data = new Uint8ClampedArray(base);
  applyTilt(data, w, h, { amount: 10, focus: 0.1, feather: 0.2, angle: 0 });
  // 中线那一行在焦点带里，边缘应该还是硬的
  assert.equal(edgeWidth(data, w, 32), 0);
  // 最上面一行已经虚了
  assert.ok(edgeWidth(data, w, 0) > 6);
  // 中心列的中点也应当原样
  assert.equal(data[(32 * w + 20) * 4], base[(32 * w + 20) * 4]);
});

test("角度 90 把横带变成竖带", () => {
  const w = 60;
  const h = 40;
  const opts = { amount: 8, focus: 0.1, feather: 0.2, angle: 90 };
  // 竖带：左右两边虚，上下不虚
  assert.equal(zoneAt(w / 2, h / 2, w, h, opts), 0);
  assert.ok(zoneAt(0, h / 2, w, h, opts) > 0.9);
  assert.ok(zoneAt(w / 2, 0, w, h, opts) < 0.5);
});

test("角度只用到 0-180：190° 和 10° 是同一条带子", () => {
  assert.equal(normalize({ angle: 190 }).angle, 10);
  assert.equal(normalize({ angle: -20 }).angle, 160);
  const a = normalize({ angle: 10 });
  const b = normalize({ angle: 190 });
  assert.deepEqual(a, b);
});

test("过渡区是平滑的，相邻两行的系数不会跳变", () => {
  const w = 100;
  const h = 100;
  let prev = zoneAt(w / 2, 0, w, h, { focus: 0.2, feather: 0.6, angle: 0 });
  let maxJump = 0;
  for (let y = 1; y < h; y++) {
    const v = zoneAt(w / 2, y, w, h, { focus: 0.2, feather: 0.6, angle: 0 });
    maxJump = Math.max(maxJump, Math.abs(v - prev));
    prev = v;
  }
  // 线性过渡每行走 1/(半高×过渡宽) ≈ 0.033，smoothstep 最陡处 1.5 倍 ≈ 0.05；
  // 硬切换会是 1。留一点余量。
  const linear = 1 / ((h / 2) * 0.6);
  assert.ok(maxJump < linear * 1.6, `maxJump=${maxJump} linear=${linear}`);
});

test("焦点带越宽，清晰的面积越大", () => {
  const w = 80;
  const h = 80;
  const narrow = [];
  const wide = [];
  for (let y = 0; y < h; y++) {
    narrow.push(zoneAt(w / 2, y, w, h, { focus: 0.1, feather: 0.2, angle: 0 }));
    wide.push(zoneAt(w / 2, y, w, h, { focus: 0.6, feather: 0.2, angle: 0 }));
  }
  const clear = (list) => list.filter((v) => v === 0).length;
  assert.ok(clear(wide) > clear(narrow));
});

test("alpha 不被改：虚化不该把不透明的图越变越透", () => {
  const w = 32;
  const h = 32;
  const data = split(w, h, 200);
  applyTilt(data, w, h, { amount: 6, focus: 0, feather: 0.3, angle: 0 });
  for (let i = 3; i < data.length; i += 4) assert.equal(data[i], 200);
});

test("参数被夹进合法范围", () => {
  const o = normalize({ amount: 999, focus: -3, feather: 0, angle: 900 });
  assert.equal(o.amount, MAX_BLUR);
  assert.equal(o.focus, 0);
  assert.equal(o.feather, 0.01);
  assert.equal(o.angle, 0);
  assert.equal(normalize({ amount: "abc" }).amount, DEFAULT.amount);
});

test("半径 0 或者尺寸太小直接返回 false", () => {
  const data = split(16, 16);
  assert.equal(applyTilt(data, 16, 16, { amount: 0 }), false);
  assert.equal(applyTilt(new Uint8ClampedArray(4), 1, 1, { amount: 8 }), false);
});

test("预设都是合法参数，不虚的那档是恒等", () => {
  assert.equal(PRESETS.length >= 3, true);
  for (const p of PRESETS) {
    const o = normalize(p);
    assert.ok(o.amount >= 0 && o.amount <= MAX_BLUR, p.key);
    if (p.key === "none") assert.equal(isIdentity(p), true);
    else assert.equal(isIdentity(p), false);
  }
});

test("同样的参数跑两遍，结果逐像素相同", () => {
  const w = 48;
  const h = 48;
  const a = split(w, h);
  const b = split(w, h);
  const opts = { amount: 9, focus: 0.2, feather: 0.3, angle: 15 };
  applyTilt(a, w, h, opts);
  applyTilt(b, w, h, opts);
  assert.deepEqual([...a], [...b]);
});
