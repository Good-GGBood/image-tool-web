import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT,
  MIN_RADIUS,
  MAX_RADIUS,
  PRESETS,
  normalize,
  isIdentity,
  presetOf,
  buildDelta,
  shadowHighlight,
} from "../src/core/shadowhighlight.js";

/** 造一张 width×height 的图，fill(x,y) 返回 [r,g,b,a] */
function make(width, height, fill) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const [r, g, b, a = 255] = fill(x, y);
      const p = (y * width + x) * 4;
      data[p] = r;
      data[p + 1] = g;
      data[p + 2] = b;
      data[p + 3] = a;
    }
  }
  return data;
}

const at = (d, w, x, y) => {
  const p = (y * w + x) * 4;
  return [d[p], d[p + 1], d[p + 2], d[p + 3]];
};

test("默认不动", () => {
  assert.equal(isIdentity(DEFAULT), true);
  const d = make(4, 4, () => [90, 120, 150]);
  const before = Array.from(d);
  assert.equal(shadowHighlight(d, 4, 4, DEFAULT).touched, false);
  assert.deepEqual(Array.from(d), before);
});

test("强度归零即恒等，只改半径或范围不算改", () => {
  assert.equal(isIdentity({ shadows: 0, highlights: 0, radius: 80, range: 0 }), true);
  assert.equal(isIdentity({ shadows: 0.004, highlights: 0 }), true);
  assert.equal(isIdentity({ shadows: 1, highlights: 0 }), false);
  assert.equal(isIdentity(null), true);
});

test("参数夹回与坏值回落", () => {
  const o = normalize({ shadows: 200, highlights: -30, range: 999, radius: 500 });
  assert.equal(o.shadows, 100);
  assert.equal(o.highlights, 0);
  assert.equal(o.range, 100);
  assert.equal(o.radius, MAX_RADIUS);
  const bad = normalize({ shadows: "", highlights: null, range: undefined, radius: "x" });
  assert.equal(bad.shadows, DEFAULT.shadows);
  assert.equal(bad.highlights, DEFAULT.highlights);
  assert.equal(bad.range, DEFAULT.range);
  assert.equal(bad.radius, DEFAULT.radius);
  assert.equal(normalize({ radius: 0 }).radius, MIN_RADIUS);
});

test("五条预设都合法，unknown key 返回 null", () => {
  for (const p of PRESETS) {
    const n = normalize(p);
    assert.ok(n.shadows >= 0 && n.shadows <= 100, p.key);
    assert.ok(n.highlights >= 0 && n.highlights <= 100, p.key);
    assert.ok(n.radius >= MIN_RADIUS && n.radius <= MAX_RADIUS, p.key);
  }
  assert.equal(presetOf("none").shadows, 0);
  assert.equal(presetOf("nope"), null);
});

test("偏移表的端点锁死：0 与 255 都不动", () => {
  for (const p of PRESETS) {
    const t = buildDelta(p);
    assert.equal(t[0], 0, p.key + " 黑位不该浮起来");
    assert.equal(t[255], 0, p.key + " 白位不该被压进去");
  }
});

test("提暗部只动暗的：暗块变亮、亮块几乎不动", () => {
  const dark = make(40, 40, () => [30, 30, 30]);
  const before = at(dark, 40, 5, 5);
  shadowHighlight(dark, 40, 40, { shadows: 80, highlights: 0, range: 50, radius: 8 });
  assert.ok(at(dark, 40, 5, 5)[0] > before[0] + 20, "暗块该明显变亮");

  const light = make(40, 40, () => [230, 230, 230]);
  const lightBefore = at(light, 40, 5, 5);
  shadowHighlight(light, 40, 40, { shadows: 80, highlights: 0, range: 50, radius: 8 });
  assert.ok(Math.abs(at(light, 40, 5, 5)[0] - lightBefore[0]) <= 1, "亮块该几乎不动");
});

test("压高光只动亮的：亮块变暗、暗块几乎不动", () => {
  const light = make(40, 40, () => [235, 235, 235]);
  const before = at(light, 40, 5, 5);
  shadowHighlight(light, 40, 40, { shadows: 0, highlights: 90, range: 50, radius: 8 });
  assert.ok(at(light, 40, 5, 5)[0] < before[0] - 15, "亮块该被压下去");

  const dark = make(40, 40, () => [28, 28, 28]);
  const darkBefore = at(dark, 40, 5, 5);
  shadowHighlight(dark, 40, 40, { shadows: 0, highlights: 90, range: 50, radius: 8 });
  assert.ok(Math.abs(at(dark, 40, 5, 5)[0] - darkBefore[0]) <= 1, "暗块该几乎不动");
});

test("按比例缩 RGB：色相不走样", () => {
  const d = make(40, 40, () => [90, 45, 20]);
  shadowHighlight(d, 40, 40, { shadows: 70, highlights: 0, range: 50, radius: 6 });
  const [r, g, b] = at(d, 40, 5, 5);
  const ratioBefore = 90 / 20;
  const ratioAfter = r / b;
  assert.ok(Math.abs(ratioAfter - ratioBefore) < 0.05, `比例该保持，得到 ${ratioAfter} vs ${ratioBefore}`);
  assert.ok(r > 90, "整体该变亮");
  assert.ok(g > 45 && b > 20, "绿蓝跟着一起动");
});

