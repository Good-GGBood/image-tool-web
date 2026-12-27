import test from "node:test";
import assert from "node:assert/strict";
import { DEFAULT, IDENTITY, PRESETS, normalizeMatrix, mixChannels, isIdentity, matrixOf } from "../src/core/channel.js";

function make(w, h, fn) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const [r, g, b] = fn(x, y);
      const i = (y * w + x) * 4;
      data[i] = r; data[i + 1] = g; data[i + 2] = b; data[i + 3] = 255;
    }
  }
  return data;
}

test("默认不动像素", () => {
  assert.equal(isIdentity(DEFAULT), true);
  const data = new Uint8ClampedArray([200, 90, 30, 255]);
  assert.equal(mixChannels(data, 1, 1, DEFAULT), false);
  assert.deepEqual([...data], [200, 90, 30, 255]);
});

test("单位矩阵什么都不改，而且直接返回 false", () => {
  const data = new Uint8ClampedArray([77, 123, 9, 255]);
  assert.equal(mixChannels(data, 1, 1, { matrix: IDENTITY, amount: 1 }), false);
  assert.deepEqual([...data], [77, 123, 9, 255]);
});

test("换红蓝就是互换", () => {
  const data = make(1, 1, () => [10, 20, 30]);
  assert.equal(mixChannels(data, 1, 1, { matrix: matrixOf("swapRB"), amount: 1 }), true);
  assert.deepEqual([...data.slice(0, 3)], [30, 20, 10]);
});

test("normalizeMatrix 把百分数换成系数", () => {
  const m = normalizeMatrix([[100, 0, 50], [0, 100, 0], [-50, 0, 100]]);
  assert.equal(m.length, 9);
  assert.equal(m[0], 1);
  assert.equal(m[2], 0.5);
  assert.equal(m[6], -0.5);
});

test("normalizeMatrix 拒绝不成器的东西", () => {
  assert.equal(normalizeMatrix(null), null);
  assert.equal(normalizeMatrix([[1, 2, 3]]), null);
  assert.equal(normalizeMatrix([[1, 2, 3], [4, 5, 6], [7, 8]]), null);
  assert.equal(normalizeMatrix("abc"), null);
});

test("normalizeMatrix 把离谱的系数夹住", () => {
  const m = normalizeMatrix([[10000, -10000, 0], [0, 100, 0], [0, 0, 100]]);
  assert.equal(m[0], 2);
  assert.equal(m[1], -2);
});

test("只用绿通道：三个输出通道都等于绿", () => {
  const data = make(1, 1, () => [10, 200, 30]);
  mixChannels(data, 1, 1, { matrix: matrixOf("monoGreen"), amount: 1 });
  assert.deepEqual([...data.slice(0, 3)], [200, 200, 200]);
});

test("负系数会真的减掉：红通道 = 绿 - 蓝", () => {
  const data = make(1, 1, () => [0, 200, 100]);
  mixChannels(data, 1, 1, {
    matrix: [[0, 100, -100], [0, 100, 0], [0, 0, 100]],
    amount: 1,
  });
  assert.equal(data[0], 100);
});

test("负系数算出负数会被夹到 0", () => {
  const data = make(1, 1, () => [0, 50, 100]);
  mixChannels(data, 1, 1, { matrix: [[0, 100, -100], [0, 100, 0], [0, 0, 100]], amount: 1 });
  assert.equal(data[0], 0);
});

test("超出的值会被夹到 255", () => {
  const data = make(1, 1, () => [200, 200, 200]);
  mixChannels(data, 1, 1, { matrix: [[100, 100, 100], [0, 100, 0], [0, 0, 100]], amount: 1 });
  assert.equal(data[0], 255);
});

test("amount 是线性混合", () => {
  const data = make(1, 1, () => [0, 0, 200]);
  // 换红蓝，一半强度：红通道 = 0.5*0 + 0.5*200 = 100
  mixChannels(data, 1, 1, { matrix: matrixOf("swapRB"), amount: 0.5 });
  assert.deepEqual([...data.slice(0, 3)], [100, 0, 100]);
});

test("amount=0 一个字节都不动", () => {
  const data = new Uint8ClampedArray([5, 6, 7, 200]);
  assert.equal(mixChannels(data, 1, 1, { matrix: matrixOf("swapRB"), amount: 0 }), false);
  assert.deepEqual([...data], [5, 6, 7, 200]);
});

test("不动 alpha，也跳过全透明像素", () => {
  const data = new Uint8ClampedArray([10, 20, 30, 0, 40, 50, 60, 88]);
  mixChannels(data, 2, 1, { matrix: matrixOf("swapRB"), amount: 1 });
  assert.deepEqual([...data.slice(0, 4)], [10, 20, 30, 0]);
  assert.deepEqual([...data.slice(4, 7)], [60, 50, 40]);
  assert.equal(data[7], 88);
});

test("假红外让绿色区域的红通道抬起来", () => {
  const green = make(1, 1, () => [30, 180, 40]);
  mixChannels(green, 1, 1, { matrix: matrixOf("infrared"), amount: 1 });
  // 绿 180 走红通道 130% + 蓝 -30%：亮
  assert.ok(green[0] > 120, String(green[0]));
});

test("每个预设都能跑，不改的那个返回 null", () => {
  assert.equal(matrixOf("none"), null);
  assert.equal(matrixOf("没有这个"), null);
  for (const p of PRESETS) {
    if (!p.matrix) continue;
    const data = make(1, 1, () => [120, 130, 140]);
    assert.equal(mixChannels(data, 1, 1, { matrix: p.matrix, amount: 1 }), true, p.key);
  }
});

test("矩阵深拷贝：改返回值不会污染预设", () => {
  const a = matrixOf("swapRB");
  a[0][0] = 999;
  assert.equal(matrixOf("swapRB")[0][0], 0);
});

test("isIdentity 认单位矩阵与强度", () => {
  assert.equal(isIdentity({ matrix: IDENTITY, amount: 1 }), true);
  assert.equal(isIdentity({ matrix: IDENTITY, amount: 0.5 }), false);
  assert.equal(isIdentity({ matrix: matrixOf("swapRB"), amount: 1 }), false);
  assert.equal(isIdentity({ matrix: null, amount: 1 }), true);
  assert.equal(isIdentity(null), true);
});
