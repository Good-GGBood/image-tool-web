import test from "node:test";
import assert from "node:assert/strict";

import { computeLayout, drawStitch, fitBox, DEFAULT, stitchSize } from "../src/core/stitch.js";

test("只按成品尺寸判断内存预算，保留手填的边长", () => {
  const layout = computeLayout([{ width: 1, height: 2400 }], { cellW: 1920 });
  assert.equal(layout.height, 4608000);
  assert.equal(stitchSize(layout).blocked, true);
  const size = stitchSize(layout, 800);
  assert.deepEqual([size.width, size.height, size.blocked, size.suggested], [1, 800, false, null]);
  assert.equal(stitchSize({ width: 12000, height: 10000 }).blocked, false);
  assert.equal(stitchSize({ width: 12001, height: 10000 }).blocked, true);
});

test("建议边长兼顾长条图和大面积方图，应用建议后不会重复提示", () => {
  for (const [width, height] of [[1, 20000], [50000, 1], [19999, 7500], [9000, 9000]]) {
    const layout = { width, height };
    const s = stitchSize(layout).suggested;
    const edge = Math.max(s.width, s.height);
    assert.ok(edge <= 16383 && s.width * s.height <= 40e6);
    assert.equal(stitchSize(layout, edge).suggested, null);
    assert.ok(stitchSize(layout, edge + 1).suggested);
  }
  assert.equal(stitchSize({ width: 8000, height: 5000 }).suggested, null);
});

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

test("逐张准备和释放编辑画布，取样使用宽、高各自的实际比例", () => {
  const events = [];
  const ctx = {
    save() {}, restore() {}, fillRect() {},
    drawImage(_img, x, y, w, h) { events.push([x, y, w, h]); },
  };
  const layout = computeLayout([{ width: 1, height: 2400 }, { width: 150, height: 101 }]);
  drawStitch(ctx, i => {
    events.push("prepare " + i);
    return { image: {}, ratioX: i ? 0.5 : 1, ratioY: i ? 51 / 101 : 1 / 3, release: () => events.push("release " + i) };
  }, layout);
  assert.deepEqual(events, ["prepare 0", [0, 0, 1, 800], "release 0", "prepare 1", [0, 0, 75, 51], "release 1"]);
});

test("绘制失败也要释放临时图层、恢复绘制状态", () => {
  const events = [];
  const ctx = {
    save() {}, restore() { events.push("restore"); }, fillRect() {},
    drawImage() { throw new Error("draw failed"); },
  };
  const item = { image: {}, release: () => events.push("release") };
  assert.throws(() => drawStitch(ctx, [item], computeLayout([{ width: 10, height: 20 }])), /draw failed/);
  assert.deepEqual(events, ["release", "restore"]);
});
