import test from "node:test";
import assert from "node:assert/strict";

import {
  DEFAULT,
  MAX_RANGE,
  MAX_SOFTNESS,
  MIN_CHROMA,
  PRESETS,
  normalize,
  isIdentity,
  presetOf,
  hueOf,
  hueDistance,
  keepWeight,
  colorPop,
} from "../src/core/colorpop.js";

/** 造一块纯色图 */
function solid(r, g, b, w = 8, h = 8) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = r;
    data[i + 1] = g;
    data[i + 2] = b;
    data[i + 3] = 255;
  }
  return data;
}

/** 把一排颜色并排放进一张宽 w、高 1 的图 */
function strip(colors) {
  const data = new Uint8ClampedArray(colors.length * 4);
  colors.forEach(([r, g, b], i) => {
    data[i * 4] = r;
    data[i * 4 + 1] = g;
    data[i * 4 + 2] = b;
    data[i * 4 + 3] = 255;
  });
  return data;
}

const px = (data, i) => [data[i * 4], data[i * 4 + 1], data[i * 4 + 2], data[i * 4 + 3]];
const isGray = ([r, g, b]) => Math.abs(r - g) <= 1 && Math.abs(g - b) <= 1;

test("默认不动像素", () => {
  const d = solid(200, 57, 43);
  const copy = Uint8ClampedArray.from(d);
  assert.equal(colorPop(d, 8, 8, DEFAULT), false);
  assert.deepEqual(Array.from(d), Array.from(copy));
});

test("没传参数也不动", () => {
  const d = solid(200, 57, 43);
  assert.equal(colorPop(d, 8, 8), false);
  assert.equal(colorPop(d, 8, 8, null), false);
});

test("参数夹回范围并取整", () => {
  const n = normalize({ hue: 999, range: 999, softness: -5, strength: 999, boost: -20 });
  assert.equal(n.hue, 279);
  assert.equal(n.range, MAX_RANGE);
  assert.equal(n.softness, 0);
  assert.equal(n.strength, 100);
  assert.equal(n.boost, 0);
});

test("缺字段与坏值回落默认", () => {
  for (const bad of [null, undefined, "", "abc", {}]) {
    const n = normalize(bad);
    assert.equal(n.hue, DEFAULT.hue);
    assert.equal(n.range, DEFAULT.range);
    assert.equal(n.softness, DEFAULT.softness);
  }
  const n = normalize({ hue: null, range: undefined, strength: "" });
  assert.equal(n.hue, 0);
  assert.equal(n.range, DEFAULT.range);
  assert.equal(n.strength, DEFAULT.strength);
});

test("色相取模：360 与 0 是同一档", () => {
  assert.equal(normalize({ hue: 360 }).hue, 0);
  assert.equal(normalize({ hue: -30 }).hue, 330);
  assert.equal(normalize({ hue: 725 }).hue, 5);
});

test("isIdentity：强度与加艳都为 0 才算不动", () => {
  assert.equal(isIdentity(DEFAULT), true);
  assert.equal(isIdentity(null), true);
  assert.equal(isIdentity({ strength: 0, boost: 0 }), true);
  assert.equal(isIdentity({ strength: 40 }), false);
  assert.equal(isIdentity({ strength: 0, boost: 20 }), false);
});

test("色相距离走环的短边", () => {
  assert.equal(hueDistance(10, 350), 20);
  assert.equal(hueDistance(350, 10), 20);
  assert.equal(hueDistance(0, 180), 180);
  assert.equal(hueDistance(120, 120), 0);
});

test("留色权重：区间内全留、区间外全灰、中间线性过渡", () => {
  const o = normalize({ hue: 0, range: 30, softness: 20, strength: 100 });
  assert.equal(keepWeight(0, o), 1);
  assert.equal(keepWeight(20, o), 1);
  assert.equal(keepWeight(30, o), 1);
  assert.equal(Math.abs(keepWeight(40, o) - 0.5) < 1e-9, true);
  assert.equal(keepWeight(50, o), 0);
  assert.equal(keepWeight(200, o), 0);
});

test("软边为 0 时是硬切，不掉中间值", () => {
  const o = normalize({ hue: 0, range: 30, softness: 0, strength: 100 });
  assert.equal(keepWeight(30, o), 1);
  assert.equal(keepWeight(31, o), 0);
});

test("只留红：红仍是红，绿变灰", () => {
  // 左边纯红（色相 0），右边纯绿（色相 120）
  const d = strip([
    [220, 30, 30],
    [30, 200, 30],
  ]);
  assert.equal(colorPop(d, 2, 1, { hue: 0, range: 30, softness: 10, strength: 100 }), true);
  const red = px(d, 0);
  const green = px(d, 1);
  assert.equal(red[0] > 200, true, `红应该留着，实际 ${red}`);
  assert.equal(isGray(green), true, `绿应该变灰，实际 ${green}`);
});

test("只留绿：方向反过来", () => {
  const d = strip([
    [220, 30, 30],
    [30, 200, 30],
  ]);
  colorPop(d, 2, 1, { hue: 120, range: 40, softness: 10, strength: 100 });
  assert.equal(isGray(px(d, 0)), true);
  assert.equal(px(d, 1)[1] >= 200, true);
});

