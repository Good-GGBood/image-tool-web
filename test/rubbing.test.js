import { test } from "node:test";
import assert from "node:assert/strict";

import {
  DEFAULT,
  INK,
  MAX_BLEED,
  MAX_CONTRAST,
  MAX_DOT,
  MAX_GRAIN,
  MAX_INK,
  MIN_BLEED,
  MIN_CONTRAST,
  MIN_DOT,
  MIN_GRAIN,
  MIN_INK,
  MODES,
  PAPER,
  cellOf,
  contrastOf,
  isIdentity,
  normalize,
  rubbing,
  toothOf,
} from "../src/core/rubbing.js";

function image(width, height, fill) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const p = (y * width + x) * 4;
      const c = typeof fill === "function" ? fill(x, y) : fill;
      data[p] = c[0];
      data[p + 1] = c[1];
      data[p + 2] = c[2];
      data[p + 3] = c.length > 3 ? c[3] : 255;
    }
  }
  return data;
}

const luma = (d, i) => 0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2];

function meanLuma(d, w, h, x0, x1, y0, y1) {
  let sum = 0;
  let n = 0;
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      sum += luma(d, y * w + x);
      n++;
    }
  }
  return n > 0 ? sum / n : 0;
}

test("常量自洽", () => {
  assert.equal(MODES.length, 2);
  assert.equal(MIN_INK, 0);
  assert.equal(MAX_INK, 100);
  assert.ok(DEFAULT.ink >= MIN_INK && DEFAULT.ink <= MAX_INK);
  assert.ok(DEFAULT.grain >= MIN_GRAIN && DEFAULT.grain <= MAX_GRAIN);
  assert.ok(DEFAULT.dot >= MIN_DOT && DEFAULT.dot <= MAX_DOT);
  assert.ok(DEFAULT.bleed >= MIN_BLEED && DEFAULT.bleed <= MAX_BLEED);
  assert.ok(DEFAULT.contrast >= MIN_CONTRAST && DEFAULT.contrast <= MAX_CONTRAST);
  assert.equal(PAPER.length, 3);
  assert.equal(INK.length, 3);
  assert.ok(PAPER[0] > INK[0]);
});

test("默认值就是不动", () => {
  assert.equal(DEFAULT.ink, 0);
  assert.equal(isIdentity(DEFAULT), true);
  assert.equal(isIdentity({}), true);
  assert.equal(isIdentity(null), true);
  assert.equal(isIdentity({ ink: 40 }), false);
  assert.equal(isIdentity({ ink: 0.4 }), true);
});

test("normalize 夹值", () => {
  const n = normalize({ ink: 500, grain: -20, dot: 999, bleed: -1, contrast: 1e9, mode: "什么也不是" });
  assert.equal(n.ink, MAX_INK);
  assert.equal(n.grain, MIN_GRAIN);
  assert.equal(n.dot, MAX_DOT);
  assert.equal(n.bleed, MIN_BLEED);
  assert.equal(n.contrast, MAX_CONTRAST);
  assert.equal(n.mode, DEFAULT.mode);
});

test("normalize 空值与坏值回落", () => {
  const n = normalize({ ink: null, grain: undefined, dot: "", bleed: "x", contrast: NaN, seed: -5 });
  assert.equal(n.ink, DEFAULT.ink);
  assert.equal(n.grain, DEFAULT.grain);
  assert.equal(n.dot, DEFAULT.dot);
  assert.equal(n.bleed, DEFAULT.bleed);
  assert.equal(n.contrast, DEFAULT.contrast);
  assert.ok(n.seed >= 0);
});

test("负数 seed 回绕到正数", () => {
  assert.equal(normalize({ seed: -5 }).seed, 99995);
  assert.equal(normalize({ seed: 0 }).seed, 0);
  assert.equal(normalize({ seed: 100000 }).seed, 0);
});

test("cellOf 随点大小单调变粗", () => {
  assert.ok(cellOf(0) < cellOf(50));
  assert.ok(cellOf(50) < cellOf(100));
  assert.ok(cellOf(-100) === cellOf(0));
  assert.ok(cellOf(999) === cellOf(100));
});

test("toothOf 是 0 到 1", () => {
  assert.equal(toothOf(0), 0);
  assert.equal(toothOf(100), 1);
  assert.equal(toothOf(500), 1);
});

test("contrastOf 越大越陡", () => {
  assert.ok(contrastOf(0) < contrastOf(50));
  assert.ok(contrastOf(50) < contrastOf(100));
});

test("强度 0 一个字节都不动", () => {
  const w = 40;
  const h = 30;
  const d = image(w, h, (x, y) => [x * 5, y * 5, 120]);
  const before = Uint8ClampedArray.from(d);
  const r = rubbing(d, w, h, { ink: 0 });
  assert.equal(r.touched, 0);
  assert.deepEqual(Array.from(d), Array.from(before));
});

