import assert from "node:assert/strict";
import test from "node:test";

import {
  DEFAULT,
  FLAT_LEVEL,
  FLAT_RATIO,
  MAX_GRID,
  MAX_RADIUS,
  METRIC_KEYS,
  METRICS,
  MIN_GRID,
  MIN_RADIUS,
  analyze,
  boxBlur,
  energy,
  extremes,
  falseColor,
  field,
  fieldOf,
  focusPoint,
  gridField,
  luma,
  normalize,
  paint,
  verdict,
} from "../src/core/depthmap.js";

/** 造一张图：左半边高频噪声（"清楚"），右半边平涂（"糊"）。 */
function halfSharp(w = 64, h = 64) {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const i = (y * w + x) * 4;
      const v = x < w / 2 ? ((x * 7 + y * 13) % 2 ? 240 : 16) : 128;
      d[i] = v;
      d[i + 1] = v;
      d[i + 2] = v;
      d[i + 3] = 255;
    }
  }
  return d;
}

/** 全平的一张图。 */
function flat(w = 32, h = 32, v = 128) {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i += 1) {
    d[i * 4] = v;
    d[i * 4 + 1] = v;
    d[i * 4 + 2] = v;
    d[i * 4 + 3] = 255;
  }
  return d;
}

test("normalize：夹范围、认枚举、坏值回落", () => {
  const a = normalize({ radius: 99, grid: 2, metric: "nope" });
  assert.equal(a.radius, MAX_RADIUS);
  assert.equal(a.grid, MIN_GRID);
  assert.equal(a.metric, DEFAULT.metric);

  const b = normalize({ radius: -3, grid: 999, metric: "focus", invert: 1 });
  assert.equal(b.radius, MIN_RADIUS);
  assert.equal(b.grid, MAX_GRID);
  assert.equal(b.metric, "focus");
  assert.equal(b.invert, true);

  assert.deepEqual(normalize(), { ...DEFAULT });
  assert.equal(normalize({ grid: 24.4 }).grid, 24);
});

test("METRICS 三个都有中文名，键能对上", () => {
  assert.equal(METRICS.length, 3);
  for (const [k, label] of METRICS) {
    assert.ok(METRIC_KEYS.includes(k));
    assert.ok(label.length >= 3);
  }
});

test("luma：三通道加权，灰阶图等于它自己", () => {
  const d = flat(4, 4, 200);
  const l = luma(d, 4, 4);
  assert.equal(l.length, 16);
  assert.ok(Math.abs(l[0] - 200) < 0.5);
});

test("boxBlur：平图模糊之后还是平的", () => {
  const src = new Float32Array(36).fill(77);
  const out = boxBlur(src, 6, 6, 2);
  for (const v of out) assert.ok(Math.abs(v - 77) < 1e-4);
});

test("boxBlur：边界夹取，不会出现 NaN", () => {
  const src = new Float32Array(25);
  src[0] = 255;
  const out = boxBlur(src, 5, 5, 3);
  for (const v of out) assert.ok(Number.isFinite(v));
  assert.ok(out[0] > out[24], "左上角那个亮点应该把邻居带亮");
});

test("energy：清晰的一半能量高", () => {
  const d = halfSharp();
  const l = luma(d, 64, 64);
  const e = energy(l, 64, 64, { metric: "sharp", radius: 2 });
  const left = e[32 * 64 + 10];
  const right = e[32 * 64 + 50];
  assert.ok(left > right * 4, `左 ${left} 应该远大于右 ${right}`);
});

test("energy：数值是绝对灰度级，不是归一化的 0..1", () => {
  const d = halfSharp();
  const l = luma(d, 64, 64);
  const e = energy(l, 64, 64, { metric: "sharp", radius: 2 });
  const peak = Math.max(...e);
  assert.ok(peak > 5, `黑白棋盘格的局部对比应该有好几级，实际 ${peak}`);
  assert.ok(peak < 260);
});

