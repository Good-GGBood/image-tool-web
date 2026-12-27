import test from "node:test";
import assert from "node:assert/strict";

import {
  DEFAULT,
  MAX_K1,
  MAX_K2,
  MAX_ZOOM,
  MIN_ZOOM,
  PRESETS,
  applyLens,
  emptyRatio,
  isIdentity,
  lensSize,
  normalize,
  presetOf,
  radialAt,
} from "../src/core/lens.js";

/** 造一张纯色 RGBA 缓冲 */
function solid(width, height, rgba = [40, 80, 120, 255]) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = rgba[0]; data[i + 1] = rgba[1]; data[i + 2] = rgba[2]; data[i + 3] = rgba[3];
  }
  return data;
}

/** 在 (x,y) 取一颗像素 */
const at = (data, width, x, y) => {
  const i = (y * width + x) * 4;
  return [data[i], data[i + 1], data[i + 2], data[i + 3]];
};

test("默认参数不动像素", () => {
  assert.equal(isIdentity(DEFAULT), true);
  const src = solid(8, 8);
  const out = applyLens(src, 8, 8, DEFAULT);
  assert.deepEqual(Array.from(out), Array.from(src));
});

test("参数夹范围，乱写回落默认", () => {
  const o = normalize({ k1: 9, k2: -9, zoom: 99 });
  assert.equal(o.k1, MAX_K1);
  assert.equal(o.k2, -MAX_K2);
  assert.equal(o.zoom, MAX_ZOOM);
  const d = normalize({ k1: null, k2: "", zoom: NaN });
  assert.deepEqual(d, DEFAULT);
  assert.equal(normalize(null).zoom, 1);
  assert.ok(normalize({ zoom: 0 }).zoom === MIN_ZOOM);
});

test("纯色图怎么畸变都还是纯色（不引入条纹或空洞）", () => {
  const src = solid(40, 40, [12, 34, 56, 255]);
  // zoom 要足够大，采样才全落在源图内；否则角上本来就该是透明，那不是"空洞"
  const out = applyLens(src, 40, 40, { k1: 0.3, k2: 0, zoom: 1.5 });
  for (let y = 0; y < 40; y++) {
    for (let x = 0; x < 40; x++) {
      assert.deepEqual(at(out, 40, x, y), [12, 34, 56, 255], `(${x},${y})`);
    }
  }
});

test("中心像素永远不动：r≈0 处采样点就是自己", () => {
  const src = solid(21, 21, [0, 0, 0, 255]);
  const c = 10;
  const i = (c * 21 + c) * 4;
  src[i] = 255; src[i + 1] = 128; src[i + 2] = 64;
  const out = applyLens(src, 21, 21, { k1: 0.6, k2: 0.4, zoom: 0.5 });
  assert.deepEqual(at(out, 21, c, c), [255, 128, 64, 255]);
});

test("径向倍数符合多项式，四角处 r = 1", () => {
  // r=1 时倍数 = (1 + k1 + k2) * zoom
  assert.equal(radialAt(1, { k1: 0.2, k2: 0.1, zoom: 1 }), 1.3);
  assert.equal(radialAt(0.5, { k1: 0.2, k2: 0.1, zoom: 1 }), 0.5 * (1 + 0.2 * 0.25 + 0.1 * 0.0625));
  assert.equal(radialAt(0, { k1: 0.6, k2: 0.4, zoom: 1.5 }), 0);
});

test("修桶形把画面往里收，角上留出空白", () => {
  // 4×4 全不透明；k1>0 且 zoom<1 时四角采样落在源图外，应是全透明
  const src = solid(4, 4, [10, 20, 30, 255]);
  const out = applyLens(src, 4, 4, { k1: 0.5, k2: 0, zoom: 0.6 });
  assert.deepEqual(at(out, 4, 0, 0), [0, 0, 0, 0]);
  assert.deepEqual(at(out, 4, 3, 3), [0, 0, 0, 0]);
  assert.ok(emptyRatio(src, 4, 4, { k1: 0.5, k2: 0, zoom: 0.6 }) > 0);
});

