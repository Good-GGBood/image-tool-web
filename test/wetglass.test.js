import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT,
  PRESETS,
  MAX_DROPS,
  normalize,
  isIdentity,
  presetOf,
  heightField,
  wetglass,
} from "../src/core/wetglass.js";

function solid(w, h, [r, g, b, a = 255]) {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    d[i * 4] = r;
    d[i * 4 + 1] = g;
    d[i * 4 + 2] = b;
    d[i * 4 + 3] = a;
  }
  return d;
}

/** 左半红右半蓝的硬边图，用来量折射有没有把边界揉歪。 */
function edge(w = 120, h = 80) {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const p = (y * w + x) * 4;
      d[p] = x < w / 2 ? 220 : 20;
      d[p + 1] = 40;
      d[p + 2] = x < w / 2 ? 30 : 210;
      d[p + 3] = 255;
    }
  }
  return d;
}

test("默认状态是恒等", () => {
  assert.equal(isIdentity(DEFAULT), true);
  assert.equal(isIdentity({}), true);
  assert.equal(isIdentity({ amount: 0 }), true);
  assert.equal(isIdentity({ amount: 40 }), false);
  assert.equal(isIdentity(null), true);
});

test("normalize 夹住范围并回落坏值", () => {
  const o = normalize({ amount: 500, drops: -3, size: "x", trails: null, blur: "", refr: undefined, seed: -12 });
  assert.equal(o.amount, 100);
  assert.equal(o.drops, 0);
  assert.equal(o.size, DEFAULT.size);
  assert.equal(o.trails, DEFAULT.trails);
  assert.equal(o.blur, DEFAULT.blur);
  assert.equal(o.refr, DEFAULT.refr);
  assert.equal(o.seed, 12);
});

test("预设档位都合法，未知键退回默认", () => {
  for (const p of PRESETS) {
    const o = normalize(p);
    assert.ok(o.amount >= 0 && o.amount <= 100, p.key);
    assert.ok(o.refr >= 0 && o.refr <= 100, p.key);
  }
  assert.equal(normalize(PRESETS[0]).amount, 0);
  assert.equal(presetOf("nope").amount, DEFAULT.amount);
  assert.equal(presetOf("storm").amount, 100);
});

test("没开强度就不动像素", () => {
  const d = edge();
  const before = new Uint8ClampedArray(d);
  const r = wetglass(d, 120, 80, { ...DEFAULT });
  assert.equal(r.touched, false);
  assert.equal(r.wet, 0);
  assert.deepEqual([...d], [...before]);
});

test("尺寸与数据长度不足时安全返回", () => {
  assert.equal(wetglass(new Uint8ClampedArray(4), 0, 0, { amount: 100 }).touched, false);
  assert.equal(wetglass(new Uint8ClampedArray(4), 4, 4, { amount: 100 }).touched, false);
  const tiny = new Uint8ClampedArray(4);
  tiny.set([10, 20, 30, 255]);
  assert.equal(wetglass(tiny, 1, 1, { amount: 100 }).touched, false);
});

test("水珠数为 0 就没有高度场", () => {
  const plane = heightField(60, 40, { drops: 0, amount: 100 });
  assert.equal(plane.length, 60 * 40);
  assert.equal([...plane].every((v) => v === 0), true);
});

test("高度场有条目、落在 0–1 之间", () => {
  const plane = heightField(160, 120, { drops: 60, size: 50, amount: 100 });
  let n = 0;
  let max = 0;
  for (const v of plane) {
    assert.ok(v >= 0 && v <= 1);
    if (v > 0) n++;
    if (v > max) max = v;
  }
  assert.ok(n > 200, `只有 ${n} 个格子`);
  assert.ok(max > 0.5);
});

test("同种子同高度场，换种子就变", () => {
  const a = heightField(120, 90, { drops: 50, seed: 3, amount: 100 });
  const b = heightField(120, 90, { drops: 50, seed: 3, amount: 100 });
  const c = heightField(120, 90, { drops: 50, seed: 9, amount: 100 });
  assert.deepEqual([...a], [...b]);
  assert.notDeepEqual([...a], [...c]);
});

