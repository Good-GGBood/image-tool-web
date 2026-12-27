import test from "node:test";
import assert from "node:assert/strict";

import {
  DEFAULT,
  focusMap,
  focusStack,
  isIdentity,
  normalize,
  powerOf,
  sharpnessMap,
  smoothRadius,
} from "../src/core/focusstack.js";

const W = 64;
const H = 64;

function blank(w, h, [r, g, b, a] = [128, 128, 128, 255]) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    data[i * 4] = r;
    data[i * 4 + 1] = g;
    data[i * 4 + 2] = b;
    data[i * 4 + 3] = a;
  }
  return { data, width: w, height: h };
}

/** 棋盘：每隔 4 像素黑白互换，拉普拉斯处处跳得大。 */
function checker(w, h, x0 = 0, x1 = null) {
  const frame = blank(w, h);
  const end = x1 ?? w;
  for (let y = 0; y < h; y++) {
    for (let x = x0; x < end; x++) {
      const on = ((x >> 2) + (y >> 2)) % 2 === 0 ? 255 : 0;
      const p = (y * w + x) * 4;
      frame.data[p] = on;
      frame.data[p + 1] = on;
      frame.data[p + 2] = on;
    }
  }
  return frame;
}

/** 左半实、右半空（也用于反过来拼）。 */
function half(sharpLeft) {
  const frame = blank(W, H);
  const src = checker(W, H);
  const [from, to] = sharpLeft ? [0, W / 2] : [W / 2, W];
  for (let y = 0; y < H; y++) {
    for (let x = from; x < to; x++) {
      const p = (y * W + x) * 4;
      frame.data[p] = src.data[p];
      frame.data[p + 1] = src.data[p + 1];
      frame.data[p + 2] = src.data[p + 2];
    }
  }
  return frame;
}

/** 区域平均清晰度：只看内部，避开边界那圈。 */
function sharpnessIn(frame, x0, x1) {
  const map = sharpnessMap(frame.data, frame.width, frame.height);
  let sum = 0;
  let n = 0;
  for (let y = 2; y < frame.height - 2; y++) {
    for (let x = x0; x < x1; x++) {
      sum += map[y * frame.width + x];
      n++;
    }
  }
  return sum / n;
}

test("normalize 夹值并给默认", () => {
  assert.deepEqual(normalize(undefined), DEFAULT);
  assert.deepEqual(normalize({ sharpness: -20, smooth: 999, strength: "x" }), {
    sharpness: 0,
    smooth: 100,
    strength: DEFAULT.strength,
  });
  // 空串与 null 当成没给，不能变成 0
  assert.deepEqual(normalize({ sharpness: "", smooth: null, strength: "" }), DEFAULT);
});

test("isIdentity：少于两帧或强度为 0", () => {
  const f = blank(W, H);
  assert.equal(isIdentity(null), true);
  assert.equal(isIdentity({ frames: [] }), true);
  assert.equal(isIdentity({ frames: [f] }), true);
  assert.equal(isIdentity({ frames: [f, f], strength: 0 }), true);
  assert.equal(isIdentity({ frames: [f, f], strength: 100 }), false);
});

test("糊开半径与幂次都随滑杆单调增，两端对上", () => {
  assert.equal(smoothRadius(0), 1);
  assert.equal(smoothRadius(100), 12);
  assert.ok(smoothRadius(50) > smoothRadius(10));
  assert.equal(powerOf(0), 1);
  assert.equal(powerOf(100), 5);
  assert.ok(powerOf(70) > powerOf(30));
});

test("清晰的地方拉普拉斯大，纯色处为 0", () => {
  const flat = sharpnessIn(blank(W, H), 2, W - 2);
  const sharp = sharpnessIn(checker(W, H), 2, W - 2);
  assert.equal(flat, 0);
  assert.ok(sharp > 100, `sharp=${sharp}`);
});

test("糊开之后相邻像素的落差变小，总量守住", () => {
  const frame = checker(W, H);
  const raw = sharpnessMap(frame.data, W, H);
  const soft = focusMap(frame, { smooth: 100 });
  let jumpRaw = 0;
  let jumpSoft = 0;
  for (let x = 1; x < W; x++) {
    jumpRaw += Math.abs(raw[32 * W + x] - raw[32 * W + x - 1]);
    jumpSoft += Math.abs(soft[32 * W + x] - soft[32 * W + x - 1]);
  }
  assert.ok(jumpSoft < jumpRaw, `soft=${jumpSoft} raw=${jumpRaw}`);
});

test("只有一帧时原样返回副本", () => {
  const frame = checker(W, H);
  const out = focusStack([frame]);
  assert.equal(out.width, W);
  assert.equal(out.height, H);
  assert.deepEqual([...out.data], [...frame.data]);
  assert.notEqual(out.data, frame.data); // 必须是副本，别把画布缓冲交出去
});

