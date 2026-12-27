import test from "node:test";
import assert from "node:assert/strict";

import {
  DEFAULT,
  PALETTES,
  STYLES,
  MIN_LAYERS,
  MAX_LAYERS,
  MIN_SCALE,
  MAX_SCALE,
  normalize,
  isIdentity,
  paletteOf,
  thresholdsOf,
  camouflage,
} from "../src/core/camouflage.js";

const W = 320;
const H = 240;

/** 上暗下亮的绿调子，颜色够多，能取出一组像样的调色板。 */
function scene(w = W, h = H) {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const i = (y * w + x) * 4;
      const t = y / (h - 1);
      d[i] = Math.round(40 + 170 * t);
      d[i + 1] = Math.round(110 + 100 * t);
      d[i + 2] = Math.round(50 + 60 * t);
      d[i + 3] = 255;
    }
  }
  return d;
}

const colors = (img, w, h) => {
  const set = new Set();
  for (let i = 0; i < w * h; i += 1) {
    const j = i * 4;
    set.add((img[j] << 16) | (img[j + 1] << 8) | img[j + 2]);
  }
  return set;
};

/** 横向相邻像素不同色的次数，用来量花纹的碎/整。 */
function edgeCount(img, w, h) {
  let c = 0;
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x + 1 < w; x += 1) {
      const a = (y * w + x) * 4;
      if (img[a] !== img[a + 4] || img[a + 1] !== img[a + 5]) c += 1;
    }
  }
  return c;
}

test("STYLES / PALETTES / DEFAULT 的形状", () => {
  assert.deepEqual(STYLES.map((k) => k[0]), ["woodland", "digital"]);
  assert.deepEqual(PALETTES.map((k) => k[0]), ["photo", "woodland", "desert", "snow", "urban"]);
  assert.equal(DEFAULT.amount, 0);
  assert.equal(DEFAULT.palette, "photo");
});

test("默认是恒等：amount 0 时一个字节都不动", () => {
  const img = scene();
  const before = Uint8ClampedArray.from(img);
  const r = camouflage(img, W, H, DEFAULT);
  assert.equal(r.touched, 0);
  assert.deepEqual(Array.from(img), Array.from(before));
});

test("isIdentity 只看 amount", () => {
  assert.ok(isIdentity({}));
  assert.ok(isIdentity({ amount: 0 }));
  assert.ok(!isIdentity({ amount: 1 }));
});

test("normalize：越界夹住、空值回默认", () => {
  const n = normalize({ amount: 999, style: "x", palette: "y", layers: 99, scale: 1, pixel: 999, seed: -4 });
  assert.equal(n.amount, 100);
  assert.equal(n.style, "woodland");
  assert.equal(n.palette, "photo");
  assert.equal(n.layers, MAX_LAYERS);
  assert.equal(n.scale, MIN_SCALE);
  assert.equal(n.pixel, 24);
  assert.equal(n.seed, 0);
  assert.deepEqual(normalize(undefined), DEFAULT);
  assert.equal(normalize({ layers: 0 }).layers, MIN_LAYERS);
  assert.equal(normalize({ scale: 999 }).scale, MAX_SCALE);
});

test("阈值：从 0 起、严格递增、都小于 1", () => {
  for (let n = MIN_LAYERS; n <= MAX_LAYERS; n += 1) {
    const e = thresholdsOf(n);
    assert.equal(e.length, n);
    assert.equal(e[0], 0);
    for (let k = 1; k < n; k += 1) {
      assert.ok(e[k] > e[k - 1], `${n} 层的第 ${k} 刀没递增：${Array.from(e)}`);
      assert.ok(e[k] < 1);
    }
  }
});

test("阈值越往后越窄：底色那层最宽", () => {
  const e = thresholdsOf(4);
  const w0 = e[1] - e[0];
  const w1 = e[2] - e[1];
  const w2 = e[3] - e[2];
  assert.ok(w0 > w1 && w1 > w2, `宽度没递减：${w0} ${w1} ${w2}`);
});

