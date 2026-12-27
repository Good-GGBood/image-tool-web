import test from "node:test";
import assert from "node:assert/strict";

import {
  DEFAULT,
  MAX_RADIUS,
  MAX_BLADES,
  MIN_BLADES,
  PRESETS,
  presetOf,
  normalize,
  isIdentity,
  blurOf,
  apertureAt,
  tapsFor,
  tapCountFor,
  bokeh,
} from "../src/core/bokeh.js";

function make(w, h, fill = [40, 40, 40, 255]) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    data[i * 4] = fill[0];
    data[i * 4 + 1] = fill[1];
    data[i * 4 + 2] = fill[2];
    data[i * 4 + 3] = fill[3];
  }
  return data;
}

function put(data, w, x, y, rgb, a = 255) {
  const i = (y * w + x) * 4;
  data[i] = rgb[0];
  data[i + 1] = rgb[1];
  data[i + 2] = rgb[2];
  data[i + 3] = a;
}

function px(data, w, x, y) {
  const i = (y * w + x) * 4;
  return [data[i], data[i + 1], data[i + 2], data[i + 3]];
}

function countAbove(data, threshold) {
  let n = 0;
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] > 0 && data[i] > threshold) n++;
  }
  return n;
}

test("默认状态不动像素", () => {
  const data = make(32, 32);
  const copy = Array.from(data);
  const r = bokeh(data, 32, 32, DEFAULT);
  assert.equal(r.touched, false);
  assert.deepEqual(Array.from(data), copy);
});

test("没传参数也不动", () => {
  const data = make(32, 32);
  const copy = Array.from(data);
  assert.equal(bokeh(data, 32, 32).touched, false);
  assert.equal(bokeh(data, 32, 32, null).touched, false);
  assert.deepEqual(Array.from(data), copy);
});

test("半径夹在 0–100 并取整", () => {
  assert.equal(normalize({ radius: 300 }).radius, MAX_RADIUS);
  assert.equal(normalize({ radius: -40 }).radius, 0);
  assert.equal(normalize({ radius: 12.6 }).radius, 13);
});

test("光圈边数 0 是圆孔，否则夹到 3–9", () => {
  assert.equal(normalize({ blades: 0 }).blades, 0);
  assert.equal(normalize({ blades: 1 }).blades, MIN_BLADES);
  assert.equal(normalize({ blades: 2 }).blades, MIN_BLADES);
  assert.equal(normalize({ blades: 6 }).blades, 6);
  assert.equal(normalize({ blades: 40 }).blades, MAX_BLADES);
});

test("亮点加权与阈值夹在 0–100", () => {
  assert.equal(normalize({ boost: 900 }).boost, 100);
  assert.equal(normalize({ boost: -5 }).boost, 0);
  assert.equal(normalize({ threshold: 300 }).threshold, 100);
  assert.equal(normalize({ threshold: -1 }).threshold, 0);
});

test("缺字段与坏值一律回落到模块默认", () => {
  // 坏值回落的是 DEFAULT 里那一项，不是调用方自己给的值：
  // 传了 {"radius": "abc"} 就是「没说清楚半径」，按没给处理
  for (const bad of [null, undefined, "", "abc"]) {
    const n = normalize({ radius: bad, blades: 5, boost: 30, threshold: 50 });
    assert.equal(n.radius, DEFAULT.radius);
    assert.equal(n.blades, 5);
  }
  assert.equal(normalize({ blades: "abc" }).blades, 0);
  assert.equal(normalize({ boost: "" }).boost, DEFAULT.boost);
  assert.equal(normalize({ threshold: "abc" }).threshold, DEFAULT.threshold);
  assert.deepEqual(normalize(null), DEFAULT);
  assert.deepEqual(normalize(undefined), DEFAULT);
  assert.deepEqual(normalize({}), DEFAULT);
});

test("isIdentity 只看半径", () => {
  assert.equal(isIdentity({ radius: 0, boost: 100 }), true);
  assert.equal(isIdentity({ radius: 0.4, boost: 100 }), true);
  assert.equal(isIdentity({ radius: 1 }), false);
  assert.equal(isIdentity(null), true);
});

