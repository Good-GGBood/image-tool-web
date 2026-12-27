import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT,
  MAX_GAIN,
  MIN_GAIN,
  MODES,
  autoGain,
  isIdentity,
  meanLuma,
  mergeFrames,
  normalize,
} from "../src/core/multiframe.js";

/** 造一张纯色 RGBA 图。 */
function solid(w, h, r, g, b, a = 255) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = r;
    data[i + 1] = g;
    data[i + 2] = b;
    data[i + 3] = a;
  }
  return { data, width: w, height: h };
}

/** 棋盘噪声：相邻列一暗一亮，用来量平均对噪声的压制。 */
function stripes(w, h, base, amp) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const i = (y * w + x) * 4;
      const v = x % 2 ? base + amp : base - amp;
      data[i] = v;
      data[i + 1] = v;
      data[i + 2] = v;
      data[i + 3] = 255;
    }
  }
  return { data, width: w, height: h };
}

function lumaAt(frame, x, y) {
  const i = (y * frame.width + x) * 4;
  return frame.data[i] * 0.299 + frame.data[i + 1] * 0.587 + frame.data[i + 2] * 0.114;
}

test("normalize 兜住坏参数", () => {
  assert.deepEqual(normalize(), { mode: "average", strength: 100, gain: null });
  assert.equal(normalize({ mode: "nope" }).mode, "average");
  assert.equal(normalize({ strength: -10 }).strength, 0);
  assert.equal(normalize({ strength: 500 }).strength, 100);
  assert.equal(normalize({ strength: "" }).strength, DEFAULT.strength);
  assert.equal(normalize({ gain: 99 }).gain, MAX_GAIN);
  assert.equal(normalize({ gain: 0.01 }).gain, MIN_GAIN);
  assert.equal(normalize({ gain: "" }).gain, null);
  assert.ok(MODES.every(([key]) => ["average", "blend"].includes(key)));
});

test("isIdentity：没帧、强度为 0、没给参数都不干活", () => {
  assert.equal(isIdentity(), true);
  assert.equal(isIdentity({ strength: 100, frames: [] }), true);
  assert.equal(isIdentity({ strength: 0.4, frames: [solid(2, 2, 1, 2, 3)] }), true);
  assert.equal(isIdentity({ strength: 100, frames: [solid(2, 2, 1, 2, 3)] }), false);
});

test("meanLuma 跳过透明像素，空图返回 0", () => {
  const f = solid(2, 2, 0, 0, 0);
  f.data[3] = 0;
  assert.equal(meanLuma(f.data, 2, 2), 0);
  assert.equal(meanLuma(new Uint8ClampedArray(0), 0, 0), 0);
  const g = solid(2, 2, 200, 200, 200);
  assert.ok(Math.abs(meanLuma(g.data, 2, 2) - 200) < 1e-6);
});

test("autoGain 夹在 0.25–4，任一侧全黑时退回 1", () => {
  assert.equal(autoGain(100, 0), 1);
  assert.equal(autoGain(0, 100), 1);
  assert.equal(autoGain(200, 100), 2);
  assert.equal(autoGain(255, 2), MAX_GAIN);
  assert.equal(autoGain(2, 255), MIN_GAIN);
});

test("没有帧、尺寸对不上的帧都不干活", () => {
  const base = solid(4, 4, 100, 100, 100);
  assert.equal(mergeFrames(base, [], { strength: 100 }).touched, false);
  const wrong = solid(2, 2, 50, 50, 50);
  const r = mergeFrames(base, [wrong], { strength: 100 });
  assert.equal(r.touched, false);
  assert.equal(base.data[0], 100);
});

test("两张一模一样，平均之后还是它", () => {
  const a = solid(4, 4, 90, 120, 150);
  const b = solid(4, 4, 90, 120, 150);
  const r = mergeFrames(a, [b], { strength: 100 });
  assert.equal(r.touched, true);
  assert.deepEqual(Array.from(a.data.slice(0, 8)), [90, 120, 150, 255, 90, 120, 150, 255]);
  assert.ok(Math.abs(r.gains[0] - 1) < 1e-9);
});

