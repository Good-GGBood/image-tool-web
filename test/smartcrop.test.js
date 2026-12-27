import test from "node:test";
import assert from "node:assert/strict";

import { DEFAULT, RATIOS, bestCrop, cropOf, normalize, rankCrops, saliency, windowSize, withBias } from "../src/core/smartcrop.js";

function solid(w, h, [r, g, b, a]) {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    d[i * 4] = r; d[i * 4 + 1] = g; d[i * 4 + 2] = b; d[i * 4 + 3] = a;
  }
  return d;
}

/** 在 [x0,x1) 区间里画黑白棋盘（4px 一格）—— 边缘密、颜色灰。
 *  不能用 1px 一格：1px 棋盘是奈奎斯特频率，Sobel 横竖都是 0，等于没有边缘。 */
function addChecker(d, w, h, x0, y0, x1, y1) {
  const cell = 4;
  for (let y = Math.max(0, y0); y < Math.min(h, y1); y++) {
    for (let x = Math.max(0, x0); x < Math.min(w, x1); x++) {
      const v = (((x / cell) | 0) + ((y / cell) | 0)) % 2 === 0 ? 255 : 0;
      const p = (y * w + x) * 4;
      d[p] = v; d[p + 1] = v; d[p + 2] = v;
    }
  }
  return d;
}

/** 某个矩形里的打分最大值 */
function maxIn(s, w, x0, y0, x1, y1) {
  let max = 0;
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) max = Math.max(max, s[y * w + x]);
  }
  return max;
}

test("纯色图的打分图全是 0", () => {
  const w = 40, h = 30;
  const s = saliency(solid(w, h, [128, 128, 128, 255]), w, h);
  assert.equal(s.length, w * h);
  assert.ok(s.every((v) => v === 0));
});

test("有边缘的地方分数高，平坦处是 0", () => {
  const w = 60, h = 40;
  const d = addChecker(solid(w, h, [90, 90, 90, 255]), w, h, 30, 10, 50, 30);
  const s = saliency(d, w, h);
  assert.ok(maxIn(s, w, 30, 10, 50, 30) > 0.5, `内容区 ${maxIn(s, w, 30, 10, 50, 30)}`);
  assert.equal(maxIn(s, w, 0, 0, 25, 40), 0);
  assert.ok(Math.max(...s) <= 1);
});

test("透明像素不打分", () => {
  const w = 20, h = 20;
  const d = addChecker(solid(w, h, [255, 0, 0, 255]), w, h, 0, 0, 20, 20);
  for (let i = 0; i < w * h; i++) d[i * 4 + 3] = 0;
  const s = saliency(d, w, h);
  assert.ok(s.every((v) => v === 0));
});

test("偏心 0 时原样返回，偏心 100 时中心比四角高", () => {
  const w = 30, h = 30;
  const flat = new Float32Array(w * h);
  assert.equal(withBias(flat, w, h, 0), flat);
  const b = withBias(flat, w, h, 100);
  const mid = b[15 * w + 15];
  const corner = b[0];
  assert.ok(mid > corner * 3, `mid ${mid} corner ${corner}`);
});

test("参数夹回与坏值回落", () => {
  assert.deepEqual(normalize(), { ratio: 1, bias: 40, zoom: 100 });
  assert.equal(normalize({ bias: -20 }).bias, 0);
  assert.equal(normalize({ bias: 300 }).bias, 100);
  assert.equal(normalize({ zoom: 5 }).zoom, 50);
  assert.equal(normalize({ zoom: 400 }).zoom, 100);
  assert.equal(normalize({ ratio: "" }).ratio, 1);
  assert.equal(normalize({ ratio: -3 }).ratio, 0);
  assert.equal(normalize(null).ratio, DEFAULT.ratio);
});

test("窗口尺寸按比例算，不超出原图", () => {
  const one = windowSize(400, 300, { ratio: 1, zoom: 100 });
  assert.deepEqual(one, { w: 300, h: 300 });
  const wide = windowSize(400, 300, { ratio: 16 / 9, zoom: 100 });
  assert.equal(wide.w, 400);
  assert.equal(wide.h, 225);
  assert.ok(Math.abs(wide.w / wide.h - 16 / 9) < 0.02, `${wide.w}×${wide.h}`);
  const half = windowSize(400, 300, { ratio: 1, zoom: 50 });
  assert.ok(Math.abs(half.w - 150) <= 1 && Math.abs(half.h - 150) <= 1, `${half.w}×${half.h}`);
  const big = windowSize(40, 30, { ratio: 0.2, zoom: 100 });
  assert.ok(big.w <= 40 && big.h <= 30);
});

