import { test } from "node:test";
import assert from "node:assert/strict";

import { medianDenoise, DEFAULT, MAX_RADIUS } from "../src/core/denoise.js";

// 朴素实现：每个像素都把窗口里的值排序取中位。慢，但显然对 —— 用它给滑动直方图当对照。
function naiveMedian(data, width, height, radius) {
  const out = new Uint8ClampedArray(data);
  const mirror = (i, n) => {
    if (n === 1) return 0;
    const period = n * 2 - 2;
    let k = i % period;
    if (k < 0) k += period;
    return k < n ? k : period - k;
  };
  const buf = [];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      for (let c = 0; c < 3; c++) {
        buf.length = 0;
        for (let dy = -radius; dy <= radius; dy++) {
          for (let dx = -radius; dx <= radius; dx++) {
            const sx = mirror(x + dx, width);
            const sy = mirror(y + dy, height);
            buf.push(data[(sy * width + sx) * 4 + c]);
          }
        }
        buf.sort((a, b) => a - b);
        out[(y * width + x) * 4 + c] = buf[buf.length >> 1];
      }
    }
  }
  return out;
}

function makeImage(width, height, paint) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const [r, g, b, a = 255] = paint(x, y);
      const i = (y * width + x) * 4;
      data[i] = r;
      data[i + 1] = g;
      data[i + 2] = b;
      data[i + 3] = a;
    }
  }
  return data;
}

test("默认半径是 0，等于什么都不做", () => {
  assert.equal(DEFAULT.radius, 0);
  const data = makeImage(4, 4, (x, y) => [x * 40, y * 40, 128]);
  const copy = new Uint8ClampedArray(data);
  assert.equal(medianDenoise(data, 4, 4), false);
  assert.deepEqual(data, copy);
  assert.equal(medianDenoise(data, 4, 4, { radius: 0 }), false);
});

test("半径超过上限被夹回 3", () => {
  assert.equal(MAX_RADIUS, 3);
  const data = makeImage(9, 9, () => [90, 90, 90]);
  assert.equal(medianDenoise(data, 9, 9, { radius: 99 }), true);
  assert.equal(data[0], 90);
});

test("孤立噪点被扔掉，纯色块一个像素都不动", () => {
  const w = 7;
  const h = 7;
  const clean = makeImage(w, h, () => [120, 130, 140]);
  const noisy = new Uint8ClampedArray(clean);
  const mid = ((3 * w) + 3) * 4;
  noisy[mid] = 255;
  noisy[mid + 1] = 0;
  noisy[mid + 2] = 255;

  assert.equal(medianDenoise(noisy, w, h, { radius: 1 }), true);
  for (let i = 0; i < clean.length; i++) {
    assert.equal(noisy[i], clean[i], `像素 ${i} 应回到纯色 ${clean[i]}，实际 ${noisy[i]}`);
  }
});

test("竖直边界不被拉软", () => {
  const w = 6;
  const h = 5;
  // 左三列黑、右三列白
  const data = makeImage(w, h, (x) => (x < 3 ? [0, 0, 0] : [255, 255, 255]));
  medianDenoise(data, w, h, { radius: 1 });
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const expect = x < 3 ? 0 : 255;
      assert.equal(data[(y * w + x) * 4], expect, `(${x},${y})`);
    }
  }
});

test("alpha 不参与、也不被改", () => {
  const w = 5;
  const h = 5;
  const data = makeImage(w, h, (x, y) => [100, 100, 100, (x + y) % 2 ? 0 : 255]);
  const alpha = [];
  for (let i = 3; i < data.length; i += 4) alpha.push(data[i]);
  medianDenoise(data, w, h, { radius: 1 });
  const after = [];
  for (let i = 3; i < data.length; i += 4) after.push(data[i]);
  assert.deepEqual(after, alpha);
});

test("窗口越界用镜像补齐：小图不会被算成一整块", () => {
  const w = 2;
  const h = 2;
  const data = makeImage(w, h, () => [200, 100, 50]);
  medianDenoise(data, w, h, { radius: 3 });
  for (let i = 0; i < data.length; i += 4) {
    assert.equal(data[i], 200);
    assert.equal(data[i + 1], 100);
    assert.equal(data[i + 2], 50);
  }
});

test("滑动直方图与朴素排序逐像素一致（半径 1/2/3，含噪点与渐变）", () => {
  const w = 11;
  const h = 9;
  let seed = 7;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) % 256);
  const base = makeImage(w, h, (x, y) => [x * 20, y * 25, (x * y) % 256]);
  // 撒一半噪点，逼出直方图的出/入边界情况
  for (let i = 0; i < base.length; i += 4) {
    if (rnd() < 40) {
      base[i] = rnd();
      base[i + 1] = rnd();
      base[i + 2] = rnd();
    }
  }
  for (const radius of [1, 2, 3]) {
    const fast = new Uint8ClampedArray(base);
    medianDenoise(fast, w, h, { radius });
    const slow = naiveMedian(base, w, h, radius);
    for (let i = 0; i < base.length; i++) {
      if ((i & 3) === 3) continue; // alpha 两边都不动
      assert.equal(fast[i], slow[i], `radius ${radius} 像素字节 ${i}`);
    }
  }
});

test("稀疏椒盐噪点被清掉大半（这才是它要治的东西）", () => {
  const w = 21;
  const h = 21;
  let seed = 991;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) % 1000) / 1000;
  const clean = makeImage(w, h, () => [110, 110, 110]);
  const noisy = new Uint8ClampedArray(clean);
  let salted = 0;
  for (let i = 0; i < noisy.length; i += 4) {
    if (rnd() < 0.15) {
      const v = rnd() < 0.5 ? 255 : 0;
      noisy[i] = v;
      noisy[i + 1] = v;
      noisy[i + 2] = v;
      salted++;
    }
  }
  assert.ok(salted > 40, `样本里该有足够噪点，实际 ${salted}`);

  medianDenoise(noisy, w, h, { radius: 2 });
  let left = 0;
  for (let i = 0; i < noisy.length; i += 4) if (noisy[i] !== 110) left++;
  // 5×5 窗口里要有 13 个同色噪点才会被判成"真的"，孤立点必被扔
  assert.ok(left < salted * 0.05, `残留 ${left} / ${salted}，应该基本清干净`);
});
