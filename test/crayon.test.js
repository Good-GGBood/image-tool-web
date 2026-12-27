import test from "node:test";
import assert from "node:assert/strict";

import {
  DEFAULT,
  MIN_COLORS,
  MAX_COLORS,
  MIN_GRAIN,
  MAX_GRAIN,
  MIN_PRESSURE,
  MAX_PRESSURE,
  MIN_PAPER,
  MAX_PAPER,
  PRESETS,
  normalize,
  isIdentity,
  presetOf,
  paperColor,
  toothMap,
  crayon,
} from "../src/core/crayon.js";

/** 造一张 w×h 的图，fn(x,y) 返回 [r,g,b]。 */
function image(w, h, fn) {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const [r, g, b] = fn(x, y);
      const i = (y * w + x) * 4;
      d[i] = r;
      d[i + 1] = g;
      d[i + 2] = b;
      d[i + 3] = 255;
    }
  }
  return d;
}

const at = (d, w, x, y) => Array.from(d.slice((y * w + x) * 4, (y * w + x) * 4 + 4));
const mean = (d, w, h) => {
  let s = 0;
  for (let i = 0; i < w * h; i++) s += (d[i * 4] + d[i * 4 + 1] + d[i * 4 + 2]) / 3;
  return s / (w * h);
};
const distinct = (d, w, h) => {
  const set = new Set();
  for (let i = 0; i < w * h; i++) set.add((d[i * 4] << 16) | (d[i * 4 + 1] << 8) | d[i * 4 + 2]);
  return set.size;
};

test("常量自洽", () => {
  assert.ok(MIN_COLORS < MAX_COLORS);
  assert.ok(MIN_GRAIN < MAX_GRAIN);
  assert.ok(MIN_PRESSURE < MAX_PRESSURE);
  assert.ok(MIN_PAPER < MAX_PAPER);
  assert.equal(PRESETS[0].amount, 0, "第一条预设必须是「不画」");
  const keys = PRESETS.map((p) => p.key);
  for (const k of ["none", "kid", "pastel", "rough", "old"]) assert.ok(keys.includes(k), k);
});

test("默认参数等于没动过", () => {
  assert.equal(isIdentity(DEFAULT), true);
  assert.equal(isIdentity(), true);
  assert.equal(isIdentity(undefined), true);
});

test("不传参数不产生任何像素变化", () => {
  const d = image(24, 16, (x, y) => [x * 8, y * 12, 90]);
  const before = Array.from(d);
  const r = crayon(d, 24, 16);
  assert.deepEqual(Array.from(d), before);
  assert.equal(r.touched, 0);
});

test("normalize 把越界值夹回区间", () => {
  const o = normalize({ amount: 500, colors: 99, grain: -20, pressure: 400, paper: -5, seed: -3 });
  assert.equal(o.amount, 100);
  assert.equal(o.colors, MAX_COLORS);
  assert.equal(o.grain, MIN_GRAIN);
  assert.equal(o.pressure, MAX_PRESSURE);
  assert.equal(o.paper, MIN_PAPER);
  assert.equal(o.seed, 3, "seed 取绝对值");
});

test("normalize 对空值与坏值退回默认", () => {
  const o = normalize({ amount: null, colors: "", grain: undefined, pressure: NaN, paper: "abc" });
  assert.equal(o.amount, DEFAULT.amount);
  assert.equal(o.colors, DEFAULT.colors);
  assert.equal(o.grain, DEFAULT.grain);
  assert.equal(o.pressure, DEFAULT.pressure);
  assert.equal(o.paper, DEFAULT.paper);
});

test("只有强度大于 0 才算动过", () => {
  assert.equal(isIdentity({ amount: 0 }), true);
  assert.equal(isIdentity({ amount: 0.4 }), true);
  assert.equal(isIdentity({ amount: 1 }), false);
  assert.equal(isIdentity({ amount: 60, colors: 3 }), false);
});

test("presetOf 取到对应预设，未知键回落到不画", () => {
  const kid = presetOf("kid");
  assert.equal(kid.colors, 5);
  assert.equal(kid.amount, 100);
  const none = presetOf("no-such-key");
  assert.equal(none.amount, 0);
  assert.equal(presetOf(undefined).amount, 0);
});

test("纸色随 paper 变亮，且是暖白不是纯白", () => {
  const dark = paperColor(0);
  const light = paperColor(100);
  assert.ok(light[0] > dark[0] && light[1] > dark[1] && light[2] > dark[2]);
  assert.ok(light[0] > light[2], "纸偏暖：红 > 蓝");
  assert.ok(light[0] <= 255);
});