test("水珠越多高度场覆盖越广", () => {
  const few = heightField(160, 120, { drops: 20, amount: 100 });
  const many = heightField(160, 120, { drops: 100, amount: 100 });
  const count = (p) => p.reduce((s, v) => s + (v > 0 ? 1 : 0), 0);
  assert.ok(count(many) > count(few));
});

test("水珠数封顶在 MAX_DROPS", () => {
  // 极大画布 + 满水珠：不给上限会算出几万颗，这里只验证不崩且覆盖仍然存在。
  const plane = heightField(900, 700, { drops: 100, size: 60, amount: 100 });
  assert.equal(plane.length, 900 * 700);
  assert.ok(plane.some((v) => v > 0));
  assert.ok(MAX_DROPS > 0);
});

test("纯色画面会被水提亮，且只有水沾到的地方变", () => {
  const d = solid(160, 120, [90, 90, 90]);
  const before = new Uint8ClampedArray(d);
  const r = wetglass(d, 160, 120, { amount: 100, drops: 60, refr: 0 });
  assert.equal(r.touched, true);
  assert.ok(r.wet > 0);
  let changed = 0;
  for (let i = 0; i < d.length; i += 4) if (d[i] !== before[i]) changed++;
  // 水沾到的格子都会被算一遍，但薄薄一层（a 很小）提亮不到半个色阶，四舍五入后可能不变。
  assert.ok(changed > 0);
  assert.ok(changed <= r.wet);
  assert.ok(r.wet >= changed * 1.2, `${r.wet} 个格子只改动了 ${changed} 个`);  // 提亮不是随机：亮的那些点比原来亮，没沾水的点原样。
  for (let i = 0; i < d.length; i += 4) {
    assert.ok(d[i] >= before[i], "不该变暗");
  }
});

test("不透明像素的 alpha 保持原样", () => {
  const d = edge();
  wetglass(d, 120, 80, { amount: 100, drops: 70 });
  for (let i = 3; i < d.length; i += 4) assert.equal(d[i], 255);
});

test("全透明画面的像素不会被写入颜色", () => {
  const d = solid(100, 80, [0, 0, 0, 0]);
  const r = wetglass(d, 100, 80, { amount: 100, drops: 80 });
  assert.equal(r.wet, 0);
  assert.deepEqual([...d], [...solid(100, 80, [0, 0, 0, 0])]);
});

test("折射会把硬边揉歪", () => {
  const plain = edge();
  const wet = edge();
  wetglass(wet, 120, 80, { amount: 100, drops: 80, size: 70, refr: 100, blur: 0, trails: 0 });
  // 边界两侧应该出现本来不存在的中间色：红色分量既不是 220 也不是 20。
  let mid = 0;
  for (let y = 0; y < 80; y++) {
    for (let x = 55; x < 65; x++) {
      const v = wet[(y * 120 + x) * 4];
      if (v !== 220 && v !== 20) mid++;
    }
  }
  assert.ok(mid > 0, "边界完全没有被折射揉开");
  assert.deepEqual([...plain].slice(0, 8), [...edge()].slice(0, 8));
});

test("强度越大改得越多", () => {
  const measure = (amount) => {
    const d = edge();
    const before = new Uint8ClampedArray(d);
    wetglass(d, 120, 80, { amount, drops: 70, size: 60, refr: 100, blur: 20 });
    let sum = 0;
    for (let i = 0; i < d.length; i += 4) sum += Math.abs(d[i] - before[i]);
    return sum;
  };
  assert.ok(measure(100) > measure(50));
  assert.ok(measure(50) > 0);
});

test("模糊与流痕滑杆真的改变结果", () => {
  const run = (o) => {
    const d = edge();
    wetglass(d, 120, 80, { amount: 100, drops: 70, size: 60, refr: 80, ...o });
    return [...d];
  };
  assert.notDeepEqual(run({ blur: 0 }), run({ blur: 80 }));
  assert.notDeepEqual(run({ trails: 0 }), run({ trails: 100 }));
});

test("同参数两次逐字节相同", () => {
  const o = { amount: 90, drops: 55, size: 40, refr: 70, trails: 40, blur: 20, seed: 11 };
  const a = edge();
  const b = edge();
  wetglass(a, 120, 80, o);
  wetglass(b, 120, 80, o);
  assert.deepEqual([...a], [...b]);
});
