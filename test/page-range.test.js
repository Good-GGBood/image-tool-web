import test from "node:test";
import assert from "node:assert/strict";
import { pageRange } from "../src/core/page-range.js";

test("页码留空导出全部，列表为空也能正常预览", () => {
  assert.deepEqual(pageRange(" ", 3), [0, 1, 2]);
  assert.deepEqual(pageRange("", 0), []);
  assert.deepEqual(pageRange("1", 1), [0]);
});

test("支持倒序、中文输入法、交叠范围及首次出现顺序", () => {
  assert.deepEqual(pageRange("５－３， 1、2-4, 6", 6), [4, 3, 2, 0, 1, 5]);
  assert.deepEqual(pageRange("4 — 2, 1~3", 5), [3, 2, 1, 0]);
  assert.deepEqual(pageRange("3,3-3,3", 4), [2]);
});

test("批量处理用图片序号提示无效范围，不混淆页码", () => {
  assert.throws(() => pageRange("0,3", 2, "图片序号"), /图片序号需在 1 到 2/);
  assert.throws(() => pageRange("1,", 2, "图片序号"), /填写图片序号/);
});

test("页码和范围任一项无效则整次导出无效，先校验边界再展开", () => {
  for (const text of ["0", "1,4", "-2", "1.5", "1,", "2--1", "2 3", "2-1,0", "1,2,3-9999999999999"]) {
    assert.throws(() => pageRange(text, 3), /页码/);
  }
  assert.throws(() => pageRange("1", 0), /导入/);
  assert.throws(() => pageRange("", -1), RangeError);
});

test("自动范围按当前列表重算，不需要向文本框写入超长的单页列表", () => {
  assert.deepEqual(pageRange("全部", 4), [0, 1, 2, 3]);
  assert.deepEqual(pageRange("倒序", 4), [3, 2, 1, 0]);
  assert.deepEqual(pageRange("奇数", 5), [0, 2, 4]);
  assert.deepEqual(pageRange("偶数", 5), [1, 3]);
  assert.deepEqual(pageRange("当前", 5, "图片序号", 3), [3]);
  assert.deepEqual(pageRange("当前", 5, "页码", 0), [0]);
  assert.equal(pageRange("偶数", 301).length, 150);
  assert.throws(() => pageRange("当前", 4), /当前/);
  assert.throws(() => pageRange("当前", 4, "页码", 4), /当前/);
  assert.throws(() => pageRange("偶数", 1), /偶数/);
  assert.throws(() => pageRange("倒序", 0), /导入/);
  assert.throws(() => pageRange("1-3,4", 3), /页码/);
});

test("长列表完整解析，过长时明确拒绝，不导出截断的前缀", () => {
  const order = Array.from({ length: 92 }, (_, i) => i);
  const input = order.map(i => i + 1).join(",");
  assert.equal(input.length, 266);
  assert.deepEqual(pageRange(input, 92), order);
  assert.throws(() => pageRange("1,".repeat(4096) + "2", 2), /超过/);
});
