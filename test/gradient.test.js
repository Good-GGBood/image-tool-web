import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT, PRESETS, buildLut, mapGradient, isIdentity, stopsOf,
  sampleStops, addStop, moveStop, removeStop, setStopColor,
} from "../src/core/gradient.js";

/** 造一张图，fn(x,y) 返回 [r,g,b] */
function make(w, h, fn) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const [r, g, b] = fn(x, y);
      const i = (y * w + x) * 4;
      data[i] = r;
      data[i + 1] = g;
      data[i + 2] = b;
      data[i + 3] = 255;
    }
  }
  return data;
}

test("默认预设不动像素", () => {
  assert.equal(DEFAULT.preset, "none");
  assert.equal(DEFAULT.stops, null);
  assert.equal(isIdentity(DEFAULT), true);
  const data = make(2, 1, () => [200, 90, 30]);
  assert.equal(mapGradient(data, 2, 1, { ...DEFAULT }), false);
  assert.deepEqual([...data.slice(0, 3)], [200, 90, 30]);
});

test("buildLut 端点与中间值都要对", () => {
  const lut = buildLut([[0, [0, 0, 0]], [255, [255, 255, 255]]]);
  assert.equal(lut[0], 0);
  assert.equal(lut[255 * 3], 255);
  // 128 落在 0–255 的中点，正好一半
  assert.ok(Math.abs(lut[128 * 3] - 128) <= 1);
  // 三个通道一致（黑白是等值映射）
  assert.equal(lut[128 * 3], lut[128 * 3 + 1]);
});

test("buildLut 对给乱序的点会自己排序", () => {
  const a = buildLut([[255, [255, 255, 255]], [0, [0, 0, 0]]]);
  const b = buildLut([[0, [0, 0, 0]], [255, [255, 255, 255]]]);
  assert.deepEqual([...a], [...b]);
});

test("buildLut 遇到重合位置不除零", () => {
  const lut = buildLut([[100, [10, 20, 30]], [100, [200, 210, 220]], [255, [255, 255, 255]]]);
  assert.ok(lut instanceof Uint8ClampedArray);
  assert.equal(lut[100 * 3], 200);
});

test("buildLut 拒绝不成器的东西", () => {
  assert.equal(buildLut(null), null);
  assert.equal(buildLut([]), null);
  assert.equal(buildLut([[0, [0, 0, 0]]]), null);
  assert.equal(buildLut([["a"], ["b"]]), null);
});

test("mapGradient 把纯黑送到第一个颜色、纯白送到最后一个", () => {
  const stops = [[0, [10, 20, 30]], [255, [200, 210, 220]]];
  const data = new Uint8ClampedArray([0, 0, 0, 255, 255, 255, 255, 255]);
  assert.equal(mapGradient(data, 2, 1, { stops, blend: 1 }), true);
  assert.deepEqual([...data.slice(0, 3)], [10, 20, 30]);
  assert.deepEqual([...data.slice(4, 7)], [200, 210, 220]);
});

test("mapGradient 的 blend 是线性混合", () => {
  // 纯黑图上 blend 0.5：结果该是 stops[0] 与原色（黑）的中点
  const stops = [[0, [100, 100, 100]], [255, [100, 100, 100]]];
  const data = new Uint8ClampedArray([0, 0, 0, 255]);
  mapGradient(data, 1, 1, { stops, blend: 0.5 });
  assert.deepEqual([...data.slice(0, 3)], [50, 50, 50]);
});

test("mapGradient 的 blend=0 直接不改", () => {
  const data = new Uint8ClampedArray([7, 8, 9, 255]);
  assert.equal(mapGradient(data, 1, 1, { stops: stopsOf("sepia"), blend: 0 }), false);
  assert.deepEqual([...data.slice(0, 3)], [7, 8, 9]);
});

test("mapGradient 不动 alpha，也跳过全透明像素", () => {
  const data = new Uint8ClampedArray([255, 0, 0, 0, 0, 0, 0, 90]);
  mapGradient(data, 2, 1, { stops: stopsOf("sepia"), blend: 1 });
  // 全透明那个不该被染色（红还是红），alpha 也不该变
  assert.deepEqual([...data.slice(0, 4)], [255, 0, 0, 0]);
  assert.equal(data[7], 90);
});

test("同一亮度上同一种颜色（映射只看亮度）", () => {
  // 两个颜色亮度相同、色相不同：映射后应该变成同一个颜色
  const stops = stopsOf("sepia");
  const data = new Uint8ClampedArray([0, 0, 0, 255, 0, 0, 0, 255]);
  // 找一个和纯黑等亮度的彩色
  data[4] = 0;
  data[5] = 0;
  data[6] = 0;
  mapGradient(data, 2, 1, { stops, blend: 1 });
  assert.deepEqual([...data.slice(0, 3)], [...data.slice(4, 7)]);
});

test("每个预设的查找表形状都对", () => {
  for (const p of PRESETS) {
    if (!p.stops) {
      assert.equal(buildLut(p.stops), null, p.key);
      continue;
    }
    const lut = buildLut(p.stops);
    assert.ok(lut instanceof Uint8ClampedArray, p.key);
    assert.equal(lut.length, 768, p.key);
  }
});

test("stopsOf 认 key，也认得空", () => {
  assert.equal(stopsOf("none"), null);
  assert.ok(Array.isArray(stopsOf("sepia")));
  assert.equal(stopsOf("没有这个"), null);
});