test("碑刻：亮处吃墨，暗处留纸", () => {
  const w = 100;
  const h = 60;
  const d = image(w, h, (x) => (x < w / 2 ? [12, 12, 12] : [246, 246, 246]));
  const r = rubbing(d, w, h, { ink: 100, mode: "stele", grain: 30, dot: 40, bleed: 0 });
  const dark = meanLuma(d, w, h, 5, w / 2 - 5, 10, 50);
  const bright = meanLuma(d, w, h, w / 2 + 5, w - 5, 10, 50);
  assert.ok(dark > 190, `暗处该留白，实际 ${dark.toFixed(1)}`);
  assert.ok(bright < 90, `亮处该吃墨，实际 ${bright.toFixed(1)}`);
  assert.ok(r.touched > 0);
});

test("剪影：暗处吃墨，方向与碑刻正好相反", () => {
  const w = 100;
  const h = 60;
  const d = image(w, h, (x) => (x < w / 2 ? [12, 12, 12] : [246, 246, 246]));
  rubbing(d, w, h, { ink: 100, mode: "silhouette", grain: 30, dot: 40, bleed: 0 });
  const dark = meanLuma(d, w, h, 5, w / 2 - 5, 10, 50);
  const bright = meanLuma(d, w, h, w / 2 + 5, w - 5, 10, 50);
  assert.ok(dark < 90, `剪影下暗处该吃墨，实际 ${dark.toFixed(1)}`);
  assert.ok(bright > 190, `剪影下亮处该留白，实际 ${bright.toFixed(1)}`);
});

test("灰阶越亮着墨越多（碑刻，逐带单调）", () => {
  const w = 120;
  const h = 60;
  const d = image(w, h, (x) => {
    const v = Math.round((x / (w - 1)) * 255);
    return [v, v, v];
  });
  rubbing(d, w, h, { ink: 100, mode: "stele", grain: 30, dot: 40, bleed: 0 });
  const bands = [];
  for (let b = 0; b < 6; b++) {
    const x0 = Math.floor((b * w) / 6);
    const x1 = Math.floor(((b + 1) * w) / 6);
    bands.push(meanLuma(d, w, h, x0, x1, 8, 52));
  }
  for (let i = 1; i < bands.length; i++) {
    assert.ok(
      bands[i] <= bands[i - 1] + 4,
      `第 ${i} 带不该比第 ${i - 1} 带更亮：${bands.map((v) => v.toFixed(1)).join(" / ")}`,
    );
  }
  assert.ok(bands[bands.length - 1] < bands[0] - 100);
});

test("同一个参数两跑结果一致", () => {
  const mk = () => image(70, 50, (x, y) => [(x * 3 + y * 5) % 200 + 30, 90, 140]);
  const a = mk();
  const b = mk();
  rubbing(a, 70, 50, { ink: 80, seed: 11 });
  rubbing(b, 70, 50, { ink: 80, seed: 11 });
  assert.deepEqual(Array.from(a), Array.from(b));
});

test("换 seed 图案就变", () => {
  const mk = () => image(70, 50, () => [150, 150, 150]);
  const a = mk();
  const b = mk();
  rubbing(a, 70, 50, { ink: 80, seed: 3 });
  rubbing(b, 70, 50, { ink: 80, seed: 4 });
  assert.notDeepEqual(Array.from(a), Array.from(b));
});

test("点越小格子越细", () => {
  assert.ok(cellOf(10) < cellOf(90));
  const small = image(60, 40, () => [160, 160, 160]);
  const big = image(60, 40, () => [160, 160, 160]);
  const rs = rubbing(small, 60, 40, { ink: 100, dot: 5 });
  const rb = rubbing(big, 60, 40, { ink: 100, dot: 95 });
  assert.ok(rb.cell > rs.cell);
});

test("墨晕让交界更暗", () => {
  const mk = () => image(100, 60, (x) => (x < 50 ? [0, 0, 0] : [255, 255, 255]));
  const a = mk();
  const b = mk();
  rubbing(a, 100, 60, { ink: 100, bleed: 0, dot: 40, grain: 25 });
  rubbing(b, 100, 60, { ink: 100, bleed: 100, dot: 40, grain: 25 });
  const da = meanLuma(a, 100, 60, 46, 54, 20, 40);
  const db = meanLuma(b, 100, 60, 46, 54, 20, 40);
  assert.ok(db < da, `有墨晕该更暗：${da.toFixed(1)} vs ${db.toFixed(1)}`);
});

