import test from "node:test";
import assert from "node:assert/strict";

import { computeLayout, fitBox, DEFAULT } from "../src/core/stitch.js";

test("竖排：宽度取最宽那张，高度是各图高之和", () => {
  const { width, height, cells } = computeLayout(
    [
      { width: 800, height: 600 },
      { width: 400, height: 300 },
    ],
    { mode: "vertical", align: "start" },
  );
  assert.equal(width, 800);
  assert.equal(height, 900);
  assert.deepEqual(cells[0], { x: 0, y: 0, w: 800, h: 600, sx: 0, sy: 0, sw: 800, sh: 600 });
  assert.equal(cells[1].y, 600);
  assert.equal(cells[1].x, 0);
});

test("竖排 gave 定宽：按比例改高，不再出现原尺寸", () => {
  const { cells } = computeLayout(
    [
      { width: 800, height: 600 },
      { width: 400, height: 300 },
    ],
    { mode: "vertical", cellW: 200 },
  );
  assert.equal(cells[0].w, 200);
  assert.equal(cells[0].h, 150);
  assert.equal(cells[1].w, 200);
  assert.equal(cells[1].h, 150);
});

test("横排：高度取最高，宽度累加", () => {
  const { width, height, cells } = computeLayout(
    [
      { width: 300, height: 200 },
      { width: 100, height: 400 },
    ],
    { mode: "horizontal", align: "start" },
  );
  assert.equal(height, 400);
  assert.equal(width, 400);
  assert.equal(cells[0].y, 0);
  assert.equal(cells[1].x, 300);
});

test("横排居中：矮的那张上下各留一半空白", () => {
  const { cells } = computeLayout(
    [
      { width: 300, height: 200 },
      { width: 100, height: 400 },
    ],
    { mode: "horizontal", align: "center" },
  );
  assert.equal(cells[0].y, 100);
  assert.equal(cells[1].y, 0);
});

test("gap 与 padding 都算进去", () => {
  const { width, height } = computeLayout(
    [
      { width: 100, height: 100 },
      { width: 100, height: 100 },
      { width: 100, height: 100 },
    ],
    { mode: "vertical", gap: 10, padding: 20 },
  );
  assert.equal(width, 140);
  assert.equal(height, 3 * 100 + 2 * 10 + 40);
});

test("网格 cover：取源中心块正好填满格子", () => {
  const b = fitBox(400, 200, 100, 100, "cover");
  assert.equal(b.dw, 100);
  assert.equal(b.dh, 100);
  assert.equal(b.sw, 200);
  assert.equal(b.sh, 200);
  assert.equal(b.sx, 100);
  assert.equal(b.sy, 0);
});

test("网格 contain：完整放下，四周留白居中", () => {
  const b = fitBox(400, 200, 100, 100, "contain");
  assert.equal(b.dw, 100);
  assert.equal(b.dh, 50);
  assert.equal(b.dy, 25);
  assert.equal(b.dx, 0);
  assert.equal(b.sw, 400);
});

test("网格布局：两列三行的整体尺寸与格子起点", () => {
  const sizes = Array.from({ length: 5 }, () => ({ width: 200, height: 100 }));
  const { width, height, cells } = computeLayout(sizes, { mode: "grid", cols: 2, cellW: 200, cellH: 200, gap: 8, padding: 4 });
  assert.equal(width, 2 * 200 + 8 + 8);
  assert.equal(height, 3 * 200 + 2 * 8 + 8);
  assert.equal(cells.length, 5);
  assert.deepEqual([cells[0].x, cells[0].y], [4, 4]);
  assert.deepEqual([cells[1].x, cells[1].y], [212, 4]);
  assert.deepEqual([cells[4].x, cells[4].y], [4, 4 + 2 * 208]);
});

test("空列表与非法尺寸返回空布局", () => {
  assert.deepEqual(computeLayout([]), { width: 0, height: 0, cells: [] });
  assert.deepEqual(computeLayout([{ width: 0, height: 10 }]), { width: 0, height: 0, cells: [] });
  assert.deepEqual(computeLayout(null), { width: 0, height: 0, cells: [] });
});

test("DEFAULT 的字段都在，且 mode 合法", () => {
  assert.equal(DEFAULT.mode, "vertical");
  assert.equal(typeof DEFAULT.gap, "number");
  assert.ok(["vertical", "horizontal", "grid"].includes(DEFAULT.mode));
});