test("最好的一扇窗尺寸守比例、落在图内", () => {
  const w = 120, h = 90;
  const d = addChecker(solid(w, h, [70, 70, 70, 255]), w, h, 60, 30, 110, 80);
  const box = bestCrop(d, w, h, { ratio: 1, bias: 0 });
  assert.equal(box.w, 90);
  assert.equal(box.h, 90);
  assert.ok(box.x >= 0 && box.x + box.w <= w);
  assert.ok(box.y >= 0 && box.y + box.h <= h);
  assert.ok(box.score > 0);
});

test("内容在右边时框往右靠", () => {
  const w = 200, h = 100;
  const d = addChecker(solid(w, h, [60, 60, 60, 255]), w, h, 110, 10, 190, 90);
  const box = bestCrop(d, w, h, { ratio: 1, bias: 0, zoom: 70 });
  const centered = (w - box.w) / 2;
  assert.ok(box.x > centered, `x ${box.x} 应右于居中 ${centered}`);
});

test("偏心拉满时框回到正中", () => {
  const w = 200, h = 100;
  const d = addChecker(solid(w, h, [60, 60, 60, 255]), w, h, 0, 0, 40, 100);
  const box = bestCrop(d, w, h, { ratio: 1, bias: 100, zoom: 60 });
  const centered = (w - box.w) / 2;
  assert.ok(Math.abs(box.x - centered) < box.w * 0.35, `x ${box.x} vs 居中 ${centered}`);
});

test("候选按分数排序且互不重叠太狠", () => {
  const w = 180, h = 120;
  const d = addChecker(solid(w, h, [80, 80, 80, 255]), w, h, 10, 10, 70, 70);
  addChecker(d, w, h, 110, 50, 170, 110);
  const picks = rankCrops(d, w, h, { ratio: 1, bias: 0, zoom: 55 }, 3);
  assert.ok(picks.length >= 2, `只拿到 ${picks.length} 个`);
  for (let i = 1; i < picks.length; i++) assert.ok(picks[i - 1].score >= picks[i].score);
  const [a, b] = picks;
  const ox = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const oy = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  const overlap = ox > 0 && oy > 0 ? (ox * oy) / (a.w * a.h) : 0;
  assert.ok(overlap <= 0.5, `重叠 ${overlap}`);
});

test("纯色图退回居中候选", () => {
  const w = 100, h = 80;
  // 必须用灰：满饱和的纯色在打分图里到处都是同一分，等于"处处都是内容"
  const d = solid(w, h, [128, 128, 128, 255]);
  const box = bestCrop(d, w, h, { ratio: 1, bias: 0, zoom: 60 });
  assert.equal(box.score, 0);
  assert.equal(box.w, 48);
  assert.equal(box.h, 48);
  assert.equal(box.x, Math.round((w - 48) / 2));
  assert.equal(box.y, Math.round((h - 48) / 2));
});

test("零尺寸与坏数据安全返回", () => {
  assert.deepEqual(rankCrops(new Uint8ClampedArray(0), 0, 0, {}, 3), []);
  const s = saliency(new Uint8ClampedArray(16), 10, 10);
  assert.equal(s.length, 100);
  assert.ok(s.every((v) => v === 0));
});

test("1×1 也能给出一个框", () => {
  const box = bestCrop(new Uint8ClampedArray([255, 0, 0, 255]), 1, 1, { ratio: 1 });
  assert.deepEqual({ x: box.x, y: box.y, w: box.w, h: box.h }, { x: 0, y: 0, w: 1, h: 1 });
});

test("cropOf 取整并夹在图内", () => {
  assert.deepEqual(cropOf({ x: -5, y: 3.6, w: 400, h: 20.2 }, 100, 100), { x: 0, y: 4, w: 100, h: 20 });
  assert.deepEqual(cropOf({ x: 90, y: 0, w: 50, h: 10 }, 100, 100), { x: 50, y: 0, w: 50, h: 10 });
  assert.deepEqual(cropOf({ x: 0.2, y: 0.2, w: 0, h: 0 }, 10, 10), { x: 0, y: 0, w: 1, h: 1 });
});

test("比例表里的每一项都能算出一个合法框", () => {
  const w = 160, h = 90;
  const d = addChecker(solid(w, h, [50, 50, 50, 255]), w, h, 40, 20, 120, 70);
  for (const [key, ratio] of RATIOS) {
    const box = bestCrop(d, w, h, { ratio, bias: 20 });
    assert.ok(box.w >= 1 && box.h >= 1, key);
    assert.ok(box.x >= 0 && box.x + box.w <= w, key);
    assert.ok(box.y >= 0 && box.y + box.h <= h, key);
  }
});

test("同参数两次给出同一个框", () => {
  const w = 90, h = 60;
  const d = addChecker(solid(w, h, [33, 33, 33, 255]), w, h, 5, 5, 45, 40);
  const a = bestCrop(d, w, h, { ratio: 1.5, bias: 30, zoom: 80 });
  const b = bestCrop(d, w, h, { ratio: 1.5, bias: 30, zoom: 80 });
  assert.deepEqual(a, b);
});
