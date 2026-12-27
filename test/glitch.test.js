import test from "node:test";
import assert from "node:assert/strict";

import {
  DEFAULT,
  MAX_BANDS,
  MAX_SHIFT,
  PRESETS,
  isIdentity,
  normalize,
  planBands,
  presetOf,
  glitch,
} from "../src/core/glitch.js";

function img(w, h, fn) {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const [r, g, b, a] = fn(x, y);
      const i = (y * w + x) * 4;
      d[i] = r;
      d[i + 1] = g;
      d[i + 2] = b;
      d[i + 3] = a;
    }
  }
  return d;
}

function px(d, w, x, y) {
  const i = (y * w + x) * 4;
  return [d[i], d[i + 1], d[i + 2], d[i + 3]];
}

function diffCount(a, b) {
  let n = 0;
  for (let i = 0; i < a.length; i += 4) {
    if (a[i] !== b[i] || a[i + 1] !== b[i + 1] || a[i + 2] !== b[i + 2]) n += 1;
  }
  return n;
}

test("默认参数不动画面", () => {
  const d = img(40, 30, (x, y) => [x * 5, y * 6, 90, 255]);
  const copy = Uint8ClampedArray.from(d);
  const r = glitch(d, 40, 30, DEFAULT);
  assert.equal(r.touched, false);
  assert.deepEqual(Array.from(d), Array.from(copy));
});

test("不传参数也不动", () => {
  const d = img(20, 10, () => [10, 20, 30, 255]);
  const copy = Uint8ClampedArray.from(d);
  glitch(d, 20, 10, null);
  assert.deepEqual(Array.from(d), Array.from(copy));
});

test("条数是 1 到上限之间取整", () => {
  assert.equal(normalize({ bands: 0 }).bands, 1);
  assert.equal(normalize({ bands: 999 }).bands, MAX_BANDS);
  assert.equal(normalize({ bands: 6.4 }).bands, 6);
});

test("错位幅度夹在 0 到上限", () => {
  assert.equal(normalize({ shift: -5 }).shift, 0);
  assert.equal(normalize({ shift: 500 }).shift, MAX_SHIFT);
  assert.equal(normalize({ amount: 200 }).amount, 100);
  assert.equal(normalize({ split: 3 }).split, 1);
  assert.equal(normalize({ split: -1 }).split, 0);
});

test("坏字段与空串退回默认值", () => {
  const n = normalize({ amount: "abc", bands: null, shift: "", split: undefined, seed: NaN });
  assert.equal(n.amount, DEFAULT.amount);
  assert.equal(n.bands, DEFAULT.bands);
  assert.equal(n.shift, DEFAULT.shift);
  assert.equal(n.split, DEFAULT.split);
  assert.equal(n.seed, DEFAULT.seed);
  assert.deepEqual(normalize(null), normalize({}));
});

test("强度为 0 或者位移与色散都是 0 才算恒等", () => {
  assert.equal(isIdentity({ amount: 0, shift: 20, split: 0.5 }), true);
  assert.equal(isIdentity({ amount: 50, shift: 0, split: 0 }), true);
  assert.equal(isIdentity({ amount: 50, shift: 10, split: 0 }), false);
  assert.equal(isIdentity({ amount: 50, shift: 0, split: 0.4 }), false);
});

test("每条横带拼起来正好盖满整幅，不留缝也不重叠", () => {
  for (const h of [30, 31, 97, 100]) {
    const plan = planBands(normalize({ amount: 100, bands: 7 }), 60, h);
    assert.equal(plan[0].y0, 0);
    let end = 0;
    for (const b of plan) {
      assert.equal(b.y0, end, `高度 ${h} 有缝`);
      assert.ok(b.h >= 1);
      end = b.y0 + b.h;
    }
    assert.equal(end, h, `高度 ${h} 没盖到最底一行`);
  }
});

test("强度越高，被挑中的横带越多", () => {
  const count = (amount) =>
    planBands(normalize({ amount, bands: 30, shift: 20, seed: 4 }), 60, 300).filter(
      (b) => b.dx !== 0 || b.dr !== b.dx || b.db !== b.dx,
    ).length;
  const lo = count(20);
  const hi = count(90);
  assert.ok(hi > lo, `高强度 ${hi} 应该比低强度 ${lo} 多`);
});

test("换种子就换一批横带", () => {
  const a = planBands(normalize({ amount: 100, bands: 12, shift: 20, seed: 1 }), 60, 240);
  const b = planBands(normalize({ amount: 100, bands: 12, shift: 20, seed: 2 }), 60, 240);
  const da = a.map((x) => x.dx).join(",");
  const db = b.map((x) => x.dx).join(",");
  assert.notEqual(da, db);
});

test("同参数可复现", () => {
  const d1 = img(60, 60, (x, y) => [x * 4, y * 4, 100, 255]);
  const d2 = Uint8ClampedArray.from(d1);
  glitch(d1, 60, 60, { amount: 100, bands: 6, shift: 20, split: 0.5, seed: 9 });
  glitch(d2, 60, 60, { amount: 100, bands: 6, shift: 20, split: 0.5, seed: 9 });
  assert.deepEqual(Array.from(d1), Array.from(d2));
});

