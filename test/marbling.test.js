import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT, MIN_BANDS, MAX_BANDS, PRESETS,
  normalize, isIdentity, presetOf, warpGrid, marbling,
} from "../src/core/marbling.js";

function image(w, h, fill) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const [r, g, b, a] = fill(x, y);
      const i = (y * w + x) * 4;
      data[i] = r; data[i + 1] = g; data[i + 2] = b; data[i + 3] = a ?? 255;
    }
  }
  return data;
}

const at = (d, w, x, y) => {
  const i = (y * w + x) * 4;
  return [d[i], d[i + 1], d[i + 2]];
};

const lumaAt = (d, w, x, y) => {
  const [r, g, b] = at(d, w, x, y);
  return 0.299 * r + 0.587 * g + 0.114 * b;
};

function noiseImage(w, h, seed = 3) {
  let s = seed;
  return image(w, h, () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    const v = (s >>> 24) & 255;
    return [v, (v * 0.7) | 0, 255 - v];
  });
}

test("常量自洽", () => {
  assert.ok(MIN_BANDS < MAX_BANDS);
  assert.ok(DEFAULT.amount === 0);
  assert.equal(new Set(PRESETS.map((p) => p.key)).size, PRESETS.length);
  assert.ok(PRESETS.every((p) => Object.keys(p).includes("swirl")));
});

test("默认值等于没动过", () => {
  assert.equal(isIdentity(DEFAULT), true);
  assert.equal(isIdentity({}), true);
  assert.equal(isIdentity(undefined), true);
});

test("normalize 夹值", () => {
  const o = normalize({ amount: 500, scale: -20, swirl: 900, bands: 99, vein: -4, seed: -7 });
  assert.equal(o.amount, 100);
  assert.equal(o.scale, 0);
  assert.equal(o.swirl, 100);
  assert.equal(o.bands, MAX_BANDS);
  assert.equal(o.vein, 0);
  assert.ok(o.seed >= 0);
});

test("normalize 空值回落", () => {
  const o = normalize({ amount: null, scale: undefined, swirl: "", bands: NaN });
  assert.equal(o.amount, DEFAULT.amount);
  assert.equal(o.scale, DEFAULT.scale);
  assert.equal(o.swirl, DEFAULT.swirl);
  assert.equal(o.bands, DEFAULT.bands);
});

test("isIdentity 只看强度", () => {
  assert.equal(isIdentity({ amount: 0.4, swirl: 100 }), true);
  assert.equal(isIdentity({ amount: 1, swirl: 0 }), false);
});

test("presetOf 未知键回落默认", () => {
  assert.deepEqual(presetOf("nope"), { ...DEFAULT });
  assert.equal(presetOf("stone").amount, 100);
});

test("尺度越大格越粗（网格越稀）", () => {
  const a = warpGrid(400, 300, { amount: 100, scale: 10 });
  const b = warpGrid(400, 300, { amount: 100, scale: 90 });
  assert.ok(b.cell > a.cell);
  assert.ok(b.gw <= a.gw);
});

test("位移场横竖两个方向不相关", () => {
  const w = warpGrid(320, 240, { amount: 100, scale: 60, seed: 7 });
  const n = w.gw * w.gh;
  let same = 0;
  for (let i = 0; i < n; i++) if (Math.abs(w.x[i] - w.y[i]) < 1e-6) same++;
  assert.ok(same < n * 0.02);
});

test("位移场同种子可复现、异种子不同", () => {
  const a = warpGrid(200, 160, { amount: 100, seed: 5 });
  const b = warpGrid(200, 160, { amount: 100, seed: 5 });
  const c = warpGrid(200, 160, { amount: 100, seed: 6 });
  assert.deepEqual(a.x, b.x);
  assert.notDeepEqual(a.x, c.x);
});

test("位移场值域在 -1..1", () => {
  const w = warpGrid(300, 200, { amount: 100, scale: 55, seed: 11 });
  for (const v of w.x) assert.ok(v >= -1.0001 && v <= 1.0001);
  for (const v of w.y) assert.ok(v >= -1.0001 && v <= 1.0001);
});

test("强度 0 一个字节都不动", () => {
  const src = noiseImage(64, 48);
  const copy = new Uint8ClampedArray(src);
  const res = marbling(copy, 64, 48, { amount: 0, swirl: 80 });
  assert.equal(res.touched, 0);
  assert.deepEqual(Array.from(copy), Array.from(src));
});

test("搅过之后画面确实变了", () => {
  const src = noiseImage(96, 72);
  const buf = new Uint8ClampedArray(src);
  const res = marbling(buf, 96, 72, { amount: 100, scale: 50, swirl: 70, bands: 6, vein: 40 });
  let diff = 0;
  for (let i = 0; i < buf.length; i += 4) if (buf[i] !== src[i]) diff++;
  assert.ok(diff > 96 * 72 * 0.5);
  assert.ok(res.touched > 0);
});

test("档位越少，画面里的亮度层次越少", () => {
  // 量的是「亮度档」不是「颜色数」：色相被保住了，同一个档里仍有各种色，
  // 但亮度只落在档位上 —— 数颜色会把色相算进去，数不出档。
  const countLevels = (bands) => {
    const buf = noiseImage(80, 60);
    marbling(buf, 80, 60, { amount: 100, bands, swirl: 0, vein: 0, scale: 40 });
    const seen = new Set();
    for (let i = 0; i < buf.length; i += 4) {
      const l = Math.round(0.299 * buf[i] + 0.587 * buf[i + 1] + 0.114 * buf[i + 2]);
      seen.add(l);
    }
    return seen.size;
  };
  assert.ok(countLevels(3) < countLevels(14));
});

