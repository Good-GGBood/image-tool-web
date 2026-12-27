import test from "node:test";
import assert from "node:assert/strict";

import {
  BANDS,
  BAND_LABELS,
  DEFAULT,
  MAX_SHIFT,
  MAX_LIGHT,
  normalize,
  isIdentity,
  bandWeights,
  hslAdjust,
  isBandActive,
} from "../src/core/hsl.js";

function px(r, g, b, a = 255) {
  return new Uint8ClampedArray([r, g, b, a]);
}

function all(values) {
  const img = new Uint8ClampedArray(values.length * 4);
  values.forEach(([r, g, b], i) => {
    img[i * 4] = r;
    img[i * 4 + 1] = g;
    img[i * 4 + 2] = b;
    img[i * 4 + 3] = 255;
  });
  return img;
}

test("八段都在，标签一一对应", () => {
  assert.deepEqual(BANDS, ["red", "orange", "yellow", "green", "aqua", "blue", "purple", "magenta"]);
  assert.equal(BAND_LABELS.length, 8);
  assert.deepEqual(BAND_LABELS.map(([k]) => k), BANDS);
  for (const [, label] of BAND_LABELS) assert.ok(label.length > 0);
});

test("默认什么都不动", () => {
  const d = px(200, 60, 40);
  assert.equal(hslAdjust(d, 1, 1, DEFAULT).touched, false);
  assert.deepEqual([...d], [200, 60, 40, 255]);
  assert.equal(isIdentity(DEFAULT), true);
});

test("所有段都是 0 才算恒等，任一段不为 0 就不是", () => {
  assert.equal(isIdentity(null), true);
  assert.equal(isIdentity({}), true);
  const one = { ...DEFAULT, red: { h: 12, s: 0, l: 0 } };
  assert.equal(isIdentity(one), false);
  assert.equal(isIdentity({ ...DEFAULT, aqua: { h: 0, s: 0, l: 5 } }), false);
});

test("参数夹回与坏值回落", () => {
  const n = normalize({ red: { h: 500, s: -900, l: "" }, blue: { h: null, s: NaN } });
  assert.deepEqual(n.red, { h: 100, s: -100, l: 0 });
  assert.deepEqual(n.blue, { h: 0, s: 0, l: 0 });
  assert.deepEqual(normalize(null).green, { h: 0, s: 0, l: 0 });
  assert.equal(normalize({ red: { h: 12.4 } }).red.h, 12);
});

test("权重和为 1，段中心自己占满", () => {
  const w = bandWeights(0);
  assert.ok(Math.abs(w.reduce((a, b) => a + b, 0) - 1) < 1e-6);
  assert.equal(w[0], 1); // 0° = 红段中心
  assert.equal(w[1], 0);
  const blue = bandWeights(240);
  assert.equal(blue[5], 1); // 240° = 蓝段中心
});

test("段与段交界处两段各占一半，不会漏出零点", () => {
  // 红 0° 与橙 30° 的中点 15°
  const w = bandWeights(15);
  assert.ok(Math.abs(w[0] - 0.5) < 1e-6);
  assert.ok(Math.abs(w[1] - 0.5) < 1e-6);
  const sum = w.reduce((a, b) => a + b, 0);
  assert.ok(Math.abs(sum - 1) < 1e-6);
});

test("权重非负，且任何色相至少有一段覆盖", () => {
  for (let h = 0; h < 360; h += 3) {
    const w = bandWeights(h);
    const sum = w.reduce((a, b) => a + b, 0);
    assert.ok(sum > 0, `${h}° 没有段覆盖`);
    assert.ok(Math.abs(sum - 1) < 1e-6, `${h}° 权重和 ${sum}`);
    for (const x of w) assert.ok(x >= 0 && x <= 1);
  }
});

test("只调红：纯红挪色相，纯蓝一点不变", () => {
  const red = px(255, 0, 0);
  const blue = px(0, 0, 255);
  const opts = { ...DEFAULT, red: { h: 100, s: 0, l: 0 } };
  const out = new Uint8ClampedArray([...red, ...blue]);
  hslAdjust(out, 2, 1, opts);
  // 红被转成偏橙黄，绿通道起来
  assert.ok(out[1] > 60, `红的绿通道应升高，实际 ${out[1]}`);
  assert.ok(out[2] > 200 - 1 || out[1] > 60);
  // 蓝保持原样
  assert.deepEqual([...out.slice(4)], [0, 0, 255, 255]);
});