test("纸齿图在 0..1 之间，同种子一致、异种子不同", () => {
  const a = toothMap(40, 30, 50, 7);
  const b = toothMap(40, 30, 50, 7);
  const c = toothMap(40, 30, 50, 8);
  for (const v of a) assert.ok(v >= 0 && v <= 1, `越界 ${v}`);
  assert.deepEqual(Array.from(a), Array.from(b));
  assert.notDeepEqual(Array.from(a), Array.from(c));
});

test("纸齿以 0.5 为中心，不是一路压低", () => {
  const t = toothMap(60, 60, 50, 3);
  let s = 0;
  for (const v of t) s += v;
  const m = s / t.length;
  assert.ok(m > 0.42 && m < 0.58, `均值应在 0.5 附近，实际 ${m.toFixed(3)}`);
  let hi = 0;
  let lo = 1;
  for (const v of t) {
    if (v > hi) hi = v;
    if (v < lo) lo = v;
  }
  assert.ok(hi > 0.85 && lo < 0.15, `要有明暗两头，实际 ${lo.toFixed(2)}..${hi.toFixed(2)}`);
});

test("强度 0 逐字节不动", () => {
  const d = image(20, 14, (x, y) => [x * 10, y * 15, 120]);
  const before = Array.from(d);
  crayon(d, 20, 14, { ...DEFAULT, amount: 0 });
  assert.deepEqual(Array.from(d), before);
});

test("颜色档数越少，画面上的颜色越少", () => {
  const src = image(40, 30, (x, y) => [x * 6, y * 8, 200 - x]);
  const few = src.slice();
  const many = src.slice();
  crayon(few, 40, 30, { ...DEFAULT, amount: 100, colors: 3 });
  crayon(many, 40, 30, { ...DEFAULT, amount: 100, colors: 16 });
  assert.ok(distinct(few, 40, 30) < distinct(many, 40, 30), "量化档数少的一定颜色更少");
});

test("纸孔露出来的是纸色，不是原图", () => {
  // 满压力下纸孔几乎为零，用中等压力让孔露出来；原图很暗，纸是亮白
  const d = image(40, 30, () => [20, 20, 20]);
  const r = crayon(d, 40, 30, { ...DEFAULT, amount: 100, pressure: 40, paper: 100, grain: 60 });
  assert.ok(r.holes > 0.1, `应该有纸孔，实际 ${r.holes.toFixed(3)}`);
  // 亮起来的像素说明露的是纸（暗原图本身不会变亮）
  let bright = 0;
  for (let i = 0; i < 40 * 30; i++) if (d[i * 4] > 120) bright++;
  assert.ok(bright > 40 * 30 * 0.05, `纸孔要比原图亮，实际亮像素 ${bright}`);
});

test("纸色越亮整体越亮", () => {
  const a = image(30, 24, () => [90, 110, 150]);
  const b = a.slice();
  crayon(a, 30, 24, { ...DEFAULT, amount: 100, pressure: 60, paper: 0 });
  crayon(b, 30, 24, { ...DEFAULT, amount: 100, pressure: 60, paper: 100 });
  assert.ok(mean(b, 30, 24) > mean(a, 30, 24), "亮纸应该更亮");
});

test("压力越大纸孔越少", () => {
  const rates = [10, 50, 90].map((pressure) => {
    const d = image(40, 30, () => [120, 120, 130]);
    return crayon(d, 40, 30, { ...DEFAULT, amount: 100, pressure, grain: 60 }).holes;
  });
  assert.ok(rates[0] > rates[1], `轻压孔更多：${rates.map((v) => v.toFixed(3))}`);
  assert.ok(rates[1] > rates[2], `重压孔更少：${rates.map((v) => v.toFixed(3))}`);
});

test("粗纸的纸孔比平纸多", () => {
  const smooth = image(40, 30, () => [120, 120, 130]);
  const rough = smooth.slice();
  const a = crayon(smooth, 40, 30, { ...DEFAULT, amount: 100, pressure: 55, grain: 0 });
  const b = crayon(rough, 40, 30, { ...DEFAULT, amount: 100, pressure: 55, grain: 90 });
  assert.ok(b.holes > a.holes, `粗纸应该更透：平滑 ${a.holes.toFixed(3)} / 粗 ${b.holes.toFixed(3)}`);
});

