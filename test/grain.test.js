import test from "node:test";
import assert from "node:assert/strict";

import { DEFAULT, MAX_AMOUNT, PRESETS, applyGrain, isIdentity, normalize } from "../src/core/grain.js";

function solid(w, h, [r, g, b, a = 255]) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    data[i * 4] = r;
    data[i * 4 + 1] = g;
    data[i * 4 + 2] = b;
    data[i * 4 + 3] = a;
  }
  return { data, width: w, height: h };
}

function stats(data) {
  let min = 255;
  let max = 0;
  let sum = 0;
  const n = data.length / 4;
  for (let i = 0; i < data.length; i += 4) {
    const v = data[i];
    if (v < min) min = v;
    if (v > max) max = v;
    sum += v;
  }
  return { min, max, mean: sum / n };
}

test("默认参数是恒等，什么都不动", () => {
  assert.equal(isIdentity(DEFAULT), true);
  const img = solid(8, 8, [90, 90, 90]);
  const before = [...img.data];
  assert.equal(applyGrain(img.data, 8, 8, DEFAULT), false);
  assert.deepEqual([...img.data], before);
});

test("同样的参数跑两遍，结果逐像素相同（噪声是算出来的，不是随机的）", () => {
  const a = solid(24, 24, [120, 120, 120]);
  const b = solid(24, 24, [120, 120, 120]);
  applyGrain(a.data, 24, 24, { amount: 60, size: 1.5, seed: 7 });
  applyGrain(b.data, 24, 24, { amount: 60, size: 1.5, seed: 7 });
  assert.deepEqual([...a.data], [...b.data]);
});

test("换一个种子，得到的是另一张噪点", () => {
  const a = solid(24, 24, [120, 120, 120]);
  const b = solid(24, 24, [120, 120, 120]);
  applyGrain(a.data, 24, 24, { amount: 60, size: 1, seed: 7 });
  applyGrain(b.data, 24, 24, { amount: 60, size: 1, seed: 8 });
  assert.notDeepEqual([...a.data], [...b.data]);
});

test("三个通道加的是同一个值：等比位置永远是灰的", () => {
  const img = solid(16, 16, [100, 100, 100]);
  applyGrain(img.data, 16, 16, { amount: 80, size: 1, seed: 3 });
  for (let i = 0; i < img.data.length; i += 4) {
    assert.equal(img.data[i], img.data[i + 1]);
    assert.equal(img.data[i + 1], img.data[i + 2]);
  }
});

test("加了颗粒后像素确实散开了，但均值不被带偏", () => {
  const img = solid(64, 64, [128, 128, 128]);
  const before = stats(img.data);
  applyGrain(img.data, 64, 64, { amount: 70, size: 1, seed: 11 });
  const after = stats(img.data);
  assert.ok(after.max - after.min > 20, `散布太小：${after.min}..${after.max}`);
  assert.ok(Math.abs(after.mean - before.mean) < 3, `均值被带偏：${before.mean} → ${after.mean}`);
});

test("暗部有颗粒、过曝的亮部几乎没有颗粒", () => {
  const dark = solid(32, 32, [20, 20, 20]);
  const bright = solid(32, 32, [250, 250, 250]);
  applyGrain(dark.data, 32, 32, { amount: 60, size: 1, shadow: 1, seed: 5 });
  applyGrain(bright.data, 32, 32, { amount: 60, size: 1, shadow: 1, seed: 5 });
  const d = stats(dark.data);
  const b = stats(bright.data);
  assert.ok(d.max - d.min > 10, "暗部应该看得出颗粒");
  assert.ok(b.max - b.min < 3, `亮部不该有颗粒：${b.min}..${b.max}`);
});

test("shadow 归零后各处均匀，暗部亮部的散布一样", () => {
  const dark = solid(32, 32, [60, 60, 60]);
  const bright = solid(32, 32, [200, 200, 200]);
  applyGrain(dark.data, 32, 32, { amount: 50, size: 1, shadow: 0, seed: 5 });
  applyGrain(bright.data, 32, 32, { amount: 50, size: 1, shadow: 0, seed: 5 });
  const d = stats(dark.data);
  const b = stats(bright.data);
  assert.equal(d.max - d.min, b.max - b.min);
});

test("颗粒越大，相邻像素越接近（size=4 时 4 像素一格）", () => {
  function neighbourGap(size) {
    const img = solid(64, 64, [128, 128, 128]);
    applyGrain(img.data, 64, 64, { amount: 70, size, seed: 9 });
    let gap = 0;
    for (let y = 0; y < 64; y++) {
      for (let x = 0; x < 63; x++) {
        gap += Math.abs(img.data[(y * 64 + x) * 4] - img.data[(y * 64 + x + 1) * 4]);
      }
    }
    return gap;
  }
  const small = neighbourGap(1);
  const large = neighbourGap(4);
  assert.ok(large < small / 2, `粗颗粒的相邻差应明显更小：细 ${small} / 粗 ${large}`);
});

test("全透明的像素不被染色", () => {
  const img = solid(8, 8, [10, 10, 10, 0]);
  applyGrain(img.data, 8, 8, { amount: 90, size: 1, seed: 2 });
  for (let i = 0; i < img.data.length; i += 4) {
    assert.equal(img.data[i], 10);
    assert.equal(img.data[i + 3], 0);
  }
});

test("越界一律夹回 0-255，不会回绕", () => {
  // 满档峰值是 58 级：255 往下最多到 ~197，0 往上最多到 ~58。回绕会跑到另一头去。
  const white = solid(8, 8, [255, 255, 255]);
  applyGrain(white.data, 8, 8, { amount: 100, size: 1, shadow: 0, seed: 4 });
  for (let i = 0; i < white.data.length; i += 4) {
    assert.ok(white.data[i] >= 190, `亮部出现回绕：${white.data[i]}`);
  }
  const dark = solid(8, 8, [0, 0, 0]);
  applyGrain(dark.data, 8, 8, { amount: 100, size: 1, shadow: 0, seed: 4 });
  for (let i = 0; i < dark.data.length; i += 4) {
    assert.ok(dark.data[i] <= 65, `暗部出现回绕：${dark.data[i]}`);
  }
});

test("参数被夹在合法范围里", () => {
  assert.equal(normalize({ amount: 999 }).amount, MAX_AMOUNT);
  assert.equal(normalize({ amount: -5 }).amount, 0);
  assert.equal(normalize({ size: 99 }).size, 6);
  assert.equal(normalize({ size: 0 }).size, 1);
  assert.equal(normalize({ shadow: 5 }).shadow, 1);
  assert.ok(normalize({ seed: -13 }).seed >= 0);
});

test("预设结构完整，且 none 是不加", () => {
  assert.ok(PRESETS.length >= 4);
  for (const p of PRESETS) {
    assert.equal(typeof p.key, "string");
    assert.equal(typeof p.label, "string");
  }
  assert.equal(isIdentity({ amount: PRESETS.find((p) => p.key === "none").amount }), true);
  for (const p of PRESETS.filter((x) => x.key !== "none")) {
    assert.equal(isIdentity({ amount: p.amount }), false);
  }
});

test("1×1 的图不崩，也不除零", () => {
  const img = solid(1, 1, [128, 128, 128]);
  assert.equal(applyGrain(img.data, 1, 1, { amount: 50, size: 2, seed: 1 }), true);
  assert.equal(img.data.length, 4);
});