test("石脉会压暗一部分像素", () => {
  const src = noiseImage(80, 60);
  const buf = new Uint8ClampedArray(src);
  const res = marbling(buf, 80, 60, { amount: 100, bands: 5, swirl: 30, vein: 100 });
  assert.ok(res.coverage > 0.01);
  assert.ok(res.coverage < 0.95);
});

test("石脉关掉时不该有额外压暗", () => {
  const src = noiseImage(80, 60);
  const buf = new Uint8ClampedArray(src);
  const res = marbling(buf, 80, 60, { amount: 100, bands: 5, swirl: 30, vein: 0 });
  assert.equal(res.coverage, 0);
});

test("石脉只压暗不提亮", () => {
  const flat = image(80, 60, () => [128, 128, 128, 255]);
  const buf = new Uint8ClampedArray(flat);
  marbling(buf, 80, 60, { amount: 100, bands: 3, swirl: 60, vein: 100 });
  for (let i = 0; i < buf.length; i += 4) assert.ok(buf[i] <= 129);
});

test("纯色图搅完还是那个色（没有色相可换）", () => {
  const flat = image(64, 48, () => [90, 140, 200, 255]);
  const buf = new Uint8ClampedArray(flat);
  marbling(buf, 64, 48, { amount: 100, bands: 8, swirl: 0, vein: 0 });
  const [r, g, b] = at(buf, 64, 32, 24);
  assert.ok(Math.abs(r - 90) <= 2);
  assert.ok(Math.abs(g - 140) <= 2);
  assert.ok(Math.abs(b - 200) <= 2);
});

test("色相保住：红的地方搅完还是红的", () => {
  const src = image(64, 48, (x) => [200, 40 + x, 40, 255]);
  const buf = new Uint8ClampedArray(src);
  marbling(buf, 64, 48, { amount: 100, bands: 6, swirl: 40, vein: 30 });
  const [r, g] = at(buf, 64, 32, 24);
  assert.ok(r > g + 40);
});

test("透明像素不动", () => {
  const src = image(48, 40, (x, y) => (x < 24 ? [180, 90, 60, 0] : [180, 90, 60, 255]));
  const buf = new Uint8ClampedArray(src);
  marbling(buf, 48, 40, { amount: 100, bands: 5, swirl: 60, vein: 50 });
  for (let y = 0; y < 40; y++) {
    for (let x = 0; x < 24; x++) {
      const i = (y * 48 + x) * 4;
      assert.equal(buf[i], 180);
      assert.equal(buf[i + 1], 90);
      assert.equal(buf[i + 2], 60);
    }
  }
});

test("alpha 不变", () => {
  const src = image(48, 40, (x) => [120, 130, 140, x < 24 ? 40 : 200]);
  const buf = new Uint8ClampedArray(src);
  marbling(buf, 48, 40, { amount: 100, swirl: 80 });
  for (let i = 3; i < buf.length; i += 4) assert.equal(buf[i], src[i]);
});

test("强度是混合", () => {
  const src = noiseImage(64, 48);
  const half = new Uint8ClampedArray(src);
  const full = new Uint8ClampedArray(src);
  marbling(half, 64, 48, { amount: 50, bands: 4, swirl: 60, vein: 40 });
  marbling(full, 64, 48, { amount: 100, bands: 4, swirl: 60, vein: 40 });
  let dHalf = 0;
  let dFull = 0;
  for (let i = 0; i < src.length; i += 4) {
    dHalf += Math.abs(half[i] - src[i]);
    dFull += Math.abs(full[i] - src[i]);
  }
  assert.ok(dHalf < dFull * 0.72);
});

test("漩涡越大位移越明显", () => {
  const run = (swirl) => {
    const src = image(96, 72, (x, y) => [(x * 7) % 256, (y * 5) % 256, 128, 255]);
    const buf = new Uint8ClampedArray(src);
    const res = marbling(buf, 96, 72, { amount: 100, bands: 16, swirl, vein: 0, seed: 9 });
    return res.touched;
  };
  assert.ok(run(90) > run(10));
});

test("坏输入不崩", () => {
  assert.equal(marbling(null, 10, 10, DEFAULT).touched, 0);
  assert.equal(marbling(new Uint8ClampedArray(8), 10, 10, DEFAULT).touched, 0);
  assert.equal(marbling(new Uint8ClampedArray(400), 0, 0, { amount: 100 }).touched, 0);
});

test("同参两跑一致", () => {
  const run = () => {
    const src = noiseImage(64, 48);
    const buf = new Uint8ClampedArray(src);
    marbling(buf, 64, 48, { amount: 100, bands: 6, swirl: 55, vein: 45, seed: 17 });
    return Array.from(buf);
  };
  assert.deepEqual(run(), run());
});

test("返回统计对得上", () => {
  const buf = noiseImage(64, 48);
  const res = marbling(buf, 64, 48, { amount: 100, bands: 7, swirl: 50, vein: 50 });
  assert.equal(res.bands, 7);
  assert.ok(res.cell > 0);
  assert.ok(res.coverage >= 0 && res.coverage <= 1);
  assert.ok(res.touched >= 0 && res.touched <= 64 * 48);
});

test("低对比图不会变成一片死白或死黑", () => {
  const src = image(64, 48, (x, y) => {
    const v = 118 + ((x + y) % 12);
    return [v, v, v, 255];
  });
  const buf = new Uint8ClampedArray(src);
  marbling(buf, 64, 48, { amount: 100, bands: 2, swirl: 70, vein: 100 });
  let min = 255;
  let max = 0;
  for (let y = 0; y < 48; y++) {
    const v = lumaAt(buf, 64, 32, y);
    if (v < min) min = v;
    if (v > max) max = v;
  }
  assert.ok(max - min < 140);
  assert.ok(min > 8);
});
