import test from "node:test";
import assert from "node:assert/strict";
import { DEFAULT, MODES, LEVELS, bayerMatrix, applyDither, paletteSize } from "../src/core/dither.js";

/** 造一块宽 w 高 h 的图，fn(x,y) 返回 [r,g,b,a] */
function make(w, h, fn) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const [r, g, b, a = 255] = fn(x, y);
      const i = (y * w + x) * 4;
      data[i] = r;
      data[i + 1] = g;
      data[i + 2] = b;
      data[i + 3] = a;
    }
  }
  return data;
}

/** 一条从 0 到 255 的水平灰阶 */
const ramp = (w, h) => make(w, h, (x) => {
  const v = Math.round((x * 255) / (w - 1));
  return [v, v, v];
});

const mean = (d) => {
  let s = 0;
  for (let i = 0; i < d.length; i += 4) s += d[i];
  return s / (d.length / 4);
};

test("默认不动像素：mode=none 且 levels=256 时返回 false", () => {
  assert.equal(DEFAULT.mode, "none");
  const d = ramp(16, 4);
  const before = Uint8ClampedArray.from(d);
  assert.equal(applyDither(d, 16, 4, {}), false);
  assert.deepEqual(d, before);
});

test("Bayer 矩阵是 0–1 的排列且按 2 的幂递归", () => {
  const m4 = bayerMatrix(4);
  assert.equal(m4.length, 16);
  const sorted = [...m4].sort((a, b) => a - b);
  // 4×4：值应是 (k+0.5)/16，k=0..15
  sorted.forEach((v, k) => assert.ok(Math.abs(v - (k + 0.5) / 16) < 1e-9));
  // 4×4 的标准排布（整数序号）：
  //   0  8  2 10
  //  12  4 14  6
  //   3 11  1  9
  //  15  7 13  5
  const idx = (x, y) => Math.round(bayerMatrix(4)[y * 4 + x] * 16 - 0.5);
  assert.deepEqual(
    [0, 1, 2, 3].map((y) => [0, 1, 2, 3].map((x) => idx(x, y))),
    [
      [0, 8, 2, 10],
      [12, 4, 14, 6],
      [3, 11, 1, 9],
      [15, 7, 13, 5],
    ],
  );
  assert.equal(bayerMatrix(8).length, 64);
  // 同一尺寸缓存复用同一个对象
  assert.equal(bayerMatrix(8), bayerMatrix(8));
});

test("网点抖动不改变平均亮度", () => {
  const w = 64;
  const h = 64;
  const flat = make(w, h, () => [128, 128, 128]);
  const before = mean(flat);
  applyDither(flat, w, h, { mode: "bayer4", levels: 2 });
  const after = mean(flat);
  // 二值化后每个像素是 0 或 255，中灰 128 应该约一半一半
  assert.ok(Math.abs(after - before) < 12, `平均亮度 ${after} 偏离 ${before} 太多`);
});

test("二值化后只剩 0 和 255", () => {
  const d = ramp(64, 8);
  applyDither(d, 64, 8, { mode: "bayer8", levels: 2 });
  for (let i = 0; i < d.length; i += 4) {
    assert.ok(d[i] === 0 || d[i] === 255, `出现了 ${d[i]}`);
  }
});

test("不抖只减色时，颜色落在 step 网格上", () => {
  const d = ramp(32, 4);
  applyDither(d, 32, 4, { mode: "none", levels: 4 });
  const step = 255 / 3;
  for (let i = 0; i < d.length; i += 4) {
    const k = d[i] / step;
    assert.ok(Math.abs(k - Math.round(k)) < 1e-6, `${d[i]} 不在网格上`);
  }
});

test("误差扩散把细节摊开：局部方差比直接量化更大", () => {
  const w = 64;
  const h = 64;
  const a = make(w, h, (x) => {
    const v = 100 + Math.round(x / 8);
    return [v, v, v];
  });
  const b = Uint8ClampedArray.from(a);
  applyDither(a, w, h, { mode: "none", levels: 2 });
  applyDither(b, w, h, { mode: "floyd", levels: 2 });
  const variance = (d) => {
    // 只看中间那一行，避开边缘
    const row = 32 * w * 4;
    let s = 0;
    let s2 = 0;
    for (let x = 0; x < w; x++) {
      const v = d[row + x * 4];
      s += v;
      s2 += v * v;
    }
    return s2 / w - (s / w) ** 2;
  };
  // 直接量化那一行整行同值（方差 0），抖动后必然有黑白相间
  assert.equal(variance(a), 0);
  assert.ok(variance(b) > 0);
});

test("Atkinson 只扩散 3/4 的误差，所以平均亮度略降", () => {
  const w = 32;
  const h = 32;
  const fog = () => make(w, h, () => [140, 140, 140]);
  const plain = fog();
  const atk = fog();
  applyDither(plain, w, h, { mode: "none", levels: 2 });
  applyDither(atk, w, h, { mode: "atkinson", levels: 2 });
  // 直接量化全变 255；Atkinson 会有一部分落到 0
  assert.equal(mean(plain), 255);
  assert.ok(mean(atk) < 255);
});

test("strength=0 时不改像素（减色模式仍在）", () => {
  const d = ramp(16, 4);
  applyDither(d, 16, 4, { mode: "floyd", levels: 2, strength: 0 });
  // floyd 走的是同一个量化网格，但强度 0 时误差不扩散 → 等价于直接量化
  const ref = ramp(16, 4);
  applyDither(ref, 16, 4, { mode: "none", levels: 2 });
  assert.deepEqual(d, ref);
});

test("levels 夹在合法范围，非法值回落到 4", () => {
  assert.equal(paletteSize(2), 8);
  assert.equal(paletteSize(4), 64);
  assert.equal(paletteSize(256), 256 ** 3);
  assert.equal(paletteSize("abc"), 64);
  assert.equal(paletteSize(9999), 256 ** 3);
});

test("尺寸不合法时不动手", () => {
  const d = ramp(4, 4);
  assert.equal(applyDither(d, 0, 4, { mode: "floyd", levels: 2 }), false);
  assert.equal(applyDither(d, 8, 8, { mode: "floyd", levels: 2 }), false);
});

test("alpha 通道不被碰", () => {
  const d = make(16, 16, (x, y) => [x * 8, y * 8, 100, (x * 16) % 256]);
  const alphas = [];
  for (let i = 3; i < d.length; i += 4) alphas.push(d[i]);
  applyDither(d, 16, 16, { mode: "floyd", levels: 2 });
  const after = [];
  for (let i = 3; i < d.length; i += 4) after.push(d[i]);
  assert.deepEqual(after, alphas);
});

test("模式与等级表结构完整", () => {
  assert.equal(MODES.length, 5);
  assert.ok(MODES.every((m) => m.key && m.label));
  assert.equal(LEVELS.length, 5);
  assert.ok(LEVELS.every(([n, label]) => typeof n === "number" && label));
});
