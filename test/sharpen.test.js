import test from "node:test";
import assert from "node:assert/strict";

const { DEFAULT, boxBlur, unsharp } = await import("../src/core/sharpen.js");

/** 左边全黑、右边全白的图：中间一条竖直的硬边 */
function edgeImage(width, height) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const at = (y * width + x) * 4;
      const v = x < width / 2 ? 0 : 255;
      data[at] = v;
      data[at + 1] = v;
      data[at + 2] = v;
      data[at + 3] = 255;
    }
  }
  return data;
}

function pixelAt(data, width, x, y) {
  const at = (y * width + x) * 4;
  return [data[at], data[at + 1], data[at + 2], data[at + 3]];
}

/** 硬边上跨过去的最大跳变，用来量"锐不锐" */
function edgeJump(data, width, y) {
  let worst = 0;
  for (let x = 1; x < width; x++) {
    const a = pixelAt(data, width, x - 1, y)[0];
    const b = pixelAt(data, width, x, y)[0];
    worst = Math.max(worst, Math.abs(b - a));
  }
  return worst;
}

test("强度为 0 时不动像素", () => {
  const data = edgeImage(16, 8);
  const before = data.slice();
  assert.equal(unsharp(data, 16, 8, { amount: 0 }), false);
  assert.deepEqual([...data], [...before]);
});

test("默认就是不锐化：初始状态不能偷偷改像素", () => {
  assert.equal(DEFAULT.amount, 0);
  assert.equal(DEFAULT.radius, 1);
  assert.equal(DEFAULT.threshold, 0);
});

test("盒式模糊把硬边抹平：跨边的跳变变小", () => {
  const data = edgeImage(16, 8);
  const soft = boxBlur(data, 16, 8, 2);
  const flat = new Uint8ClampedArray(soft.length);
  for (let i = 0; i < soft.length; i++) flat[i] = soft[i];
  assert.ok(edgeJump(flat, 16, 4) < edgeJump(data, 16, 4));
});

test("纯色图模糊后还是同一个颜色", () => {
  const width = 8;
  const height = 8;
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = 40;
    data[i + 1] = 90;
    data[i + 2] = 200;
    data[i + 3] = 255;
  }
  const out = boxBlur(data, width, height, 3);
  for (let i = 0; i < out.length; i += 4) {
    assert.ok(Math.abs(out[i] - 40) < 0.01);
    assert.ok(Math.abs(out[i + 1] - 90) < 0.01);
    assert.ok(Math.abs(out[i + 2] - 200) < 0.01);
  }
});

test("锐化让硬边两侧的反差变大", () => {
  const width = 16;
  const height = 8;
  // 先人为做一条稍软的边，否则 0/255 已经到顶，锐化无处可去
  const base = edgeImage(width, height);
  const softBlur = boxBlur(base, width, height, 2);
  const soft = new Uint8ClampedArray(softBlur.length);
  for (let i = 0; i < softBlur.length; i++) soft[i] = softBlur[i];

  const before = edgeJump(soft, width, 4);
  const copy = soft.slice();
  assert.equal(unsharp(copy, width, height, { amount: 100, radius: 1 }), true);
  assert.ok(edgeJump(copy, width, 4) >= before);
  // 边缘外侧（黑区）被压得更黑，内侧被推得更白
  assert.ok(pixelAt(copy, width, width / 2 - 1, 4)[0] <= pixelAt(soft, width, width / 2 - 1, 4)[0]);
  assert.ok(pixelAt(copy, width, width / 2 + 1, 4)[0] >= pixelAt(soft, width, width / 2 + 1, 4)[0]);
});

test("负强度就是柔化：跨边跳变变小", () => {
  const width = 16;
  const height = 8;
  const data = edgeImage(width, height);
  const before = edgeJump(data, width, 4);
  assert.equal(unsharp(data, width, height, { amount: -80, radius: 1 }), true);
  assert.ok(edgeJump(data, width, 4) < before);
});

test("阈值挡住平坦区：纯色图开阈值后一个像素都不变", () => {
  const width = 8;
  const height = 8;
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = 128;
    data[i + 1] = 128;
    data[i + 2] = 128;
    data[i + 3] = 255;
  }
  const before = data.slice();
  unsharp(data, width, height, { amount: 100, radius: 1, threshold: 4 });
  assert.deepEqual([...data], [...before]);
});

test("不碰 alpha 通道", () => {
  const width = 12;
  const height = 6;
  const data = edgeImage(width, height);
  for (let i = 3; i < data.length; i += 4) data[i] = 128;
  unsharp(data, width, height, { amount: 90 });
  for (let i = 3; i < data.length; i += 4) assert.equal(data[i], 128);
});

test("全透明像素不参与运算", () => {
  const width = 8;
  const height = 4;
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = 10;
    data[i + 1] = 20;
    data[i + 2] = 30;
    data[i + 3] = 0;
  }
  unsharp(data, width, height, { amount: 100 });
  assert.deepEqual(pixelAt(data, width, 3, 2), [10, 20, 30, 0]);
});