test("透明像素保留 alpha，也不当成纸去画", () => {
  const w = 30;
  const h = 20;
  const d = image(w, h, (x, y) => (x < 10 ? [200, 100, 50, 0] : [200, 100, 50, 255]));
  rubbing(d, w, h, { ink: 100 });
  for (let i = 0; i < w * h; i++) {
    const x = i % w;
    const a = d[i * 4 + 3];
    if (x < 10) assert.equal(a, 0, `透明像素 ${x},${Math.floor(i / w)} 的 alpha 被改了`);
    else assert.equal(a, 255);
  }
});

test("坏输入不崩", () => {
  assert.equal(rubbing(null, 10, 10, { ink: 100 }).touched, 0);
  assert.equal(rubbing(new Uint8ClampedArray(0), 10, 10, { ink: 100 }).touched, 0);
  assert.equal(rubbing(new Uint8ClampedArray(400), 10, 10, { ink: 100 }).touched <= 100, true);
  assert.equal(rubbing(new Uint8ClampedArray(400), 0, 0, { ink: 100 }).touched, 0);
  assert.equal(rubbing(new Uint8ClampedArray(400), 10, 10, undefined).touched, 0);
});

test("全黑图在碑刻模式下全留纸", () => {
  const w = 60;
  const h = 40;
  const d = image(w, h, [0, 0, 0]);
  rubbing(d, w, h, { ink: 100, mode: "stele", grain: 40, bleed: 0 });
  const m = meanLuma(d, w, h, 4, w - 4, 4, h - 4);
  assert.ok(m > 200, `全黑该留纸，实际 ${m.toFixed(1)}`);
});

test("全白图在碑刻模式下全吃墨", () => {
  const w = 60;
  const h = 40;
  const d = image(w, h, [255, 255, 255]);
  rubbing(d, w, h, { ink: 100, mode: "stele", grain: 40, bleed: 0 });
  const m = meanLuma(d, w, h, 4, w - 4, 4, h - 4);
  assert.ok(m < 80, `全白该吃墨，实际 ${m.toFixed(1)}`);
});

test("纸色是暖白，墨色偏深", () => {
  const w = 40;
  const h = 30;
  const d = image(w, h, [0, 0, 0]);
  rubbing(d, w, h, { ink: 100, mode: "stele", grain: 15, bleed: 0 });
  const p = (15 * w + 20) * 4;
  assert.ok(d[p] > d[p + 2], "纸该偏暖（红比蓝高）");
  assert.ok(d[p] > 200);
});

test("各种尺寸都不崩", () => {
  const sizes = [
    [1, 1],
    [3, 2],
    [17, 1],
    [1, 17],
    [64, 64],
    [128, 8],
  ];
  for (const [w, h] of sizes) {
    const d = image(w, h, (x, y) => [(x * 9) % 256, (y * 7) % 256, 128]);
    const r = rubbing(d, w, h, { ink: 100 });
    assert.equal(r.mode, "stele");
    assert.ok(r.touched >= 0);
  }
});

test("强度越大改得越多", () => {
  const mk = () => image(80, 60, () => [120, 90, 70]);
  const weak = mk();
  const strong = mk();
  rubbing(weak, 80, 60, { ink: 25, grain: 30 });
  rubbing(strong, 80, 60, { ink: 100, grain: 30 });
  const base = 0.299 * 120 + 0.587 * 90 + 0.114 * 70;
  const dw = Math.abs(meanLuma(weak, 80, 60, 0, 80, 0, 60) - base);
  const ds = Math.abs(meanLuma(strong, 80, 60, 0, 80, 0, 60) - base);
  assert.ok(ds > dw, `强度 100 应比 25 改得多：${dw.toFixed(1)} vs ${ds.toFixed(1)}`);
});

test("返回值带格子大小与模式", () => {
  const d = image(50, 40, () => [180, 180, 180]);
  const r = rubbing(d, 50, 40, { ink: 100, dot: 70, mode: "silhouette" });
  assert.equal(r.mode, "silhouette");
  assert.ok(r.cell > 1);
  assert.ok(r.density > 0 && r.density <= 1);
});

// 阈值 1000 → 3000：单独跑稳定通过，全套 183 个测试文件并行时这台机器上实测到 1.4 秒会偶发红。
// 按 riso / crumple / rust / imgdiff / scraperboard 的惯例放宽到「只拦量级错误」。
test("perf：1600×1200 三秒钟以内", () => {
  const d = image(1600, 1200, (x, y) => [(x * 3) % 256, (y * 5) % 256, 96]);
  const t0 = Date.now();
  rubbing(d, 1600, 1200, { ink: 100, bleed: 60 });
  const ms = Date.now() - t0;
  assert.ok(ms < 3000, `1600×1200 用了 ${ms}ms`);
});
