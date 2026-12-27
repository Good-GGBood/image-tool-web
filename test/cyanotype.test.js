import test from "node:test";
import assert from "node:assert/strict";

import {
  DEFAULT,
  PRESETS,
  MIN_EXPOSURE,
  MAX_CONTRAST,
  MAX_SEED,
  PAPER_BASE,
  cyanotype,
  densityAt,
  gammaOf,
  isIdentity,
  normalize,
  presetOf,
  rampAt,
} from "../src/core/cyanotype.js";

/** 造一张 RGBA 图：fill 可以是数字、`[r,g,b,a]`，或者 `(x,y) => 值`。 */
function image(w, h, fill) {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const p = (y * w + x) << 2;
      const v = typeof fill === "function" ? fill(x, y) : fill;
      if (Array.isArray(v)) {
        d[p] = v[0];
        d[p + 1] = v[1];
        d[p + 2] = v[2];
        d[p + 3] = v.length > 3 ? v[3] : 255;
      } else {
        d[p] = d[p + 1] = d[p + 2] = v;
        d[p + 3] = 255;
      }
    }
  }
  return d;
}

function at(d, w, x, y) {
  const p = (y * w + x) << 2;
  return [d[p], d[p + 1], d[p + 2], d[p + 3]];
}

/** 从左到右 0→255 的灰阶条。 */
function ramp(w = 60, h = 12) {
  return image(w, h, (x) => Math.round((x / (w - 1)) * 255));
}

const ON = { ...DEFAULT, amount: 100 };
const PLAIN = { ...ON, fiber: 0, brush: 0 };

test("normalize 把越界值夹回范围", () => {
  const o = normalize({ amount: 300, exposure: -400, contrast: 999, paper: -5, fiber: 200, brush: -3, seed: 1000 });
  assert.equal(o.amount, 100);
  assert.equal(o.exposure, MIN_EXPOSURE);
  assert.equal(o.contrast, MAX_CONTRAST);
  assert.equal(o.paper, 0);
  assert.equal(o.fiber, 100);
  assert.equal(o.brush, 0);
  assert.equal(o.seed, MAX_SEED);
});

test("normalize 把空串和 null 当成没给", () => {
  const o = normalize({ contrast: "", paper: null, fiber: undefined, brush: "abc" });
  assert.equal(o.contrast, DEFAULT.contrast);
  assert.equal(o.paper, DEFAULT.paper);
  assert.equal(o.fiber, DEFAULT.fiber);
  assert.equal(o.brush, DEFAULT.brush);
});

test("normalize 不传参给全套默认值", () => {
  assert.deepEqual(normalize(), { ...DEFAULT });
  assert.deepEqual(normalize(undefined), { ...DEFAULT });
});

test("isIdentity 只看强度", () => {
  assert.equal(isIdentity(DEFAULT), true);
  assert.equal(isIdentity({ amount: 0.4 }), true);
  assert.equal(isIdentity({ amount: 3 }), false);
  assert.equal(isIdentity({ exposure: 80, paper: 90 }), true);
});

test("presetOf 命中预设、认不出的返回 null", () => {
  const deep = presetOf("deep");
  assert.ok(deep);
  assert.equal(deep.amount, 100);
  assert.ok(deep.exposure > 0);
  assert.equal(presetOf("nope"), null);
  assert.equal(presetOf(undefined), null);
});

test("PRESETS 的第一条是恒等，其余都开着强度", () => {
  assert.ok(PRESETS.length >= 4);
  assert.equal(isIdentity(PRESETS[0]), true);
  for (const p of PRESETS.slice(1)) assert.ok(p.amount > 0, p.key);
});

test("rampAt 两端是纸和藏青，越界按端点夹", () => {
  assert.deepEqual(rampAt(0), PAPER_BASE);
  const dark = rampAt(1);
  assert.ok(dark[0] < dark[1] && dark[1] < dark[2], "藏青是蓝最亮、红最暗");
  assert.ok(dark[2] < 80, "不是饱和宝蓝");
  assert.deepEqual(rampAt(-3), PAPER_BASE);
  assert.deepEqual(rampAt(9), dark);
});

test("rampAt 随密度单调变暗", () => {
  let prev = 999;
  for (let i = 0; i <= 20; i++) {
    const v = rampAt(i / 20)[2];
    assert.ok(v <= prev, `第 ${i} 档蓝通道 ${v} 比上一档还亮`);
    prev = v;
  }
});

