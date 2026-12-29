import test from "node:test";
import assert from "node:assert/strict";
import { frameOrder, frameSize, drawFrame, frameBudget } from "../src/studio/animation-task.js";

test("往返不重复首尾，不修改原来的图片顺序", () => {
  assert.deepEqual(frameOrder(0, "bounce"), []);
  assert.deepEqual(frameOrder(1, "bounce"), [0]);
  assert.deepEqual(frameOrder(2, "bounce"), [0, 1]);
  assert.deepEqual(frameOrder(4, "bounce"), [0, 1, 2, 3, 2, 1]);
  assert.deepEqual(frameOrder(4, "reverse"), [3, 2, 1, 0]);
  assert.deepEqual(frameOrder(4), [0, 1, 2, 3]);
});

test("取不同方向帧的公共画幅，最大边只缩小，极细一边至少为一像素", () => {
  const frames = [{ width: 36, height: 12 }, { width: 12, height: 72 }];
  assert.deepEqual(frameSize(frames, 720), { width: 36, height: 72 });
  assert.deepEqual(frameSize(frames, 24), { width: 12, height: 24 });
  assert.deepEqual(frameSize([{ width: 2400, height: 1 }], 120), { width: 120, height: 1 });
});

test("换帧先清空整个画布，横竖图逐帧居中，补透明边", () => {
  const calls = [];
  const ctx = { clearRect: (...box) => calls.push(["clear", ...box]) };
  const draw = (cx, item, ...box) => calls.push([item.id, ...box]);
  drawFrame(ctx, { id: "a", width: 16, height: 8 }, 32, 48, draw);
  drawFrame(ctx, { id: "b", width: 1, height: 2400 }, 32, 48, draw);
  assert.deepEqual(calls, [
    ["clear", 0, 0, 32, 48], ["a", 0, 16, 32, 16],
    ["clear", 0, 0, 32, 48], ["b", 16, 0, 1, 48],
  ]);
});

test("帧预算按独立图片估算，建议能满足预算的最大可选档位", () => {
  const list = Array(100).fill({ width: 2000, height: 2000 });
  const { suggested, pixels } = frameBudget(list, 1600);
  assert.equal(pixels, 256e6);
  assert.equal(suggested, 880);
  assert.ok(!frameBudget(list, suggested).large);
  assert.ok(frameBudget(list, suggested + 20).large);
  const low = frameBudget(list, 120, 100);
  assert.equal(low.suggested, null);
  assert.equal(low.large, true);
});