test("没有帧、帧全是坏值时返回 null", () => {
  assert.equal(focusStack([]), null);
  assert.equal(focusStack(null), null);
  assert.equal(focusStack([null, {}, { data: null, width: 0, height: 0 }]), null);
});

test("尺寸不一致的帧被丢掉，输出按第一帧的尺寸", () => {
  const a = half(true);
  const b = half(false);
  const odd = blank(32, 32, [255, 0, 0]);
  const out = focusStack([a, odd, b], { strength: 100 });
  assert.equal(out.width, W);
  assert.equal(out.height, H);
  // 剩下两帧才是合成依据：左半该是实的
  assert.ok(sharpnessIn(out, 2, W / 2 - 2) > sharpnessIn(b, 2, W / 2 - 2));
});

test("左右各实一半的两帧，合成后两边都实", () => {
  const a = half(true); // 左实右虚
  const b = half(false); // 左虚右实
  const out = focusStack([a, b], { strength: 100, smooth: 40, sharpness: 60 });
  const left = sharpnessIn(out, 2, W / 2 - 2);
  const right = sharpnessIn(out, W / 2 + 2, W - 2);
  assert.ok(left > sharpnessIn(b, 2, W / 2 - 2), `left=${left}`);
  assert.ok(right > sharpnessIn(a, W / 2 + 2, W - 2), `right=${right}`);
  // 两边都该接近「实」的那一帧，不该被对半稀释
  assert.ok(left > sharpnessIn(a, 2, W / 2 - 2) * 0.8, `left=${left}`);
  assert.ok(right > sharpnessIn(b, W / 2 + 2, W - 2) * 0.8, `right=${right}`);
});

test("两帧都实的地方不被抹平", () => {
  const a = checker(W, H);
  const b = checker(W, H);
  const out = focusStack([a, b], { strength: 100 });
  assert.ok(sharpnessIn(out, 2, W - 2) > sharpnessIn(a, 2, W - 2) * 0.95);
});

test("强度 0 时等于第一帧", () => {
  const a = checker(W, H);
  const b = blank(W, H, [255, 0, 0]);
  const out = focusStack([a, b], { strength: 0 });
  assert.deepEqual([...out.data], [...a.data]);
});

test("强度一半落在两帧之间", () => {
  const a = blank(W, H, [0, 0, 0]);
  const b = blank(W, H, [200, 200, 200]);
  const full = focusStack([a, b], { strength: 100 });
  const mid = focusStack([a, b], { strength: 50 });
  const v = (f) => f.data[4 * (32 * W + 32)];
  assert.ok(v(full) > 90, `full=${v(full)}`); // 黑帧清晰度为 0，白帧也是 0 → 各占一半，等于 100
  assert.ok(v(mid) < v(full), `mid=${v(mid)}`);
});

test("alpha 跟着同一组权重走，不会被硬选", () => {
  // 两帧同为纯色 → 清晰度都是 0 → 权重相等，alpha 该是两者的平均而不是挑一个
  const a = blank(W, H, [128, 128, 128, 255]);
  const b = blank(W, H, [128, 128, 128, 0]);
  const out = focusStack([a, b], { strength: 100 });
  const p = (32 * W + 32) * 4 + 3;
  assert.ok(out.data[p] > 100 && out.data[p] < 160, `alpha=${out.data[p]}`);
});

test("同一组参数跑两次逐字节相同", () => {
  const a = half(true);
  const b = half(false);
  const one = focusStack([a, b], { strength: 80, sharpness: 70, smooth: 30 });
  const two = focusStack([a, b], { strength: 80, sharpness: 70, smooth: 30 });
  assert.deepEqual([...one.data], [...two.data]);
});

test("过渡滑杆真的改变结果", () => {
  const a = half(true);
  const b = half(false);
  const hard = focusStack([a, b], { strength: 100, sharpness: 100, smooth: 0 });
  const soft = focusStack([a, b], { strength: 100, sharpness: 0, smooth: 100 });
  let diff = 0;
  for (let i = 0; i < hard.data.length; i++) diff += Math.abs(hard.data[i] - soft.data[i]);
  assert.ok(diff > 0);
});

test("1×1 与小画布不崩", () => {
  const one = blank(1, 1);
  const two = blank(1, 1, [10, 20, 30]);
  const out = focusStack([one, two], { strength: 100 });
  assert.equal(out.data.length, 4);
  const tiny = focusStack([blank(2, 2), blank(2, 2, [0, 0, 0])], { strength: 100 });
  assert.equal(tiny.data.length, 16);
});