test("gammaOf 反差越大越小", () => {
  assert.ok(gammaOf(0) > gammaOf(55));
  assert.ok(gammaOf(55) > gammaOf(100));
  assert.ok(gammaOf(100) > 0.5 && gammaOf(0) < 2, "gamma 不许跑出可用区间");
});

test("densityAt 白纸最浅、全黑最深、中间单调", () => {
  const white = densityAt(255, PLAIN);
  const black = densityAt(0, PLAIN);
  assert.ok(white < 0.1, `白纸密度 ${white} 太高`);
  assert.ok(black > 0.95, `全黑密度 ${black} 太浅`);
  let prev = 2;
  for (const v of [0, 51, 102, 153, 204, 255]) {
    const d = densityAt(v, PLAIN);
    assert.ok(d < prev, `亮度 ${v} 的密度没往下走`);
    prev = d;
  }
});

test("曝光越大整幅越沉", () => {
  for (const v of [64, 128, 192]) {
    const lo = densityAt(v, { ...PLAIN, exposure: -40 });
    const mid = densityAt(v, { ...PLAIN, exposure: 0 });
    const hi = densityAt(v, { ...PLAIN, exposure: 60 });
    assert.ok(lo < mid && mid < hi, `亮度 ${v}：${lo} / ${mid} / ${hi}`);
  }
});

test("反差只压中间调，两端基本不动", () => {
  const soft = densityAt(128, { ...PLAIN, contrast: 20 });
  const hard = densityAt(128, { ...PLAIN, contrast: 90 });
  assert.ok(hard > soft + 0.1, `中间调 ${soft} → ${hard} 差得不够`);
  assert.ok(Math.abs(densityAt(255, { ...PLAIN, contrast: 90 }) - densityAt(255, { ...PLAIN, contrast: 20 })) < 0.01);
});

test("强度是 0 时一个字节都不改", () => {
  const d = ramp();
  const copy = d.slice();
  const res = cyanotype(d, 60, 12, { ...DEFAULT });
  assert.equal(res.touched, 0);
  for (let i = 0; i < d.length; i++) assert.equal(d[i], copy[i]);
});

test("强度是比例", () => {
  const a = image(30, 10, 90);
  const b = image(30, 10, 90);
  cyanotype(a, 30, 10, { ...PLAIN, amount: 50 });
  cyanotype(b, 30, 10, { ...PLAIN, amount: 100 });
  const half = at(a, 30, 15, 5);
  const full = at(b, 30, 15, 5);
  // 原图是 90 灰，满强度压在 50 上下，半强度就在两者中间
  assert.ok(full[2] > half[2] && half[2] > 90, `${full[2]} / ${half[2]}`);
  assert.ok(Math.abs(half[2] - (90 + full[2]) / 2) < 4);
});

test("亮度越高越浅，五档排下来是单调的", () => {
  const d = ramp();
  cyanotype(d, 60, 12, PLAIN);
  const lums = [0, 15, 30, 45, 59].map((x) => at(d, 60, x, 6)[2]);
  for (let i = 1; i < lums.length; i++) {
    assert.ok(lums[i] > lums[i - 1], `第 ${i} 档 ${lums[i]} 不比前一档亮`);
  }
});

test("最暗处是发黑的藏青，不是纯黑也不是宝蓝", () => {
  const d = image(20, 20, 0);
  cyanotype(d, 20, 20, PLAIN);
  const [r, g, b] = at(d, 20, 10, 10);
  assert.ok(r < g && g < b, `不是蓝调：[${r},${g},${b}]`);
  assert.ok(b > 20 && b < 90, `蓝 ${b} 落在藏青区间之外`);
  assert.ok(r > 0, "纯黑说明密度条没生效");
});

test("浅色调偏青，蓝通道明显高于红", () => {
  // 用 200 而不是 235：蓝晒在接近纸白的一两档本来就是中性偏暖的，
  // 「偏青」是这个工艺在中浅调上才有的特征。
  const d = image(20, 20, 200);
  cyanotype(d, 20, 20, PLAIN);
  const [r, , b] = at(d, 20, 10, 10);
  assert.ok(b > r + 20, `中浅调没偏青：[${r},_,${b}]`);
});

test("纸色拉高偏暖、拉低偏冷", () => {
  const cold = image(20, 20, 250);
  const warm = image(20, 20, 250);
  cyanotype(cold, 20, 20, { ...PLAIN, paper: 0 });
  cyanotype(warm, 20, 20, { ...PLAIN, paper: 100 });
  const c = at(cold, 20, 10, 10);
  const w = at(warm, 20, 10, 10);
  assert.ok(c[2] > c[0], `冷纸应该是蓝多的：[${c}]`);
  assert.ok(w[0] > w[2], `暖纸应该是红多的：[${w}]`);
});

