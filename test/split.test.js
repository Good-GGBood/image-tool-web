import { test } from "node:test";
import assert from "node:assert/strict";
import { computeSlices, splitLines, sliceName, clampCount, PRESETS, DEFAULT } from "../src/core/split.js";

const area = (s) => s.w * s.h;

test("九宫格切 9 块，覆盖整图不重不漏", () => {
  const s = computeSlices(900, 600, { cols: 3, rows: 3 });
  assert.equal(s.length, 9);
  assert.equal(s.reduce((a, x) => a + area(x), 0), 900 * 600);
  // 每块 300×200
  assert.deepEqual(s.map((x) => [x.w, x.h]), Array(9).fill([300, 200]));
  assert.deepEqual(s[0], { x: 0, y: 0, w: 300, h: 200, col: 0, row: 0 });
  assert.deepEqual(s[8], { x: 600, y: 400, w: 300, h: 200, col: 2, row: 2 });
});

test("除不尽时余数摊开，块与块之间不重叠也不留缝", () => {
  const s = computeSlices(1000, 700, { cols: 3, rows: 3 });
  assert.equal(s.length, 9);
  assert.equal(s.reduce((a, x) => a + area(x), 0), 1000 * 700);
  // 宽度只可能是 333 或 334
  const widths = new Set(s.map((x) => x.w));
  assert.deepEqual([...widths].sort(), [333, 334]);
  // 相邻块首尾相接
  for (let i = 0; i < 3; i++) {
    const row = s.filter((x) => x.row === i);
    assert.equal(row[0].x, 0);
    for (let c = 1; c < 3; c++) assert.equal(row[c].x, row[c - 1].x + row[c - 1].w);
    assert.equal(row[2].x + row[2].w, 1000);
  }
});

test("行优先编号：从左到右、从上到下", () => {
  const s = computeSlices(300, 300, { cols: 3, rows: 3 });
  assert.deepEqual(
    s.map((x) => `${x.col},${x.row}`),
    ["0,0", "1,0", "2,0", "0,1", "1,1", "2,1", "0,2", "1,2", "2,2"],
  );
});

test("长图竖切：1 列 N 行", () => {
  const s = computeSlices(800, 3000, { cols: 1, rows: 4 });
  assert.equal(s.length, 4);
  assert.ok(s.every((x) => x.x === 0 && x.w === 800));
  assert.equal(s.reduce((a, x) => a + x.h, 0), 3000);
});

test("份数被夹在 1..12", () => {
  assert.equal(clampCount(0), 1);
  assert.equal(clampCount(-5), 1);
  assert.equal(clampCount(99), 12);
  assert.equal(clampCount("4"), 4);
  assert.equal(clampCount(NaN, 3), 3);
  assert.equal(computeSlices(100, 100, { cols: 99, rows: 1 }).length, 12);
});

test("非法尺寸返回空数组", () => {
  assert.deepEqual(computeSlices(0, 100), []);
  assert.deepEqual(computeSlices(100, -1), []);
});

test("极小图片按可用像素限制网格，切分线和整数边界相符", () => {
  for (const w of [1, 2, 3, 5, 12]) for (const h of [1, 2, 4, 7, 13]) {
    const parts = computeSlices(w, h, { cols: 3, rows: 5 });
    const lines = splitLines(3, 5, w, h);
    assert.equal(parts.length, Math.min(w, 3) * Math.min(h, 5));
    assert.ok(parts.every(p => p.w >= 1 && p.h >= 1));
    assert.equal(parts.reduce((a, s) => a + area(s), 0), w * h);
    assert.deepEqual(lines.vertical, parts.filter(p => !p.row && p.col).map(p => p.x / w));
    assert.deepEqual(lines.horizontal, parts.filter(p => p.row && !p.col).map(p => p.y / h));
  }
});

test("超过 99 块时使用三位数编号，文件名字典序等于切图顺序", () => {
  const parts = computeSlices(25, 35, { cols: 12, rows: 12 });
  const names = parts.map(p => sliceName("p", p, 12, 12));
  assert.equal(names[0], "p-001");
  assert.equal(names.at(-1), "p-144");
  assert.deepEqual(names, names.slice().sort());
});

test("切分线是归一化位置，供预览画线用", () => {
  const { vertical, horizontal } = splitLines(3, 2);
  assert.deepEqual(vertical, [1 / 3, 2 / 3]);
  assert.deepEqual(horizontal, [0.5]);
  assert.deepEqual(splitLines(1, 1), { vertical: [], horizontal: [] });
});

test("导出序号两位数补零，按行优先", () => {
  const s = computeSlices(300, 300, { cols: 3, rows: 3 });
  assert.equal(sliceName("long", s[0], 3), "long-01");
  assert.equal(sliceName("long", s[8], 3), "long-09");
  const big = computeSlices(1200, 1200, { cols: 4, rows: 3 });
  assert.equal(sliceName("p", big[11], 4), "p-12");
});

test("预设覆盖常见切法且字段完整", () => {
  assert.ok(PRESETS.length >= 4);
  for (const p of PRESETS) {
    assert.ok(p.key && p.label);
    assert.equal(clampCount(p.cols), p.cols);
    assert.equal(clampCount(p.rows), p.rows);
  }
  assert.equal(DEFAULT.cols, 3);
  assert.equal(DEFAULT.rows, 3);
});