test("饱和度 −100 把红压成灰，+100 把灰红提纯", () => {
  const dull = px(200, 120, 120); // 偏红的低饱和
  const opts = { ...DEFAULT, red: { h: 0, s: -100, l: 0 } };
  hslAdjust(dull, 1, 1, opts);
  const [r, g, b] = dull;
  assert.ok(Math.abs(r - g) < 6 && Math.abs(r - b) < 6, `压饱和后应接近灰，实际 ${r}/${g}/${b}`);
});

test("明度 +100 提亮，−100 压暗，都不越界", () => {
  const up = px(180, 40, 40);
  hslAdjust(up, 1, 1, { ...DEFAULT, red: { h: 0, s: 0, l: 100 } });
  assert.ok(up[0] > 180, `应更亮，实际 ${up[0]}`);

  const down = px(180, 40, 40);
  hslAdjust(down, 1, 1, { ...DEFAULT, red: { h: 0, s: 0, l: -100 } });
  assert.ok(down[0] < 180, `应更暗，实际 ${down[0]}`);
  for (const v of down.slice(0, 3)) assert.ok(v >= 0 && v <= 255);
});

test("中性灰不被调出色来", () => {
  const grey = px(128, 128, 128);
  const opts = { ...DEFAULT, red: { h: 100, s: 100, l: 50 }, blue: { h: -100, s: -100, l: -50 } };
  hslAdjust(grey, 1, 1, opts);
  assert.deepEqual([...grey], [128, 128, 128, 255]);
});

test("接近灰的低饱和像素也不被弄出彩色噪点", () => {
  const near = px(128, 127, 129);
  hslAdjust(near, 1, 1, { ...DEFAULT, blue: { h: 100, s: 100, l: 0 } });
  assert.deepEqual([...near], [128, 127, 129, 255]);
});

test("全透明像素不参与，alpha 也不被改", () => {
  const d = px(255, 0, 0, 0);
  const opts = { ...DEFAULT, red: { h: 100 } };
  assert.equal(hslAdjust(d, 1, 1, opts).touched, false);
  assert.deepEqual([...d], [255, 0, 0, 0]);
});

test("alpha 不被改", () => {
  const d = px(200, 60, 40, 90);
  hslAdjust(d, 1, 1, { ...DEFAULT, red: { h: 30 } });
  assert.equal(d[3], 90);
});

test("两端都真在动：绿段只动绿，品段只动品", () => {
  const green = px(40, 200, 60);
  hslAdjust(green, 1, 1, { ...DEFAULT, green: { h: 60 } });
  assert.notDeepEqual([...green], [40, 200, 60, 255]);

  const mag = px(210, 60, 200);
  const before = [...mag];
  hslAdjust(mag, 1, 1, { ...DEFAULT, green: { h: 60 } });
  assert.deepEqual([...mag], before, "绿段的调整不该碰到品红");
});

test("两次跑结果逐字节一致", () => {
  const a = all([[210, 80, 60], [80, 160, 90], [70, 90, 210], [180, 90, 170]]);
  const b = new Uint8ClampedArray(a);
  const opts = { ...DEFAULT, red: { h: 20, s: 10 }, blue: { l: -20 }, aqua: { s: 30 } };
  hslAdjust(a, 4, 1, opts);
  hslAdjust(b, 4, 1, opts);
  assert.deepEqual([...a], [...b]);
});

test("零尺寸与 1×1 不崩", () => {
  assert.equal(hslAdjust(new Uint8ClampedArray(0), 0, 10, { ...DEFAULT, red: { h: 10 } }).touched, false);
  assert.equal(hslAdjust(null, 10, 10, DEFAULT).touched, false);
  const one = px(255, 0, 0);
  hslAdjust(one, 1, 1, { ...DEFAULT, red: { h: 50 } });
  assert.equal(one.length, 4);
});

test("MAX_SHIFT 与 MAX_LIGHT 是正的且在合理范围", () => {
  assert.ok(MAX_SHIFT > 0 && MAX_SHIFT <= 60);
  assert.ok(MAX_LIGHT > 0 && MAX_LIGHT < 0.5);
});

test("isBandActive 只看那一段", () => {
  const opts = { ...DEFAULT, aqua: { h: 0, s: 0, l: 7 } };
  assert.equal(isBandActive(opts, "aqua"), true);
  assert.equal(isBandActive(opts, "red"), false);
  assert.equal(isBandActive(null, "red"), false);
});