test("六套预设都合法，只有 none 是恒等", () => {
  assert.equal(PRESETS.length, 6);
  for (const p of PRESETS) {
    assert.equal(typeof p.key, "string");
    assert.equal(typeof p.label, "string");
    const n = normalize(p);
    assert.ok(n.radius >= 0 && n.radius <= MAX_RADIUS);
    assert.ok(n.blades === 0 || (n.blades >= MIN_BLADES && n.blades <= MAX_BLADES));
    assert.equal(isIdentity(p), p.key === "none");
  }
});

test("预设给的是副本，未知键返回 null", () => {
  const a = presetOf("night");
  a.radius = 1;
  assert.equal(presetOf("night").radius, 66);
  assert.equal(presetOf("nope"), null);
});

test("半径换算成像素按短边", () => {
  assert.equal(blurOf(0, 400, 300), 0);
  assert.equal(blurOf(100, 200, 200), 24);
  assert.equal(blurOf(100, 400, 200), 24);
  assert.equal(blurOf(50, 400, 200), 12);
});

test("圆孔光圈不压形状", () => {
  for (let i = 0; i < 8; i++) {
    assert.equal(apertureAt((i * Math.PI) / 4, 0), 1);
  }
});

test("方孔光圈顶点处满半径、边中点收到 cos(45°)", () => {
  assert.ok(Math.abs(apertureAt(0, 4) - 1) < 1e-9);
  assert.ok(Math.abs(apertureAt(Math.PI / 4, 4) - Math.SQRT1_2) < 1e-9);
  // 六边形边中点系数是 cos(π/6)
  assert.ok(Math.abs(apertureAt(Math.PI / 6, 6) - Math.cos(Math.PI / 6)) < 1e-9);
});

test("采样点都在单位圆内，方孔有凹进去的点", () => {
  const round = tapsFor(0, 24);
  assert.equal(round.length, 48);
  for (let i = 0; i < 24; i++) {
    const r = Math.hypot(round[i * 2], round[i * 2 + 1]);
    assert.ok(r <= 1.0001);
  }
  const square = tapsFor(4, 64);
  let min = Infinity;
  let max = 0;
  for (let i = 0; i < 64; i++) {
    const r = Math.hypot(square[i * 2], square[i * 2 + 1]);
    min = Math.min(min, r);
    max = Math.max(max, r);
  }
  assert.ok(max <= 1.0001);
  // 方孔最扁的方向只到内切圆，半径会明显小于 1
  assert.ok(min < 0.8);
});

test("采样点数随半径走并夹在 8–64", () => {
  assert.equal(tapCountFor(0), 8);
  assert.equal(tapCountFor(2), 8);
  assert.equal(tapCountFor(20), 32);
  assert.equal(tapCountFor(400), 64);
});

test("一颗亮块被摊开成一块，中心被拉下去", () => {
  const w = 200;
  const h = 200;
  const data = make(w, h, [0, 0, 0, 255]);
  for (let y = 94; y < 106; y++) for (let x = 94; x < 106; x++) put(data, w, x, y, [255, 255, 255]);
  const before = countAbove(data, 8);
  assert.equal(before, 144);
  const r = bokeh(data, w, h, { radius: 60, blades: 0, boost: 45, threshold: 70 });
  assert.equal(r.touched, true);
  assert.ok(r.taps > 0);
  // 中心被周围的黑拉下去
  assert.ok(px(data, w, 100, 100)[0] < 200, `中心应该变暗，实际 ${px(data, w, 100, 100)[0]}`);
  // 光摊到块外面去
  assert.ok(countAbove(data, 8) > before * 3, `散开范围 ${countAbove(data, 8)} 应该远多于 ${before}`);
});

test("半径越大摊得越开、中心越淡", () => {
  const w = 200;
  const h = 200;
  const small = make(w, h, [0, 0, 0, 255]);
  for (let y = 94; y < 106; y++) for (let x = 94; x < 106; x++) put(small, w, x, y, [255, 255, 255]);
  bokeh(small, w, h, { radius: 10, blades: 0 });

  const big = make(w, h, [0, 0, 0, 255]);
  for (let y = 94; y < 106; y++) for (let x = 94; x < 106; x++) put(big, w, x, y, [255, 255, 255]);
  bokeh(big, w, h, { radius: 90, blades: 0 });

  const a = countAbove(small, 8);
  const b = countAbove(big, 8);
  assert.ok(b > a * 2, `大半径 ${b} 应该明显多于小半径 ${a}`);
  assert.ok(px(big, w, 100, 100)[0] < px(small, w, 100, 100)[0], "大半径的块心应该更淡");
});

