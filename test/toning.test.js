import test from "node:test";
import assert from "node:assert/strict";
import { DEFAULT, MAX_SAT, PRESETS, applyToning, hueRgb, isIdentity, normalize, presetOf, weightsAt } from "../src/core/toning.js";

const px = (...rgba) => new Uint8ClampedArray(rgba);

test("默认参数不动像素", () => {
  const d = px(120, 120, 120, 255);
  assert.equal(isIdentity(DEFAULT), true);
  assert.equal(applyToning(d, 1, 1, DEFAULT), false);
  assert.deepEqual([...d], [120, 120, 120, 255]);
});

test("色相 0 是纯红，120 是纯绿，240 是纯蓝", () => {
  assert.deepEqual(hueRgb(0), [1, 0, 0]);
  assert.deepEqual(hueRgb(120), [0, 1, 0]);
  assert.deepEqual(hueRgb(240), [0, 0, 1]);
  assert.deepEqual(hueRgb(-120), hueRgb(240));
});

test("交接点处两边权重都是 0", () => {
  const [lo, hi] = weightsAt(0.5, 0.5);
  assert.equal(lo, 0);
  assert.equal(hi, 0);
});

test("越暗暗部权重越大、越亮亮部权重越大，且不超过 1", () => {
  const [lo0, hi0] = weightsAt(0, 0.5);
  assert.ok(lo0 > 0.99 && hi0 === 0);
  const [lo1, hi1] = weightsAt(1, 0.5);
  assert.ok(hi1 > 0.99 && lo1 === 0);
  for (let l = 0; l <= 1; l += 0.05) {
    const [a, b] = weightsAt(l, 0.4);
    assert.ok(a + b <= 1.0000001, `和不超过 1：${l}`);
  }
});

test("交接点往亮处移，暗部管得更宽", () => {
  // balance 是交接点的亮度：0.5 的一半亮度正好在交界上，权重为 0；
  // 把它挪到 0.7，同一处亮度就落进暗部内侧了。
  const [loLow] = weightsAt(0.5, 0.3);
  const [loHigh] = weightsAt(0.5, 0.7);
  assert.equal(loLow, 0);
  assert.ok(loHigh > 0.28 && loHigh < 0.29, `实际 ${loHigh}`);
});

test("暗部只被暗部色相推，亮部只被亮部色相推", () => {
  const opts = { shadow: { hue: 240, sat: 100 }, highlight: { hue: 60, sat: 100 }, balance: 0.5 };
  const dark = px(10, 10, 10, 255);
  applyToning(dark, 1, 1, opts);
  // 蓝相：色相 240 的 rgb 是 [0,0,1]，delta = (x-0.5)*PEAK → 红绿都被压到 0，蓝抬起来
  assert.ok(dark[2] - 10 > 40, `暗部应该偏蓝，实际 ${[...dark]}`);
  const light = px(245, 245, 245, 255);
  applyToning(light, 1, 1, opts);
  // 黄相：色相 60 的 rgb 是 [1,1,0]，蓝被压下去 → 偏黄
  assert.ok(light[2] < 245, `亮部应该偏黄（蓝减少），实际 ${[...light]}`);
  assert.ok(light[0] >= 245);
});

test("中性灰被染上颜色，但明暗顺序不变", () => {
  const opts = { shadow: { hue: 200, sat: 70 }, highlight: { hue: 40, sat: 70 }, balance: 0.5 };
  const ramp = new Uint8ClampedArray(6 * 4);
  [0, 51, 102, 153, 204, 255].forEach((v, k) => {
    ramp[k * 4] = v; ramp[k * 4 + 1] = v; ramp[k * 4 + 2] = v; ramp[k * 4 + 3] = 255;
  });
  applyToning(ramp, 6, 1, opts);
  const luma = (i) => ramp[i] * 0.299 + ramp[i + 1] * 0.587 + ramp[i + 2] * 0.114;
  for (let k = 1; k < 6; k += 1) {
    assert.ok(luma(k * 4) > luma((k - 1) * 4), `第 ${k} 格应该比前一格亮`);
  }
});

test("全透明像素不染色", () => {
  const d = px(0, 0, 0, 0);
  applyToning(d, 1, 1, { shadow: { hue: 0, sat: 100 }, highlight: { hue: 0, sat: 100 } });
  assert.deepEqual([...d], [0, 0, 0, 0]);
});

test("alpha 一个字节都不碰", () => {
  const d = px(30, 60, 90, 137);
  applyToning(d, 1, 1, { shadow: { hue: 0, sat: 100 }, highlight: { hue: 0, sat: 0 } });
  assert.equal(d[3], 137);
});

test("染色是加法：原来有颜色的像素还保留自己的色相", () => {
  const opts = { shadow: { hue: 210, sat: 60 }, highlight: { hue: 210, sat: 60 }, balance: 0.95 };
  const red = px(200, 40, 40, 255);
  const blue = px(40, 40, 200, 255);
  applyToning(red, 1, 1, opts);
  applyToning(blue, 1, 1, opts);
  assert.ok(red[0] > red[1] && red[0] > red[2], `红还是红：${[...red]}`);
  assert.ok(blue[2] > blue[0], `蓝还是蓝：${[...blue]}`);
});

test("强度是线性的：拉一倍，偏移量也约一倍", () => {
  const half = px(20, 20, 20, 255);
  const full = px(20, 20, 20, 255);
  applyToning(half, 1, 1, { shadow: { hue: 240, sat: 30 } });
  applyToning(full, 1, 1, { shadow: { hue: 240, sat: 60 } });
  const d1 = half[2] - 20;
  const d2 = full[2] - 20;
  assert.ok(Math.abs(d2 - d1 * 2) <= 2, `期望约 ${d1 * 2}，实际 ${d2}`);
});

test("参数被夹在合法范围内", () => {
  const o = normalize({ shadow: { hue: 400, sat: 500 }, highlight: { hue: -30, sat: -9 }, balance: 5 });
  assert.equal(o.shadow.hue, 40);
  assert.equal(o.shadow.sat, MAX_SAT);
  assert.equal(o.highlight.hue, 330);
  assert.equal(o.highlight.sat, 0);
  assert.equal(o.balance, 0.95);
});

test("每个预设都能直接用，且 none 是恒等", () => {
  for (const p of PRESETS) {
    const o = presetOf(p.key);
    assert.ok(o, p.key);
    const d = px(90, 90, 90, 255);
    assert.equal(applyToning(d, 1, 1, o), p.key !== "none", p.key);
  }
  assert.equal(presetOf("nope"), null);
});

test("1×1 与空图都不报错", () => {
  assert.equal(applyToning(new Uint8ClampedArray(0), 0, 0, { shadow: { hue: 0, sat: 50 } }), true);
  const one = px(128, 128, 128, 255);
  assert.equal(applyToning(one, 1, 1, { shadow: { hue: 0, sat: 50 } }), true);
});