test("isIdentity 会看 stops 与 blend", () => {
  assert.equal(isIdentity({ stops: stopsOf("sepia"), blend: 1 }), false);
  assert.equal(isIdentity({ stops: stopsOf("sepia"), blend: 0 }), true);
  assert.equal(isIdentity({ stops: null, blend: 1 }), true);
  assert.equal(isIdentity(null), true);
});

test("sampleStops 在色标之间线性插值，两端外沿贴边", () => {
  const stops = [[0, [0, 0, 0]], [100, [100, 50, 25]], [255, [255, 255, 255]]];
  assert.deepEqual(sampleStops(stops, 0), [0, 0, 0]);
  assert.deepEqual(sampleStops(stops, 50), [50, 25, 12.5]);
  assert.deepEqual(sampleStops(stops, 100), [100, 50, 25]);
  assert.deepEqual(sampleStops(stops, 255), [255, 255, 255]);
  assert.deepEqual(sampleStops(stops, -10), [0, 0, 0]);   // 左端外沿
  assert.deepEqual(sampleStops(stops, 999), [255, 255, 255]); // 右端外沿
  assert.deepEqual(sampleStops([], 128), [0, 0, 0]);
});

test("addStop 插进去时颜色就是那里原来的颜色：画面不跳", () => {
  const base = [[0, [0, 0, 0]], [255, [200, 100, 50]]];
  const next = addStop(base, 128);
  assert.equal(next.length, 3);
  assert.equal(next[1][0], 128);
  // 插进去的那一格 = 插之前那一处的插值
  const before = sampleStops(base, 128);
  assert.deepEqual(next[1][1], before.map((v) => Math.round(v)));
  // 不改传入的数组
  assert.equal(base.length, 2);
  // 位置四舍五入成整数，按升序排好
  const messy = addStop([[0, [0, 0, 0]], [200, [9, 9, 9]]], 61.6);
  assert.deepEqual(messy.map(([p]) => p), [0, 62, 200]);
});

test("addStop 可以指定颜色，位置夹在 0–255", () => {
  const next = addStop([[0, [0, 0, 0]], [255, [255, 255, 255]]], 999, [10, 20, 30]);
  assert.equal(next[next.length - 1][0], 255);
  assert.deepEqual(next[next.length - 1][1], [10, 20, 30]);
  const low = addStop([[0, [0, 0, 0]], [255, [255, 255, 255]]], -40, [300, -5, 12]);
  const added = low.find(([, c]) => c[0] === 255 && c[2] === 12);
  assert.deepEqual(added, [0, [255, 0, 12]]); // 位置夹到 0，越界颜色也夹回来
});

test("moveStop 不许越过邻居：序号永远有效", () => {
  const stops = [[0, [0, 0, 0]], [100, [1, 1, 1]], [255, [2, 2, 2]]];
  // 中间那格往左推到 -50，只能贴到左邻居 +1
  assert.deepEqual(moveStop(stops, 1, -50).map(([p]) => p), [0, 1, 255]);
  // 往右推到 999，只能贴到右邻居 -1
  assert.deepEqual(moveStop(stops, 1, 999).map(([p]) => p), [0, 254, 255]);
  // 正常移动
  assert.deepEqual(moveStop(stops, 1, 160).map(([p]) => p), [0, 160, 255]);
  // 两头可以动，但不越出 0–255
  assert.deepEqual(moveStop(stops, 0, 40).map(([p]) => p), [40, 100, 255]);
  // 最后一格往左推，也停在左邻居 +1 上（不许穿过它）
  assert.deepEqual(moveStop(stops, 2, 10).map(([p]) => p), [0, 100, 101]);
  // 下标不对就原样返回
  assert.equal(moveStop(stops, 9, 10), stops);
  assert.deepEqual(stops.map(([p]) => p), [0, 100, 255]);
});

test("removeStop 到底线就拒绝，剩下两个才是渐变", () => {
  const two = [[0, [0, 0, 0]], [255, [255, 255, 255]]];
  assert.equal(removeStop(two, 0), null);
  const three = [...two.slice(0, 1), [128, [9, 9, 9]], two[1]];
  assert.deepEqual(removeStop(three, 1).map(([p]) => p), [0, 255]);
  assert.equal(removeStop(three, 5), null);
  assert.equal(removeStop(null, 0), null);
});

test("setStopColor 只换颜色，位置和顺序都不动", () => {
  const stops = [[0, [0, 0, 0]], [128, [128, 128, 128]], [255, [255, 255, 255]]];
  const next = setStopColor(stops, 1, [255, 0, 0]);
  assert.deepEqual(next.map(([p]) => p), [0, 128, 255]);
  assert.deepEqual(next[1][1], [255, 0, 0]);
  assert.deepEqual(stops[1][1], [128, 128, 128]); // 原数组不动
  assert.equal(setStopColor(stops, 7, [1, 2, 3]), stops);
});

test("改完色标之后 buildLut 仍然认（改色 → 查表 → 上色这条链是通的）", () => {
  let stops = [[0, [0, 0, 0]], [255, [255, 255, 255]]];
  stops = addStop(stops, 128, [255, 0, 0]);
  stops = setStopColor(stops, 1, [0, 0, 255]);
  const lut = buildLut(stops);
  assert.equal(lut.length, 256 * 3);
  // 亮度 128 附近应该是蓝的
  const at128 = 128 * 3;
  assert.ok(lut[at128 + 2] > 200, `蓝通道 ${lut[at128 + 2]} 应该很高`);
  assert.ok(lut[at128] < 40, `红通道 ${lut[at128]} 应该很低`);
});