test("取色：从照片里取，按亮度排好", () => {
  const img = scene();
  const pal = paletteOf(img, W, H, 4);
  assert.equal(pal.length, 4);
  for (let i = 1; i < pal.length; i += 1) {
    const a = pal[i - 1][1];
    const b = pal[i][1];
    assert.ok(b >= a - 1, `第 ${i} 段比上一段还暗：${a} → ${b}`);
  }
  assert.ok(pal[3][0] > pal[0][0], "亮的那段该更亮");
});

test("取色：没有的亮度段借用邻居，不留死黑", () => {
  const w = 40;
  const h = 30;
  const img = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i += 1) {
    const j = i * 4;
    img[j] = 200;
    img[j + 1] = 210;
    img[j + 2] = 220;
    img[j + 3] = 255;
  }
  const pal = paletteOf(img, w, h, 4);
  for (const c of pal) {
    assert.ok(c[0] > 100, `出现了死黑段：${c}`);
  }
});

test("强度 100：画面里的颜色不超过层数", () => {
  const img = scene();
  const r = camouflage(img, W, H, { ...DEFAULT, amount: 100, layers: 4 });
  const set = colors(img, W, H);
  assert.ok(set.size <= 4, `出现了 ${set.size} 种颜色`);
  assert.equal(r.layers, 4);
});

test("每一层都得有面积：没有空层", () => {
  const img = scene();
  const r = camouflage(img, W, H, { ...DEFAULT, amount: 100, layers: 4 });
  for (let i = 0; i < r.coverage.length; i += 1) {
    assert.ok(r.coverage[i] > 0.015, `第 ${i} 层只有 ${(r.coverage[i] * 100).toFixed(2)}%`);
  }
  const sum = r.coverage.reduce((a, b) => a + b, 0);
  assert.ok(Math.abs(sum - 1) < 1e-6, `面积加起来是 ${sum}`);
});

test("底色占大头，不是四层平分", () => {
  const img = scene();
  const r = camouflage(img, W, H, { ...DEFAULT, amount: 100, layers: 4 });
  assert.ok(r.coverage[0] > 0.4, `底色只有 ${(r.coverage[0] * 100).toFixed(1)}%`);
  assert.ok(r.coverage[0] > r.coverage[1] * 1.4, "底色该明显比第二层宽");
});

test("层数 2–6 都能出对应种数", () => {
  for (let n = MIN_LAYERS; n <= MAX_LAYERS; n += 1) {
    const img = scene();
    const r = camouflage(img, W, H, { ...DEFAULT, amount: 100, layers: n });
    assert.equal(r.layers, n, `${n} 层没取够颜色`);
    assert.ok(colors(img, W, H).size <= n);
  }
});

test("数码迷彩：每个方块内部完全同色", () => {
  for (const px of [3, 6, 12]) {
    const img = scene();
    camouflage(img, W, H, { ...DEFAULT, amount: 100, style: "digital", pixel: px });
    let bad = 0;
    for (let by = 0; by < H; by += px) {
      for (let bx = 0; bx < W; bx += px) {
        const p = (by * W + bx) * 4;
        for (let y = by; y < Math.min(H, by + px); y += 1) {
          for (let x = bx; x < Math.min(W, bx + px); x += 1) {
            const q = (y * W + x) * 4;
            if (img[q] !== img[p] || img[q + 1] !== img[p + 1] || img[q + 2] !== img[p + 2]) bad += 1;
          }
        }
      }
    }
    assert.equal(bad, 0, `方块 ${px} 里有 ${bad} 个像素跟块首不同色`);
  }
});