test("没被挑中的横带一个像素都不动", () => {
  const w = 40;
  const h = 140;
  const d = img(w, h, (x, y) => [x * 6, x * 6, x * 6, 255]);
  const copy = Uint8ClampedArray.from(d);
  glitch(d, w, h, { amount: 100, bands: 7, shift: 25, split: 0.4, seed: 5 });
  const plan = planBands(normalize({ amount: 100, bands: 7, shift: 25, split: 0.4, seed: 5 }), w, h);
  let quiet = 0;
  for (const b of plan) {
    if (b.dx !== 0 || b.dr !== b.dx || b.db !== b.dx) continue;
    quiet += 1;
    for (let y = b.y0; y < b.y0 + b.h; y += 1) {
      assert.deepEqual(Array.from(px(d, w, 20, y)), Array.from(px(copy, w, 20, y)));
    }
  }
  assert.ok(quiet > 0, "这一组参数应该留几条干净的横带");
});

test("被挑中的横带整行横向错开，错开量按环形回卷", () => {
  const w = 20;
  const h = 70;
  // 每列一个值，右移一格就能看出来
  const d = img(w, h, (x) => [x * 10, x * 10, x * 10, 255]);
  const copy = Uint8ClampedArray.from(d);
  const opts = { amount: 100, bands: 7, shift: 30, split: 0, seed: 5 };
  glitch(d, w, h, opts);
  const plan = planBands(normalize(opts), w, h);
  const band = plan.find((b) => b.dx !== 0);
  assert.ok(band, "应该有被挑中的横带");
  const y = band.y0;
  for (let x = 0; x < w; x += 1) {
    const from = (((x - band.dx) % w) + w) % w;
    assert.equal(px(d, w, x, y)[0], from * 10, `x=${x} 没按环形回卷取到第 ${from} 列`);
  }
});

test("色散为 0 时三个通道一起走，红蓝不错开", () => {
  const w = 30;
  const h = 60;
  const d = img(w, h, (x) => [x * 8, x * 8, x * 8, 255]);
  glitch(d, w, h, { amount: 100, bands: 7, shift: 25, split: 0, seed: 5 });
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const p = px(d, w, x, y);
      assert.equal(p[0], p[1]);
      assert.equal(p[1], p[2]);
    }
  }
});

test("只有色散时画面也会变", () => {
  const w = 60;
  const h = 40;
  const d = img(w, h, (x) => [x * 4, 128, 255 - x * 4, 255]);
  const copy = Uint8ClampedArray.from(d);
  const r = glitch(d, w, h, { amount: 100, bands: 1, shift: 0, split: 1, seed: 5 });
  assert.equal(r.touched, true);
  assert.ok(diffCount(d, copy) > 0);
});

test("alpha 不受影响", () => {
  const w = 24;
  const h = 40;
  const d = img(w, h, (x) => [x * 9, 40, 80, 255]);
  glitch(d, w, h, { amount: 100, bands: 6, shift: 30, split: 0.6, seed: 5 });
  for (let i = 3; i < d.length; i += 4) assert.equal(d[i], 255);
});

test("全透明的地方保持不动", () => {
  const w = 20;
  const h = 40;
  const d = img(w, h, () => [0, 0, 0, 0]);
  const copy = Uint8ClampedArray.from(d);
  glitch(d, w, h, { amount: 100, bands: 6, shift: 30, split: 0.6, seed: 5 });
  assert.deepEqual(Array.from(d), Array.from(copy));
});

test("半透明像素会被错位但 alpha 不动", () => {
  const w = 20;
  const h = 40;
  const d = img(w, h, (x) => [x * 12, x * 12, x * 12, 128]);
  glitch(d, w, h, { amount: 100, bands: 6, shift: 30, split: 0.5, seed: 5 });
  for (let i = 3; i < d.length; i += 4) assert.equal(d[i], 128);
});

test("六套预设都合法，除不故障外都真的改画面", () => {
  const w = 60;
  const h = 90;
  const base = img(w, h, (x, y) => [(x * 4 + y) % 256, (y * 3) % 256, (x * 2) % 256, 255]);
  for (const p of PRESETS) {
    const o = presetOf(p.key);
    assert.ok(o, p.key);
    assert.equal(isIdentity(o), p.key === "none", p.key);
    if (p.key === "none") continue;
    const d = Uint8ClampedArray.from(base);
    const r = glitch(d, w, h, o);
    assert.equal(r.touched, true, p.key);
    assert.ok(diffCount(d, base) > 20, `${p.key} 改动太少`);
  }
});

test("预设给的是副本，改一份不影响下一次", () => {
  const a = presetOf("bad");
  a.amount = 1;
  assert.equal(presetOf("bad").amount, 78);
});

test("预设每一项都带 key 与 label", () => {
  for (const p of PRESETS) {
    assert.equal(typeof p.key, "string");
    assert.ok(p.label.length > 0);
  }
});

test("未知预设键返回 null", () => {
  assert.equal(presetOf("nope"), null);
  assert.equal(presetOf(""), null);
});

test("1×1 与空缓冲不崩", () => {
  const one = new Uint8ClampedArray([9, 8, 7, 255]);
  const r = glitch(one, 1, 1, { amount: 100, bands: 4, shift: 30, split: 0.5 });
  assert.equal(typeof r.touched, "boolean");
  const empty = new Uint8ClampedArray(0);
  assert.equal(glitch(empty, 0, 0, { amount: 100 }).touched, false);
  assert.equal(glitch(empty, 10, 0, { amount: 100 }).touched, false);
});

test("返回值带上真正动过的横带条数", () => {
  const w = 40;
  const h = 120;
  const d = img(w, h, (x) => [x * 6, 20, 30, 255]);
  const opts = { amount: 100, bands: 8, shift: 20, split: 0.4, seed: 6 };
  const r = glitch(d, w, h, opts);
  const plan = planBands(normalize(opts), w, h);
  const expect = plan.filter((b) => b.dx !== 0 || b.dr !== b.dx || b.db !== b.dx).length;
  assert.equal(r.bands, expect);
  assert.ok(expect > 0);
});
