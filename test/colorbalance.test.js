import { test } from "node:test";
import assert from "node:assert/strict";

import {
  DEFAULT,
  MAX_SHIFT,
  AXES,
  PRESETS,
  normalize,
  isIdentity,
  presetOf,
  weightsAt,
  deltaOf,
  colorBalance,
} from "../src/core/colorbalance.js";

function make(w, h, fill) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let p = 0, i = 0; p < w * h; p += 1, i += 4) {
    const c = typeof fill === "function" ? fill(p % w, Math.floor(p / w)) : fill;
    data[i] = c[0];
    data[i + 1] = c[1];
    data[i + 2] = c[2];
    data[i + 3] = c.length > 3 ? c[3] : 255;
  }
  return data;
}

const luma = (r, g, b) => r * 0.299 + g * 0.587 + b * 0.114;

test("默认参数不动像素", () => {
  const data = make(8, 8, [120, 90, 60]);
  const copy = Array.from(data);
  assert.equal(colorBalance(data, 8, 8, DEFAULT), false);
  assert.deepEqual(Array.from(data), copy);
});

test("不传参数不动像素", () => {
  const data = make(8, 8, [200, 100, 50]);
  const copy = Array.from(data);
  assert.equal(colorBalance(data, 8, 8), false);
  assert.deepEqual(Array.from(data), copy);
});

test("三段各自夹回 ±100 并取整", () => {
  const o = normalize({ shadows: [300, -300, 12.6], midtones: ["-12.6", "x", null], highlights: [] });
  assert.deepEqual(o.shadows, [100, -100, 13]);
  assert.deepEqual(o.midtones, [-13, 0, 0]);
  assert.deepEqual(o.highlights, [0, 0, 0]);
});

test("坏值回落且不炸", () => {
  for (const bad of [null, undefined, "abc", 7, [], {}]) {
    const o = normalize(bad);
    assert.deepEqual(o.shadows, [0, 0, 0]);
    assert.deepEqual(o.midtones, [0, 0, 0]);
    assert.deepEqual(o.highlights, [0, 0, 0]);
  }
  assert.equal(normalize({ shadows: [null, undefined, ""] }).shadows.join(), "0,0,0");
});

test("preserveLuma 默认开，显式 false 才关", () => {
  assert.equal(normalize({}).preserveLuma, true);
  assert.equal(normalize({ preserveLuma: false }).preserveLuma, false);
  assert.equal(normalize({ preserveLuma: 0 }).preserveLuma, true);
});

test("isIdentity 三档", () => {
  assert.equal(isIdentity(null), true);
  assert.equal(isIdentity(DEFAULT), true);
  assert.equal(isIdentity({ shadows: [0.4, 0, 0] }), true);
  assert.equal(isIdentity({ highlights: [0, 0, -1] }), false);
});

test("三段权重之和恒为 1，且两端各自独占", () => {
  for (let l = 0; l <= 1.0001; l += 0.05) {
    const [s, m, h] = weightsAt(l);
    assert.ok(Math.abs(s + m + h - 1) < 1e-9, `luma ${l} 权重和 ${s + m + h}`);
    assert.ok(s >= 0 && m >= -1e-9 && h >= 0);
  }
  assert.deepEqual(weightsAt(0), [1, 0, 0]);
  assert.deepEqual(weightsAt(0.5).map((v) => Math.round(v * 1000) / 1000), [0, 1, 0]);
  assert.deepEqual(weightsAt(1), [0, 0, 1]);
});

test("deltaOf 换算到级数并夹住", () => {
  assert.equal(deltaOf(0), 0);
  assert.ok(deltaOf(MAX_SHIFT) > 0);
  assert.equal(deltaOf(MAX_SHIFT), -deltaOf(-MAX_SHIFT));
  assert.equal(deltaOf(999), deltaOf(MAX_SHIFT));
});

test("暗部调红就往红偏（关掉保明度看纯方向）", () => {
  const data = make(4, 4, [30, 30, 30]);
  colorBalance(data, 4, 4, { shadows: [100, 0, 0], preserveLuma: false });
  assert.ok(data[0] > 30 + 30, `r=${data[0]}`);
  assert.equal(data[1], 30);
  assert.equal(data[2], 30);
});

test("亮部往青走等于压红", () => {
  const data = make(4, 4, [230, 230, 230]);
  colorBalance(data, 4, 4, { highlights: [-100, 0, 0], preserveLuma: false });
  assert.ok(data[0] < 230 - 30, `r=${data[0]}`);
  assert.equal(data[1], 230);
});