test("中间调被保护：色调范围越小越保守", () => {
  const mid = [128, 128, 128];
  const wide = make(40, 40, () => mid);
  shadowHighlight(wide, 40, 40, { shadows: 100, highlights: 0, range: 100, radius: 6 });
  const wideDelta = at(wide, 40, 5, 5)[0] - 128;

  const narrow = make(40, 40, () => mid);
  shadowHighlight(narrow, 40, 40, { shadows: 100, highlights: 0, range: 0, radius: 6 });
  const narrowDelta = at(narrow, 40, 5, 5)[0] - 128;

  assert.ok(narrowDelta < wideDelta, `范围窄时中间调该动得更少，${narrowDelta} vs ${wideDelta}`);
});

test("掩膜是糊过的：硬边上不出光晕环", () => {
  // 左半黑右半白。逐像素按自己亮度算的话，黑边那一列会拿满档增益、
  // 紧邻的白边那一列拿满档压制，交界两侧各鼓一包 —— 这里要求交界处单调。
  const d = make(60, 20, (x) => (x < 30 ? [20, 20, 20] : [235, 235, 235]));
  shadowHighlight(d, 60, 20, { shadows: 70, highlights: 0, range: 70, radius: 16 });
  for (let x = 26; x < 33; x++) {
    const v = at(d, 60, x, 10)[0];
    if (x < 30) assert.ok(v >= 20, `黑侧 ${x} 不该被压暗（得到 ${v}）`);
    else assert.ok(v >= 200, `白侧 ${x} 不该被提亮成中间调（得到 ${v}）`);
  }
});

test("强度越大推得越多，且单调", () => {
  const values = [20, 40, 60, 80, 100].map((shadows) => {
    const d = make(40, 40, () => [50, 50, 50]);
    shadowHighlight(d, 40, 40, { shadows, highlights: 0, range: 50, radius: 6 });
    return at(d, 40, 5, 5)[0];
  });
  for (let i = 1; i < values.length; i++) assert.ok(values[i] >= values[i - 1], `第 ${i} 档没跟上`);
});

test("半径影响掩膜的平滑度，但不改变整体结论", () => {
  const small = make(80, 40, (x) => (x < 40 ? [40, 40, 40] : [220, 220, 220]));
  shadowHighlight(small, 80, 40, { shadows: 60, highlights: 0, range: 60, radius: 2 });
  const big = make(80, 40, (x) => (x < 40 ? [40, 40, 40] : [220, 220, 220]));
  shadowHighlight(big, 80, 40, { shadows: 60, highlights: 0, range: 60, radius: 40 });
  // 大半径时亮侧被暗侧拉低掩膜，提亮量会渗到白块内部
  assert.ok(at(big, 80, 45, 20)[0] >= 200, "白块不该被推成中间调");
  assert.ok(at(small, 80, 45, 20)[0] >= 200, "小半径同理");
});

test("透明像素不参与，alpha 不变", () => {
  const d = make(20, 20, (x) => (x < 10 ? [30, 30, 30, 0] : [30, 30, 30, 255]));
  shadowHighlight(d, 20, 20, { shadows: 90, highlights: 0, range: 50, radius: 4 });
  assert.deepEqual(at(d, 20, 2, 5), [30, 30, 30, 0]);
  assert.equal(at(d, 20, 15, 5)[3], 255);
  assert.ok(at(d, 20, 15, 5)[0] > 30);
});

test("极暗处走加法：几乎看不见的色偏不会被放大成红点", () => {
  // [2,0,0] 这种「几乎全黑、只差两级红」的噪点，按比例缩会变成 [31,0,0] —— 一颗红灯。
  // 走加法则三个通道一起补，落差只有一两级。
  const d = make(20, 20, () => [2, 0, 0]);
  shadowHighlight(d, 20, 20, { shadows: 100, highlights: 0, range: 100, radius: 4 });
  const [r, g, b] = at(d, 20, 5, 5);
  assert.ok(r > 20, `该被提亮，得到 ${r}`);
  assert.ok(r - g < 6 && r - b < 6, `不该把两级色差放大成红点，得到 [${r},${g},${b}]`);
});

test("两次跑逐字节一致", () => {
  const gen = () => make(50, 50, (x, y) => [x * 3, y * 3, 128]);
  const a = gen();
  const b = gen();
  const opts = { shadows: 55, highlights: 45, range: 40, radius: 12 };
  shadowHighlight(a, 50, 50, opts);
  shadowHighlight(b, 50, 50, opts);
  assert.deepEqual(Array.from(a), Array.from(b));
});

test("零尺寸、1×1、空数组都不崩", () => {
  assert.equal(shadowHighlight(new Uint8ClampedArray(0), 0, 0, PRESETS[1]).touched, false);
  assert.equal(shadowHighlight(new Uint8ClampedArray(4), 0, 0, PRESETS[1]).touched, false);
  const one = new Uint8ClampedArray([100, 100, 100, 255]);
  const r = shadowHighlight(one, 1, 1, PRESETS[1]);
  assert.equal(r.touched, true);
  assert.ok(one[0] > 100);
});

test("两头都救：暗的提亮、亮的压暗，同时成立", () => {
  const d = make(80, 20, (x) => (x < 40 ? [35, 35, 35] : [225, 225, 225]));
  shadowHighlight(d, 80, 20, { shadows: 70, highlights: 70, range: 55, radius: 6 });
  assert.ok(at(d, 80, 20, 10)[0] > 40, "暗块提亮");
  assert.ok(at(d, 80, 60, 10)[0] < 222, "亮块压暗");
});