test("亮度交界处蜡更实（边缘被刮过去）", () => {
  const flat = image(48, 32, () => [130, 130, 140]);
  // 8 像素宽的竖条：梯度落在条边上，且不会像 1 像素棋盘那样被一左一右抵掉
  const striped = image(48, 32, (x) => [Math.floor(x / 8) % 2 ? 60 : 200, 130, 140]);
  const o = { ...DEFAULT, amount: 100, pressure: 45, grain: 70 };
  const a = crayon(flat, 48, 32, o);
  const b = crayon(striped, 48, 32, o);
  assert.ok(b.holes < a.holes, `有边的地方孔更少：平 ${a.holes.toFixed(3)} / 条 ${b.holes.toFixed(3)}`);
});

test("强度是混合，不是替换", () => {
  const values = [0, 40, 80, 100].map((amount) => {
    const d = image(30, 24, () => [80, 120, 180]);
    crayon(d, 30, 24, { ...DEFAULT, amount, pressure: 70 });
    return mean(d, 30, 24);
  });
  for (let i = 1; i < values.length; i++) {
    assert.ok(values[i] > values[i - 1], `强度越大越接近蜡笔：${values.map((v) => v.toFixed(1))}`);
  }
});

test("不动 alpha", () => {
  const d = image(20, 16, (x, y) => [x * 10, y * 12, 100]);
  for (let i = 0; i < 20 * 16; i++) d[i * 4 + 3] = i % 5 === 0 ? 128 : 255;
  const before = [];
  for (let i = 0; i < 20 * 16; i++) before.push(d[i * 4 + 3]);
  crayon(d, 20, 16, { ...DEFAULT, amount: 100 });
  for (let i = 0; i < 20 * 16; i++) assert.equal(d[i * 4 + 3], before[i]);
});

test("完全透明的像素不碰", () => {
  const d = image(16, 12, () => [200, 60, 40]);
  for (let i = 0; i < 16 * 12; i++) d[i * 4 + 3] = 0;
  const before = Array.from(d);
  crayon(d, 16, 12, { ...DEFAULT, amount: 100 });
  assert.deepEqual(Array.from(d), before);
});

test("坏输入不崩", () => {
  assert.doesNotThrow(() => crayon(null, 10, 10, DEFAULT));
  assert.doesNotThrow(() => crayon(new Uint8ClampedArray(4), 10, 10, DEFAULT));
  const d = image(10, 8, () => [100, 100, 100]);
  assert.doesNotThrow(() => crayon(d, 0, 0, DEFAULT));
  assert.doesNotThrow(() => crayon(d, 10, 8, { amount: "x", colors: null }));
});

test("同样的参数跑两次结果一致", () => {
  const a = image(24, 18, (x, y) => [x * 9, y * 11, 140]);
  const b = a.slice();
  crayon(a, 24, 18, { ...DEFAULT, amount: 100, seed: 12 });
  crayon(b, 24, 18, { ...DEFAULT, amount: 100, seed: 12 });
  assert.deepEqual(Array.from(a), Array.from(b));
});

test("极值参数不崩也不出界", () => {
  const d = image(28, 20, (x, y) => [x * 8, 255 - y * 10, 30]);
  assert.doesNotThrow(() => crayon(d, 28, 20, { amount: 100, colors: 3, grain: 0, pressure: 0, paper: 0, seed: 0 }));
  assert.doesNotThrow(() => crayon(d, 28, 20, { amount: 100, colors: 16, grain: 100, pressure: 100, paper: 100, seed: 99999 }));
  for (let i = 0; i < d.length; i++) {
    assert.ok(d[i] >= 0 && d[i] <= 255, `越界 ${d[i]}`);
  }
});

test("返回统计里带着纸色与档数", () => {
  const d = image(20, 16, () => [110, 110, 110]);
  const r = crayon(d, 20, 16, { ...DEFAULT, amount: 100, colors: 6, paper: 40 });
  assert.equal(r.colors, 6);
  assert.equal(r.paper.length, 3);
  assert.ok(r.touched > 0);
  assert.ok(r.holes >= 0 && r.holes <= 1);
});

test("冷色原图不会被染成暖色", () => {
  // 蜡色只保留色相偏差、纸只从孔里透出来，蓝还是蓝
  const d = image(24, 20, () => [40, 90, 200]);
  crayon(d, 24, 20, { ...DEFAULT, amount: 100, pressure: 80, paper: 100, grain: 40 });
  assert.ok(at(d, 24, 12, 10)[2] > at(d, 24, 12, 10)[0], "蓝通道仍然大于红通道");
});