test("三段互不串：只调中间调时纯黑纯白一点都不动", () => {
  // 三角形权重在两端是精确独占的：0 处暗部占满、1 处亮部占满，中间调权重都是 0。
  // 用 10 这种"接近黑但不黑"的值会拿到 0.078 的中间调权重，正是它该有的软过渡。
  const dark = make(4, 4, [0, 0, 0]);
  const bright = make(4, 4, [255, 255, 255]);
  const opts = { midtones: [100, 0, 0], preserveLuma: false };
  colorBalance(dark, 4, 4, opts);
  colorBalance(bright, 4, 4, opts);
  assert.equal(dark[0], 0, `纯黑被中间调碰到：${dark[0]}`);
  assert.equal(bright[0], 255, `纯白被中间调碰到：${bright[0]}`);
});

test("中间调正中最强", () => {
  const mid = make(2, 2, [128, 128, 128]);
  colorBalance(mid, 2, 2, { midtones: [100, 0, 0], preserveLuma: false });
  assert.ok(mid[0] - 128 > 60, `中灰推得太少：${mid[0] - 128}`);
});

test("保持明度：挪色但亮度基本不动", () => {
  const data = make(4, 4, [110, 100, 90]);
  const before = luma(110, 100, 90);
  colorBalance(data, 4, 4, { shadows: [60, -30, 40], midtones: [20, 10, -30] });
  const after = luma(data[0], data[1], data[2]);
  assert.ok(Math.abs(after - before) < 4, `亮度跑了 ${after - before}`);
  assert.ok(data[0] !== 110 || data[2] !== 90, "颜色应该动过");
});

test("关掉保明度后亮度确实会变", () => {
  const data = make(4, 4, [110, 100, 90]);
  const before = luma(110, 100, 90);
  colorBalance(data, 4, 4, { midtones: [100, 0, 0], preserveLuma: false });
  const after = luma(data[0], data[1], data[2]);
  assert.ok(Math.abs(after - before) > 10, `亮度没动：${after - before}`);
});

test("透明像素原样不动", () => {
  const data = make(4, 4, [0, 0, 0, 0]);
  const copy = Array.from(data);
  colorBalance(data, 4, 4, { shadows: [100, 100, 100] });
  assert.deepEqual(Array.from(data), copy);
});

test("半透明像素会被调但 alpha 不变", () => {
  const data = make(4, 4, [60, 60, 60, 128]);
  colorBalance(data, 4, 4, { midtones: [100, 0, 0], preserveLuma: false });
  assert.ok(data[0] > 60);
  assert.equal(data[3], 128);
});

test("可复现", () => {
  const a = make(16, 16, (x, y) => [x * 15, y * 15, 120]);
  const b = new Uint8ClampedArray(a);
  const opts = { shadows: [-30, 10, 20], midtones: [5, -5, 0], highlights: [20, 0, -25] };
  colorBalance(a, 16, 16, opts);
  colorBalance(b, 16, 16, opts);
  assert.deepEqual(Array.from(a), Array.from(b));
});

test("五套预设都合法，且除 none 外都真的改像素", () => {
  assert.equal(PRESETS[0].key, "none");
  for (const p of PRESETS) {
    assert.ok(p.key && p.label, "预设要带 key 与 label");
    const data = make(8, 8, [128, 120, 110]);
    const copy = Array.from(data);
    const changed = colorBalance(data, 8, 8, p);
    if (p.key === "none") {
      assert.equal(changed, false);
      assert.deepEqual(Array.from(data), copy);
    } else {
      assert.equal(changed, true, `${p.key} 没改像素`);
    }
  }
});

test("presetOf 给副本，未知键返回 null", () => {
  const a = presetOf("warm");
  assert.ok(a);
  a.shadows[0] = 999;
  assert.notEqual(presetOf("warm").shadows[0], 999);
  assert.equal(presetOf("nope"), null);
});

test("三根轴的名称表可用", () => {
  assert.equal(AXES.length, 3);
  for (const a of AXES) assert.equal(typeof a, "string");
});

test("1×1 与零尺寸不崩", () => {
  const one = make(1, 1, [128, 128, 128]);
  assert.equal(colorBalance(one, 1, 1, { midtones: [50, 0, 0] }), true);
  const empty = new Uint8ClampedArray(0);
  assert.equal(colorBalance(empty, 0, 0, { midtones: [50, 0, 0] }), true);
});

test("全黑图加正偏移不会变成负值", () => {
  const data = make(2, 2, [0, 0, 0]);
  colorBalance(data, 2, 2, { shadows: [-100, -100, -100], preserveLuma: false });
  for (let i = 0; i < data.length; i += 4) {
    assert.ok(data[i] >= 0 && data[i + 1] >= 0 && data[i + 2] >= 0);
  }
});