test("半亮的第二帧被自动增益拉回同一曝光", () => {
  const a = solid(4, 4, 200, 200, 200);
  const b = solid(4, 4, 100, 100, 100);
  const r = mergeFrames(a, [b], { strength: 100 });
  assert.ok(Math.abs(r.gains[0] - 2) < 1e-6);
  // 平均后仍在 200 上下（只有一点点量化误差）
  assert.ok(Math.abs(a.data[0] - 200) <= 1);
});

test("第二帧的噪声被平均压掉一半", () => {
  const base = stripes(8, 4, 128, 0);
  const noisy = stripes(8, 4, 128, 40);
  const before = Math.abs(lumaAt(noisy, 0, 0) - lumaAt(noisy, 1, 0));
  assert.ok(Math.abs(before - 80) < 1e-6);
  mergeFrames(base, [noisy], { strength: 100 });
  const after = Math.abs(lumaAt(base, 0, 0) - lumaAt(base, 1, 0));
  assert.ok(Math.abs(after - 40) < 1.5, `相邻差应减半，实际 ${after}`);
});

test("强度 0.5 只走一半", () => {
  // 自动增益会把第二帧拉平，看不出混合比例，所以这里手动给 0.5 的增益
  const a = solid(2, 2, 200, 200, 200);
  mergeFrames(a, [solid(2, 2, 100, 100, 100)], { strength: 50, gain: 0.5 });
  // 平均 (200 + 50) / 2 = 125，一半混回 → 162.5
  assert.equal(a.data[0], 163);
});

test("blend 模式让暗基图往亮帧靠", () => {
  const a = solid(4, 4, 20, 20, 20);
  const b = solid(4, 4, 200, 200, 200);
  mergeFrames(a, [b], { strength: 100, gain: 1, mode: "blend" });
  assert.ok(a.data[0] > 100, `应明显变亮，实际 ${a.data[0]}`);
  assert.ok(a.data[0] < 200);
});

test("blend 模式不会把已经准确的亮度改坏", () => {
  const a = solid(4, 4, 128, 128, 128);
  const b = solid(4, 4, 255, 255, 255);
  mergeFrames(a, [b], { strength: 100, gain: 1, mode: "blend" });
  assert.ok(Math.abs(a.data[0] - 128) < 10, `应几乎不动，实际 ${a.data[0]}`);
});

test("手动 gain 覆盖自动值", () => {
  const a = solid(2, 2, 100, 100, 100);
  const r = mergeFrames(a, [solid(2, 2, 100, 100, 100)], { strength: 100, gain: 1.5 });
  assert.equal(r.gains[0], 1.5);
});

test("多帧一起平均，gains 长度跟着帧数", () => {
  const a = solid(2, 2, 60, 60, 60);
  const r = mergeFrames(a, [solid(2, 2, 60, 60, 60), solid(2, 2, 120, 120, 120)], { strength: 100 });
  assert.equal(r.count, 2);
  assert.equal(r.gains.length, 2);
  assert.ok(Math.abs(a.data[0] - 60) <= 2, `实际 ${a.data[0]}`);
});

test("透明像素原样留着", () => {
  const a = solid(2, 2, 10, 20, 30, 0);
  mergeFrames(a, [solid(2, 2, 220, 220, 220)], { strength: 100 });
  assert.deepEqual(Array.from(a.data.slice(0, 4)), [10, 20, 30, 0]);
});

test("blend 模式下透明像素也不被填上颜色", () => {
  const a = solid(2, 2, 10, 20, 30, 0);
  mergeFrames(a, [solid(2, 2, 220, 220, 220)], { strength: 100, mode: "blend" });
  assert.equal(a.data[3], 0);
  assert.equal(a.data[0], 10);
});