test("energy：focus 度量比 sharp 更宽容（多尺度取最大）", () => {
  const d = halfSharp();
  const l = luma(d, 64, 64);
  const a = energy(l, 64, 64, { metric: "sharp", radius: 2 });
  const b = energy(l, 64, 64, { metric: "focus", radius: 2 });
  const sum = (arr) => arr.reduce((s, v) => s + v, 0);
  assert.ok(sum(b) >= sum(a));
});

test("energy：tone 度量压低暗部权重", () => {
  const w = 16;
  const bright = new Float32Array(w * w).fill(200);
  const dark = new Float32Array(w * w).fill(20);
  for (let i = 0; i < w * w; i += 2) {
    bright[i] += 30;
    dark[i] += 30;
  }
  const eb = energy(bright, w, w, { metric: "tone", radius: 1 });
  const ed = energy(dark, w, w, { metric: "tone", radius: 1 });
  assert.ok(Math.max(...eb) > Math.max(...ed));
});

test("analyze：一次给出绝对能量与归一化的场", () => {
  const d = halfSharp();
  const r = analyze(d, 64, 64, { metric: "sharp", radius: 2 });
  assert.equal(r.energy.length, 64 * 64);
  assert.equal(r.field.length, 64 * 64);
  assert.equal(r.lum.length, 64 * 64);
  for (const v of r.field) assert.ok(v >= 0 && v <= 1 && Number.isFinite(v));
  assert.ok(Math.max(...r.energy) > 5);
});

test("field：归一化到 0..1，整幅平的时候全 0 不出 NaN", () => {
  const d = halfSharp();
  const f = field(d, 64, 64, { metric: "sharp", radius: 2 });
  for (const v of f) {
    assert.ok(Number.isFinite(v));
    assert.ok(v >= 0 && v <= 1);
  }
  assert.ok(Math.max(...f) > 0.9, "98 分位归一之后应该摸到 1 附近");

  const z = field(flat(), 32, 32, {});
  for (const v of z) assert.equal(v, 0);
});

test("fieldOf：invert 把场翻过来", () => {
  const e = new Float32Array([0, 1, 2, 3, 4]);
  const a = fieldOf(e, false);
  const b = fieldOf(e, true);
  for (let i = 0; i < a.length; i += 1) {
    assert.ok(Math.abs(a[i] + b[i] - 1) < 1e-6);
  }
});

test("gridField：格子数、均值、极值自洽", () => {
  const d = halfSharp();
  const e = analyze(d, 64, 64, { metric: "sharp", radius: 2 }).energy;
  const map = gridField(e, 64, 64, 16);
  assert.equal(map.grid, 16);
  assert.equal(map.avg.length, 256);
  assert.ok(map.max > map.min);
  assert.ok(map.mean > 0 && map.mean < map.max);
  // 左半边格子的均值应该整体高于右半边（取中间那一行，避开上下边缘）
  const left = [0, 1, 2, 3, 4, 5, 6, 7].map((cx) => map.avg[7 * 16 + cx]);
  const right = [8, 9, 10, 11, 12, 13, 14, 15].map((cx) => map.avg[7 * 16 + cx]);
  assert.ok(Math.min(...left) > Math.max(...right));
});

test("gridField：grid 被夹到合法范围", () => {
  const e = new Float32Array(64 * 64).fill(0.5);
  assert.equal(gridField(e, 64, 64, 1).grid, MIN_GRID);
  assert.equal(gridField(e, 64, 64, 999).grid, MAX_GRID);
});

test("extremes：最远最近的格子对得上，倍数跟着给", () => {
  const e = new Float32Array(64 * 64).fill(1);
  for (let y = 0; y < 64; y += 1) for (let x = 0; x < 16; x += 1) e[y * 64 + x] = 9;
  const map = gridField(e, 64, 64, 16);
  const ex = extremes(map);
  assert.ok(ex.near.x < 4, `最近的应该在左边，实际 x=${ex.near.x}`);
  assert.ok(ex.far.x >= 4);
  assert.ok(Math.abs(ex.ratio - 9) < 1e-3);
});

