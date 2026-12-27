import test from "node:test";
import assert from "node:assert/strict";
import {
  BEADS,
  CELL,
  DEFAULT,
  MAX_COLS,
  MIN_COLS,
  PAD,
  boardSize,
  buildPlan,
  cellsOf,
  drawPattern,
  nearestOf,
  normalize,
  patternSize,
} from "../src/core/beadpattern.js";

/** 记账用的假画布上下文：只记下画了什么，不真画。 */
function fakeCtx() {
  const rec = { rects: [], arcs: [], texts: [], paths: 0, strokes: 0, fills: 0 };
  const ctx = {
    fillStyle: "",
    strokeStyle: "",
    lineWidth: 1,
    font: "",
    textAlign: "",
    textBaseline: "",
    fillRect(x, y, w, h) { rec.rects.push({ x, y, w, h, fill: ctx.fillStyle }); },
    strokeRect() {},
    beginPath() { rec.paths += 1; },
    moveTo() {},
    lineTo() {},
    arc(x, y, r) { rec.arcs.push({ x, y, r }); },
    fill() { rec.fills += 1; },
    stroke() { rec.strokes += 1; },
    fillText(t, x, y) { rec.texts.push({ t: String(t), x, y, fill: ctx.fillStyle }); },
  };
  return { ctx, rec };
}

/** 造图：fn(x, y) 返回 [r,g,b,a]。 */
function makeImage(w, h, fn) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const [r, g, b, a = 255] = fn(x, y);
      const i = (y * w + x) * 4;
      data[i] = r;
      data[i + 1] = g;
      data[i + 2] = b;
      data[i + 3] = a;
    }
  }
  return data;
}

/** 左红右蓝的 40×20 图。 */
const halfRed = () => makeImage(40, 20, (x) => (x < 20 ? [220, 30, 30] : [30, 40, 220]));

test("normalize 夹住列数与颜色数，坏豆形回落默认", () => {
  assert.equal(normalize({ cols: 1 }).cols, MIN_COLS);
  assert.equal(normalize({ cols: 9999 }).cols, MAX_COLS);
  assert.equal(normalize({ colors: 1 }).colors, 2);
  assert.equal(normalize({ colors: 99 }).colors, 32);
  assert.equal(normalize({ bead: "nope" }).bead, DEFAULT.bead);
  assert.equal(normalize(null).cols, DEFAULT.cols);
  assert.equal(normalize({ grid: 0 }).grid, false);
  assert.equal(normalize({ codes: "x" }).codes, DEFAULT.codes);
  assert.deepEqual(BEADS.map(([k]) => k), ["round", "square", "flat"]);
});

test("底板行数按原图比例算", () => {
  assert.deepEqual(boardSize(200, 100, 40), { cols: 40, rows: 20 });
  assert.deepEqual(boardSize(100, 200, 40), { cols: 40, rows: 80 });
  assert.deepEqual(boardSize(10, 0, 40), { cols: 40, rows: 1 });
  assert.equal(boardSize(400, 400, 1).cols, MIN_COLS);
  assert.equal(boardSize(400, 400, 9999).cols, MAX_COLS);
});

test("格子取格内平均色，不是取中心点", () => {
  // 4×4、2×2 格：左半格一半黑一半白，平均应是 127 左右
  const data = makeImage(4, 4, (x) => (x % 2 === 0 ? [0, 0, 0] : [255, 255, 255]));
  const cells = cellsOf(data, 4, 4, 2, 2);
  assert.equal(cells.solid[0], 1);
  assert.ok(Math.abs(cells.rgb[0] - 127.5) < 2, `实际 ${cells.rgb[0]}`);
});

test("透明格子不算实心", () => {
  const data = makeImage(4, 4, () => [0, 0, 0, 0]);
  const cells = cellsOf(data, 4, 4, 2, 2);
  assert.equal(cells.solid.reduce((s, v) => s + v, 0), 0);
});

test("最近色：完全一样的一色必然选中", () => {
  const list = [{ rgb: [10, 20, 30] }, { rgb: [200, 100, 50] }, { rgb: [0, 0, 0] }];
  assert.equal(nearestOf(10, 20, 30, list), 0);
  assert.equal(nearestOf(198, 104, 52, list), 1);
  assert.equal(nearestOf(4, 3, 2, list), 2);
});

test("最近色按人眼加权：同样的偏移量，偏在绿通道代价更高", () => {
  // 两个候选与目标的欧氏距离完全相同，只差在偏移落在哪个通道
  const gOff = { rgb: [100, 120, 100] };
  const bOff = { rgb: [100, 100, 120] };
  assert.equal(nearestOf(100, 100, 100, [gOff, bOff]), 1, "偏蓝的那款更该被选中");
});