test("纤维会撒出抖动，关掉就一点抖动都没有", () => {
  const flat = image(80, 80, 210);
  cyanotype(flat, 80, 80, { ...PLAIN, fiber: 0 });
  let lo = 999;
  let hi = -1;
  for (let y = 5; y < 75; y++) {
    for (let x = 5; x < 75; x++) {
      const v = at(flat, 80, x, y)[2];
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }
  }
  assert.ok(hi - lo <= 2, `纤维关掉了还在抖：${hi - lo}`);

  const grain = image(80, 80, 210);
  cyanotype(grain, 80, 80, { ...PLAIN, fiber: 100 });
  let lo2 = 999;
  let hi2 = -1;
  for (let y = 5; y < 75; y++) {
    for (let x = 5; x < 75; x++) {
      const v = at(grain, 80, x, y)[2];
      if (v < lo2) lo2 = v;
      if (v > hi2) hi2 = v;
    }
  }
  assert.ok(hi2 - lo2 > 6, `纤维开满了还不抖：${hi2 - lo2}`);
});

test("手涂边让四角回到纸色、中心仍是蓝", () => {
  const d = image(120, 120, 128);
  const res = cyanotype(d, 120, 120, { ...PLAIN, brush: 70 });
  const corner = at(d, 120, 0, 0);
  const center = at(d, 120, 60, 60);
  assert.ok(corner[0] > 200 && corner[2] > 180, `角落没回到纸色：[${corner}]`);
  assert.ok(center[2] > center[0] + 20, `中心没留下蓝：[${center}]`);
  assert.ok(res.edge > 0, "返回值里应该有边缘比例");
});

test("手涂边关掉时整幅都是蓝的", () => {
  const d = image(120, 120, 128);
  const res = cyanotype(d, 120, 120, { ...PLAIN, brush: 0 });
  for (const [x, y] of [[0, 0], [119, 0], [0, 119], [119, 119]]) {
    const px = at(d, 120, x, y);
    assert.ok(px[2] > px[0] + 20, `角落 (${x},${y}) 没有蓝：[${px}]`);
  }
  assert.equal(res.edge, 0);
});

test("透明像素原样保留，alpha 一个数不改", () => {
  const d = image(30, 30, (x) => [90, 120, 160, x < 15 ? 0 : 128]);
  const copy = d.slice();
  cyanotype(d, 30, 30, { ...PLAIN, brush: 0 });
  for (let y = 0; y < 30; y++) {
    for (let x = 0; x < 15; x++) {
      const p = (y * 30 + x) << 2;
      for (let c = 0; c < 4; c++) assert.equal(d[p + c], copy[p + c]);
    }
  }
  for (let y = 0; y < 30; y++) {
    for (let x = 15; x < 30; x++) {
      assert.equal(at(d, 30, x, y)[3], 128);
    }
  }
});

test("同一张图跑两遍结果一模一样", () => {
  const a = ramp();
  const b = ramp();
  cyanotype(a, 60, 12, { ...ON, fiber: 60, brush: 40 });
  cyanotype(b, 60, 12, { ...ON, fiber: 60, brush: 40 });
  for (let i = 0; i < a.length; i++) assert.equal(a[i], b[i]);
});

test("空输入和 1×1 不崩", () => {
  assert.deepEqual(cyanotype(null, 10, 10, ON), { touched: 0, ink: 0, edge: 0 });
  assert.deepEqual(cyanotype(new Uint8ClampedArray(0), 0, 0, ON), { touched: 0, ink: 0, edge: 0 });
  assert.deepEqual(cyanotype(new Uint8ClampedArray(4), 2, 2, ON), { touched: 0, ink: 0, edge: 0 });
  const one = image(1, 1, 128);
  const res = cyanotype(one, 1, 1, PLAIN);
  assert.equal(res.touched, 1);
  assert.ok(res.ink > 0.2 && res.ink < 0.9, `1×1 的密度 ${res.ink}`);
});

test("返回值里 ink 是平均密度，全白图最浅", () => {
  const white = image(40, 40, 255);
  const dark = image(40, 40, 10);
  const a = cyanotype(white, 40, 40, PLAIN);
  const b = cyanotype(dark, 40, 40, PLAIN);
  assert.ok(a.ink < 0.1, `全白 ink ${a.ink}`);
  assert.ok(b.ink > 0.9, `全黑 ink ${b.ink}`);
});