test("全部采样落在源图内时不留空白", () => {
  const src = solid(20, 20, [90, 90, 90, 255]);
  assert.equal(emptyRatio(src, 20, 20, { k1: 0, k2: 0, zoom: 1.2 }), 0);
  const out = applyLens(src, 20, 20, { k1: 0, k2: 0, zoom: 1.2 });
  assert.deepEqual(at(out, 20, 0, 0), [90, 90, 90, 255]);
});

test("空白比例随强度单调增", () => {
  const src = solid(60, 60);
  const a = emptyRatio(src, 60, 60, { k1: 0.2, k2: 0, zoom: 0.8 });
  const b = emptyRatio(src, 60, 60, { k1: 0.4, k2: 0, zoom: 0.8 });
  assert.ok(b > a, `${b} 应大于 ${a}`);
});

test("水平线在桶形下被抓成弧：中间与两侧的采样行不同", () => {
  // 一条只在正中一行的白线，其余全黑
  const W = 41;
  const H = 41;
  const src = solid(W, H, [0, 0, 0, 255]);
  const mid = 20;
  for (let x = 0; x < W; x++) {
    const i = (mid * W + x) * 4;
    src[i] = 255; src[i + 1] = 255; src[i + 2] = 255;
  }
  const out = applyLens(src, W, H, { k1: 0.4, k2: 0, zoom: 0.9 });
  // 中心仍是亮的
  assert.equal(at(out, W, mid, mid)[0], 255);
  // 靠边一列，正中间那行已经不是最亮 —— 直线被弯走了
  const edgeCol = 2;
  let bestY = 0;
  let best = -1;
  for (let y = 0; y < H; y++) {
    const v = at(out, W, edgeCol, y)[0];
    if (v > best) { best = v; bestY = y; }
  }
  assert.notEqual(bestY, mid, "边缘处亮线应离开原行");
});

test("输出尺寸不变", () => {
  assert.deepEqual(lensSize(640, 480), { width: 640, height: 480 });
  assert.deepEqual(lensSize(0, 0), { width: 1, height: 1 });
});

test("src 为空时返回全透明的空缓冲，不抛异常", () => {
  const out = applyLens(null, 3, 2, { k1: 0.3 });
  assert.equal(out.length, 3 * 2 * 4);
  assert.equal(out.every((v) => v === 0), true);
});

test("1×1 不除零", () => {
  const src = solid(1, 1, [7, 8, 9, 200]);
  const out = applyLens(src, 1, 1, { k1: 0.5, k2: 0.2, zoom: 0.6 });
  assert.deepEqual(Array.from(out), [7, 8, 9, 200]);
});

test("预设齐备、不动是恒等、presetOf 返回副本", () => {
  assert.equal(PRESETS.length, 5);
  assert.equal(isIdentity(presetOf("none")), true);
  assert.equal(presetOf("不存在").k1, 0);
  const a = presetOf("barrel");
  a.k1 = 99;
  assert.notEqual(PRESETS.find((p) => p.key === "barrel").k1, 99);
});

test("同参数两遍结果一样（确定性，无随机）", () => {
  const src = solid(30, 20, [200, 100, 50, 255]);
  const a = applyLens(src, 30, 20, { k1: -0.3, k2: 0.1, zoom: 1.1 });
  const b = applyLens(src, 30, 20, { k1: -0.3, k2: 0.1, zoom: 1.1 });
  assert.deepEqual(Array.from(a), Array.from(b));
});

test("只是缩放也算动过，撤销栈才会记住它", () => {
  assert.equal(isIdentity({ k1: 0, k2: 0, zoom: 1 }), true);
  assert.equal(isIdentity({ k1: 0, k2: 0, zoom: 1.1 }), false);
});