test("尺度越大，花纹越整（边界越少）", () => {
  const counts = [10, 20, 40, 70].map((scale) => {
    const img = scene();
    camouflage(img, W, H, { ...DEFAULT, amount: 100, scale });
    return edgeCount(img, W, H);
  });
  for (let i = 1; i < counts.length; i += 1) {
    assert.ok(counts[i] < counts[i - 1], `尺度变大边界反而多了：${counts}`);
  }
});

test("同一个 seed 出同一片；换 seed 换一片", () => {
  const a = scene();
  const b = scene();
  const c = scene();
  const o = { ...DEFAULT, amount: 100, seed: 7 };
  camouflage(a, W, H, o);
  camouflage(b, W, H, o);
  camouflage(c, W, H, { ...o, seed: 8 });
  assert.deepEqual(Array.from(a), Array.from(b));
  assert.notDeepEqual(Array.from(a), Array.from(c));
});

test("固定调色板：颜色来自那一套，不是照片", () => {
  const img = scene();
  camouflage(img, W, H, { ...DEFAULT, amount: 100, palette: "snow" });
  const set = colors(img, W, H);
  for (const key of set) {
    const r = (key >> 16) & 255;
    const g = (key >> 8) & 255;
    const b = key & 255;
    assert.ok(r > 100 && g > 100 && b > 100, `雪地里出现了深色 ${r},${g},${b}`);
  }
});

test("强度一半：走到半路", () => {
  const img = scene();
  const before = Uint8ClampedArray.from(img);
  camouflage(img, W, H, { ...DEFAULT, amount: 50, seed: 3 });
  const ref = scene();
  camouflage(ref, W, H, { ...DEFAULT, amount: 100, seed: 3 });
  let mid = 0;
  for (let i = 0; i < img.length; i += 4) {
    if (Math.abs(img[i] - (before[i] + ref[i]) / 2) < 3) mid += 1;
  }
  assert.ok(mid > W * H * 0.95, `只有 ${mid} 个像素落在半路`);
});

test("透明像素不动", () => {
  const img = scene();
  for (let i = 0; i < W * H; i += 1) img[i * 4 + 3] = 0;
  const before = Uint8ClampedArray.from(img);
  const r = camouflage(img, W, H, { ...DEFAULT, amount: 100 });
  assert.deepEqual(Array.from(img), Array.from(before));
  assert.equal(r.touched, 0);
});

test("touched 等于不透明像素数", () => {
  const img = scene();
  for (let i = 0; i < 100; i += 1) img[i * 4 + 3] = 0;
  const r = camouflage(img, W, H, { ...DEFAULT, amount: 100 });
  assert.equal(r.touched, W * H - 100);
});

test("小图不崩", () => {
  for (const [w, h] of [[1, 1], [3, 2], [8, 8], [17, 9]]) {
    const img = scene(w, h);
    const r = camouflage(img, w, h, { ...DEFAULT, amount: 100 });
    assert.ok(Number.isFinite(r.touched));
    assert.ok(r.layers >= 2);
  }
});

test("坏输入不崩，返回零", () => {
  assert.equal(camouflage(null, 10, 10, { amount: 100 }).touched, 0);
  assert.equal(camouflage(scene(10, 10), 0, 10, { amount: 100 }).touched, 0);
  assert.equal(camouflage(new Uint8ClampedArray(10), 10, 10, { amount: 100 }).touched, 0);
});

test("两次跑出来的像素完全一样", () => {
  const o = { ...DEFAULT, amount: 100, scale: 26, layers: 5 };
  const a = scene();
  const b = scene();
  camouflage(a, W, H, o);
  camouflage(b, W, H, o);
  assert.deepEqual(Array.from(a), Array.from(b));
});

test("1200×900 一秒内跑完", () => {
  const w = 1200;
  const h = 900;
  const img = scene(w, h);
  const t0 = Date.now();
  const r = camouflage(img, w, h, { ...DEFAULT, amount: 100 });
  const ms = Date.now() - t0;
  assert.equal(r.touched, w * h);
  assert.ok(ms < 1000, `迷彩跑了 ${ms} ms`);
});