test("两色图分出一套两色配色，格子数对得上", () => {
  const data = halfRed();
  const plan = buildPlan(data, 40, 20, { cols: 20, colors: 16 });
  assert.equal(plan.cols, 20);
  assert.equal(plan.rows, 10);
  assert.equal(plan.palette.length, 2);
  assert.equal(plan.beads, 200);
  assert.equal(plan.counts.reduce((s, v) => s + v, 0), 200);
  assert.ok(plan.palette.every((c) => /^#[0-9a-f]{6}$/.test(c.hex)));
});

test("编号按用量排：1 号是用得最多的颜色", () => {
  // 大面积白 + 一小块红
  const data = makeImage(40, 40, (x, y) => (x < 6 && y < 6 ? [220, 20, 20] : [250, 250, 250]));
  const plan = buildPlan(data, 40, 40, { cols: 20, colors: 8 });
  assert.equal(plan.palette.length, 2);
  assert.equal(plan.counts[0], Math.max(...plan.counts));
  // 落在白区的那一格必须是 1 号
  assert.equal(plan.index[plan.cols * 15 + 15], 0);
});

test("左红右蓝的图：左右两半各归一色", () => {
  const data = halfRed();
  const plan = buildPlan(data, 40, 20, { cols: 20, colors: 16 });
  const left = plan.index[0];
  const right = plan.index[plan.cols - 1];
  assert.notEqual(left, right);
  assert.equal(plan.index[plan.cols * 5 + 2], left);
  assert.equal(plan.index[plan.cols * 5 + 17], right);
});

test("全透明的图给出空配色，一颗珠子都不用", () => {
  const plan = buildPlan(makeImage(20, 20, () => [0, 0, 0, 0]), 20, 20, { cols: 10 });
  assert.deepEqual(plan.palette, []);
  assert.equal(plan.beads, 0);
  assert.equal(plan.solidCells, 0);
  assert.ok([...plan.index].every((v) => v === -1));
});

test("颜色数受图片实际用色限制，凑不出更多", () => {
  const plan = buildPlan(halfRed(), 40, 20, { cols: 20, colors: 32 });
  assert.equal(plan.palette.length, 2);
});

test("1×1 的图也能出图纸", () => {
  const plan = buildPlan(makeImage(1, 1, () => [12, 200, 90]), 1, 1, { cols: MIN_COLS });
  assert.equal(plan.palette.length, 1);
  assert.ok(plan.beads > 0);
});

test("图纸尺寸：留边 + 格子 + 配色清单", () => {
  const plan = buildPlan(halfRed(), 40, 20, { cols: 20 });
  const withLegend = patternSize(plan, { legend: true });
  const without = patternSize(plan, { legend: false });
  assert.equal(withLegend.width, PAD * 2 + 20 * CELL);
  assert.equal(without.width, withLegend.width);
  assert.equal(without.height, PAD * 2 + 10 * CELL);
  assert.ok(withLegend.height > without.height);
});

test("画图纸：先铺白底，圆珠每颗画一个圆", () => {
  const plan = buildPlan(halfRed(), 40, 20, { cols: 20, bead: "round" });
  const { ctx, rec } = fakeCtx();
  const size = drawPattern(ctx, plan, { bead: "round" });
  assert.equal(rec.rects[0].fill, "#ffffff");
  assert.equal(rec.rects[0].w, size.width);
  assert.equal(rec.rects[0].h, size.height);
  assert.equal(rec.arcs.length, plan.beads * 2, "每颗珠子一个外圆 + 一个珠孔");
});

test("方珠与平铺不画圆", () => {
  const plan = buildPlan(halfRed(), 40, 20, { cols: 20 });
  for (const bead of ["square", "flat"]) {
    const { ctx, rec } = fakeCtx();
    drawPattern(ctx, plan, { bead });
    assert.equal(rec.arcs.length, 0, bead);
  }
});

test("编号开关：关掉后少画 beads 个数字", () => {
  const plan = buildPlan(halfRed(), 40, 20, { cols: 20 });
  const on = fakeCtx();
  drawPattern(on.ctx, plan, { codes: true });
  const off = fakeCtx();
  drawPattern(off.ctx, plan, { codes: false });
  assert.equal(on.rec.texts.length - off.rec.texts.length, plan.beads);
});

test("配色清单写出编号、色值与用量", () => {
  const plan = buildPlan(halfRed(), 40, 20, { cols: 20 });
  const { ctx, rec } = fakeCtx();
  drawPattern(ctx, plan, { codes: false });
  const legend = rec.texts.filter((t) => t.t.includes("×"));
  assert.equal(legend.length, plan.palette.length);
  assert.ok(legend[0].t.startsWith("1 #"));
  assert.ok(legend.every((t) => /×\d+$/.test(t.t)));
});

test("空格子画叉、不填色", () => {
  const data = makeImage(20, 20, (x) => (x < 10 ? [200, 0, 0] : [0, 0, 0, 0]));
  const plan = buildPlan(data, 20, 20, { cols: 10, colors: 4 });
  const { ctx, rec } = fakeCtx();
  drawPattern(ctx, plan, { bead: "flat" });
  assert.ok(plan.beads < plan.cols * plan.rows);
  const filled = rec.rects.filter((r) => r.w === CELL && r.h === CELL).length;
  assert.ok(filled < plan.cols * plan.rows, `满格 ${filled} 不该等于总格 ${plan.cols * plan.rows}`);
});

test("关掉格线只画珠子，不再画线", () => {
  const plan = buildPlan(halfRed(), 40, 20, { cols: 20 });
  const on = fakeCtx();
  drawPattern(on.ctx, plan, { grid: true });
  const off = fakeCtx();
  drawPattern(off.ctx, plan, { grid: false });
  assert.ok(on.rec.strokes > off.rec.strokes);
});

test("drawPattern 返回的尺寸与 patternSize 一致", () => {
  const plan = buildPlan(halfRed(), 40, 20, { cols: 20 });
  const { ctx } = fakeCtx();
  const size = drawPattern(ctx, plan, {});
  assert.deepEqual(size, patternSize(plan, {}));
});