test("整幅均匀的灰散完还是那个灰", () => {
  for (const radius of [20, 60, 100]) {
    const w = 120;
    const h = 120;
    const data = make(w, h, [130, 130, 130, 255]);
    bokeh(data, w, h, { radius, blades: 0 });
    let sum = 0;
    for (let i = 0; i < data.length; i += 4) sum += data[i];
    assert.ok(Math.abs(sum / (w * h) - 130) < 1.5, `半径 ${radius} 的平均值应该还是 130`);
    // 均匀场没有亮点可膨，散完仍是同一片灰
    assert.ok(Math.abs(px(data, w, 0, 0)[0] - 130) <= 1);
  }
});

test("亮点会被提亮成光斑", () => {
  const w = 160;
  const h = 160;
  const data = make(w, h, [20, 20, 24, 255]);
  for (const [x0, y0] of [[40, 40], [100, 90]]) {
    for (let y = y0; y < y0 + 4; y++) for (let x = x0; x < x0 + 4; x++) put(data, w, x, y, [255, 250, 230]);
  }
  const before = countAbove(data, 60);
  bokeh(data, w, h, { radius: 45, blades: 0, boost: 70, threshold: 60 });
  assert.ok(countAbove(data, 60) > before, `提亮后过 60 的像素应增多，原来 ${before}`);
});

test("换光圈形状画面就换", () => {
  const w = 140;
  const h = 140;
  const base = make(w, h, [0, 0, 0, 255]);
  for (let i = 30; i < 110; i += 10) put(base, w, i, i, [255, 220, 160]);

  const round = new Uint8ClampedArray(base);
  const hex = new Uint8ClampedArray(base);
  bokeh(round, w, h, { radius: 60, blades: 0 });
  bokeh(hex, w, h, { radius: 60, blades: 6 });

  let diff = 0;
  for (let i = 0; i < round.length; i++) if (round[i] !== hex[i]) diff++;
  assert.ok(diff > 200, `圆孔与六边形应该不一样，实际差 ${diff} 字节`);
});

test("透明像素一个字节都不动", () => {
  const w = 40;
  const h = 40;
  const data = make(w, h, [0, 0, 0, 0]);
  const copy = Array.from(data);
  const r = bokeh(data, w, h, { radius: 40 });
  assert.equal(r.touched, true);
  assert.deepEqual(Array.from(data), copy);
});

test("透明块不会把旁边拖暗", () => {
  const w = 40;
  const h = 40;
  const data = make(w, h, [128, 128, 128, 255]);
  // 中间挖一个全透明的洞：平均时不能把它当成黑色算进去
  for (let y = 12; y < 28; y++) {
    for (let x = 12; x < 28; x++) put(data, w, x, y, [0, 0, 0], 0);
  }
  bokeh(data, w, h, { radius: 20, blades: 0 });
  const near = px(data, w, 10, 20);
  assert.ok(Math.abs(near[0] - 128) <= 2, `洞边的灰应该是 128，实际 ${near[0]}`);
});

test("alpha 一律不改", () => {
  const w = 40;
  const h = 40;
  const data = make(w, h, [200, 120, 60, 128]);
  bokeh(data, w, h, { radius: 30 });
  for (let i = 0; i < w * h; i++) {
    assert.equal(data[i * 4 + 3], 128);
  }
});

test("同参数两次结果一致", () => {
  const w = 60;
  const h = 60;
  const a = make(w, h, [30, 90, 150, 255]);
  put(a, w, 20, 20, [250, 240, 200]);
  const b = new Uint8ClampedArray(a);
  bokeh(a, w, h, { radius: 35, blades: 6, boost: 60, threshold: 50 });
  bokeh(b, w, h, { radius: 35, blades: 6, boost: 60, threshold: 50 });
  assert.deepEqual(Array.from(a), Array.from(b));
});

test("1×1 与空缓冲不崩", () => {
  const one = make(1, 1, [10, 20, 30, 255]);
  const r = bokeh(one, 1, 1, { radius: 50 });
  assert.ok(r.radius >= 0);
  assert.equal(one[3], 255);

  const empty = new Uint8ClampedArray(0);
  const e = bokeh(empty, 0, 0, { radius: 50 });
  assert.equal(e.touched, false);
  assert.equal(e.taps, 0);
});