test("extremes：最糊那格接近 0 时倍数是 Infinity，不是 NaN", () => {
  const e = new Float32Array(24 * 24);
  e[0] = 5;
  const map = gridField(e, 24, 24, 12);
  const ex = extremes(map);
  assert.equal(ex.ratio, Infinity);
  assert.ok(Number.isFinite(ex.spread));
});

test("focusPoint：重心落在清楚的那一半", () => {
  const d = halfSharp();
  const f = field(d, 64, 64, { metric: "sharp", radius: 2 });
  const p = focusPoint(f, 64, 64);
  assert.ok(p.x < 32, `重心 x=${p.x} 应该落在左半`);
  assert.ok(p.strength > 0.5);
});

test("paint：inverted 只是把配色反过来，不动场本身", () => {
  const f = new Float32Array([0, 0.25, 0.75, 1]);
  const a = paint(f, 2, 2, false);
  const b = paint(f, 2, 2, true);
  for (let i = 0; i < 4; i += 1) {
    const base = falseColor(f[i]);
    const flip = falseColor(1 - f[i]);
    assert.deepEqual([a[i * 4], a[i * 4 + 1], a[i * 4 + 2]], base);
    assert.deepEqual([b[i * 4], b[i * 4 + 1], b[i * 4 + 2]], flip);
  }
  // 原场没被改
  assert.deepEqual([...f], [0, 0.25, 0.75, 1]);
});

test("focusPoint：全黑的场给 0，不除零", () => {
  const p = focusPoint(new Float32Array(100), 10, 10);
  assert.deepEqual(p, { x: 0, y: 0, strength: 0 });
});

test("falseColor：两端与中点", () => {
  assert.deepEqual(falseColor(0), [32, 64, 180]);
  assert.deepEqual(falseColor(0.5), [70, 190, 140]);
  assert.deepEqual(falseColor(1), [235, 90, 40]);
  assert.deepEqual(falseColor(-5), falseColor(0));
  assert.deepEqual(falseColor(9), falseColor(1));
  assert.deepEqual(falseColor(Number.NaN), falseColor(0));
});

test("falseColor：越界值被夹住，通道都在 0..255", () => {
  for (const v of [-1, 0, 0.13, 0.5, 0.77, 1, 2]) {
    for (const c of falseColor(v)) {
      assert.ok(c >= 0 && c <= 255 && Number.isInteger(c));
    }
  }
});

test("paint：产出一整张不透明 RGBA", () => {
  const f = new Float32Array([0, 0.5, 1, 0.25]);
  const px = paint(f, 2, 2);
  assert.equal(px.length, 16);
  for (let i = 3; i < 16; i += 4) assert.equal(px[i], 255);
  assert.deepEqual([px[0], px[1], px[2]], falseColor(0));
  assert.deepEqual([px[12], px[13], px[14]], falseColor(0.25));
});

test("verdict：平图说没有细节，不硬编故事", () => {
  const e = new Float32Array(32 * 32);
  const map = gridField(e, 32, 32, 12);
  const s = verdict(map, null);
  assert.ok(s.includes("都没有细节"), s);
  assert.ok(!s.includes("证明"), "措辞不能越界");
  assert.ok(map.max < FLAT_LEVEL);
});

test("verdict：层次不足时报倍数，够层次时报位置", () => {
  // 差一点点：max/min 比小于 FLAT_RATIO
  const even = new Float32Array(24 * 24).fill(10);
  for (let i = 0; i < 12; i += 1) even[i] = 12;
  const s1 = verdict(gridField(even, 24, 24, 12), null);
  assert.ok(s1.includes("没有明显的景深层次"), s1);
  assert.ok(12 / 10 < FLAT_RATIO);

  const d = halfSharp();
  const r = analyze(d, 64, 64, { metric: "sharp", radius: 2 });
  const map = gridField(r.energy, 64, 64, 12);
  const p = focusPoint(r.field, 64, 64);
  const s2 = verdict(map, { x: p.x / 64, y: p.y / 64 });
  assert.ok(s2.includes("最清楚"), s2);
  assert.ok(s2.includes("倍"), s2);
  assert.ok(s2.includes("线索"), "必须说清只是线索");
});