test("变灰的那块真的按亮度走，不是变黑", () => {
  const d = strip([[30, 200, 30]]);
  colorPop(d, 1, 1, { hue: 0, range: 20, softness: 5, strength: 100 });
  const [r, g, b] = px(d, 0);
  // 纯绿的亮度 = 30*0.299 + 200*0.587 + 30*0.114 ≈ 130，三个通道贡献都要算
  assert.equal(Math.abs(g - 130) <= 2, true, `灰值应该约 130，实际 ${g}`);
  assert.equal(r, g);
  assert.equal(b, g);
});

test("强度 0 但加了艳：颜色更艳而不掉色", () => {
  const d = solid(180, 90, 90);
  const before = px(d, 0);
  colorPop(d, 8, 8, { hue: 0, range: 40, softness: 10, strength: 0, boost: 50 });
  const after = px(d, 0);
  assert.equal(isGray(after), false, "没掉色");
  assert.equal(after[0] - after[1] > before[0] - before[1], true, `红绿差应该更大，实际 ${after}`);
});

test("加艳不改亮度（以亮度为轴等比拉开）", () => {
  const lum = ([r, g, b]) => r * 0.299 + g * 0.587 + b * 0.114;
  const d = solid(180, 90, 90);
  const before = lum(px(d, 0));
  colorPop(d, 8, 8, { hue: 0, range: 40, softness: 10, strength: 100, boost: 60 });
  const after = lum(px(d, 0));
  assert.equal(Math.abs(after - before) <= 2, true, `${before} -> ${after}`);
});

test("纯灰像素一个字节都不动", () => {
  const d = solid(128, 128, 128);
  const copy = Uint8ClampedArray.from(d);
  colorPop(d, 8, 8, { hue: 0, range: 40, softness: 10, strength: 100, boost: 40 });
  assert.deepEqual(Array.from(d), Array.from(copy));
});

test("彩度极低的像素几乎不被拖成灰斑", () => {
  // 差 3 个色阶：色相是数值噪声，gate 把它压到很低
  const d = strip([[131, 128, 128]]);
  const before = px(d, 0);
  colorPop(d, 1, 1, { hue: 0, range: 0, softness: 0, strength: 100 });
  const after = px(d, 0);
  assert.equal(Math.abs(after[0] - before[0]) <= 3, true, `${before} -> ${after}`);
  assert.ok(MIN_CHROMA > 3);
});

test("透明像素不动、alpha 不改", () => {
  const data = new Uint8ClampedArray(4 * 4);
  for (let i = 0; i < 4; i++) {
    data[i * 4] = 200;
    data[i * 4 + 1] = 40;
    data[i * 4 + 2] = 40;
    data[i * 4 + 3] = i === 3 ? 128 : 0;
  }
  const copy = Uint8ClampedArray.from(data);
  colorPop(data, 4, 1, { hue: 0, range: 20, softness: 5, strength: 100 });
  for (let i = 0; i < 3; i++) {
    assert.deepEqual(px(data, i), px(copy, i), `第 ${i} 个透明像素被改了`);
  }
  assert.equal(data[15], 128, "alpha 不该变");
});

test("同一组参数可复现", () => {
  const a = solid(200, 57, 43);
  const b = solid(200, 57, 43);
  const o = { hue: 0, range: 30, softness: 12, strength: 80, boost: 20 };
  colorPop(a, 8, 8, o);
  colorPop(b, 8, 8, o);
  assert.deepEqual(Array.from(a), Array.from(b));
});

test("每套预设都合法，且除「不抽」外都真的改像素", () => {
  // 不能只拿一块红去试：肤色档的区间本来就盖住红，一块纯红对它来说是"该留的颜色"。
  // 用一条彩虹横条，任何一个色相目标都能在别处找到该掉的像素。
  const rainbow = [
    [220, 40, 40], // 红
    [230, 170, 60], // 橙黄
    [70, 190, 70], // 绿
    [60, 190, 190], // 青
    [70, 110, 220], // 蓝
    [200, 80, 200], // 品红
  ];
  for (const p of PRESETS) {
    const n = normalize(p);
    assert.equal(n.hue >= 0 && n.hue < 360, true, p.key);
    const d = strip(rainbow);
    const copy = Uint8ClampedArray.from(d);
    const changed = colorPop(d, rainbow.length, 1, p);
    if (p.key === "none") {
      assert.equal(changed, false);
      assert.deepEqual(Array.from(d), Array.from(copy));
    } else {
      assert.equal(changed, true, `${p.key} 应该改像素`);
      assert.notDeepEqual(Array.from(d), Array.from(copy), `${p.key} 没改像素`);
    }
  }
});

test("预设给的是副本，改一份不影响下一次", () => {
  const a = presetOf("red");
  a.range = 99;
  assert.equal(presetOf("red").range, 30);
  assert.equal(presetOf("nope"), null);
});

test("hueOf 算得对", () => {
  assert.equal(Math.round(hueOf(255, 0, 0, 255, 0, 255)), 0);
  assert.equal(Math.round(hueOf(0, 255, 0, 255, 0, 255)), 120);
  assert.equal(Math.round(hueOf(0, 0, 255, 255, 0, 255)), 240);
  assert.equal(hueOf(100, 100, 100, 100, 100, 0), 0);
});

test("1×1 与空缓冲不崩", () => {
  const one = solid(200, 57, 43, 1, 1);
  assert.equal(colorPop(one, 1, 1, { strength: 100, hue: 0 }), true);
  const empty = new Uint8ClampedArray(0);
  assert.equal(colorPop(empty, 0, 0, { strength: 100 }), true);
});
