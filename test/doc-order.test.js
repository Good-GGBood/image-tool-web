import test from "node:test";
import assert from "node:assert/strict";
import { moveIndex, sortIndices } from "../src/core/doc-order.js";

const docs = [
  { file: { name: "图10.png", size: 40 }, width: 12, height: 12, importIndex: 4 },
  { file: { name: "图2.png", size: 40 }, width: 15, height: 10, importIndex: 1 },
  { file: { name: "图1.png", size: 25 }, width: 12, height: 4, importIndex: 5 },
];

test("文件名自然排序、倒序和恢复导入顺序不修改输入", () => {
  const order = [0, 2, 1];
  assert.deepEqual(sortIndices(docs, order, "name"), [2, 1, 0]);
  assert.deepEqual(sortIndices(docs, order, "name-desc"), [0, 1, 2]);
  assert.deepEqual(sortIndices(docs, order, "original"), [1, 0, 2]);
  assert.deepEqual(sortIndices(docs, order, "reverse"), [1, 2, 0]);
  assert.deepEqual(sortIndices(docs, order, ""), order);
  assert.deepEqual(order, [0, 2, 1]);
});

test("文件体积与像素数分开比较，相同体积的文件保持相对顺序", () => {
  const order = [1, 2, 0];
  assert.deepEqual(sortIndices(docs, order, "bytes"), [2, 1, 0]);
  assert.deepEqual(sortIndices(docs, order, "bytes-desc"), [1, 0, 2]);
  assert.deepEqual(sortIndices(docs, order, "pixels"), [2, 0, 1]);
  assert.deepEqual(sortIndices(docs, order, "pixels-desc"), [1, 0, 2]);
});

test("图片移动支持首尾和跨多格移动，越界保持原位", () => {
  const order = [1, 2, 0];
  assert.deepEqual(moveIndex(order, 0, 2), [2, 0, 1]);
  assert.deepEqual(moveIndex(order, 2, 0), [0, 1, 2]);
  assert.deepEqual(moveIndex(order, 1, 1), order);
  for (const index of [-1, 0.5, 3, NaN]) {
    assert.deepEqual(moveIndex(order, index, 1), order);
    assert.deepEqual(moveIndex(order, 0, index), order);
  }
  assert.deepEqual(order, [1, 2, 0]);
});
