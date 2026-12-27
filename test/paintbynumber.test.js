import test from "node:test";
import assert from "node:assert/strict";

import {
  DEFAULT,
  MODES,
  MIN_COLS,
  MAX_COLS,
  MIN_COLORS,
  MAX_COLORS,
  MIN_REGION,
  CELL,
  PAD,
  LINE,
  PAPER,
  normalize,
  rowsOf,
  cellPxOf,
  nearestOf,
  labelCells,
  mergeSmall,
  buildPlan,
  sheetSize,
  canLabel,
  drawSheet,
} from "../src/core/paintbynumber.js";

/** 记账用的假 2D 上下文：只记调用，不做绘制。 */
function stubCtx() {
  const ops = [];
  const state = { fillStyle: "", strokeStyle: "", lineWidth: 1, globalAlpha: 1, font: "", textAlign: "", textBaseline: "" };
  const ctx = {
    ops,
    state,
    fillRect(...a) {
      ops.push(["fillRect", ...a, state.fillStyle, state.globalAlpha]);
    },
    strokeRect(...a) {
      ops.push(["strokeRect", ...a]);
    },
    beginPath() {
      ops.push(["beginPath"]);
    },
    moveTo(...a) {
      ops.push(["moveTo", ...a]);
    },
    lineTo(...a) {
      ops.push(["lineTo", ...a]);
    },
    stroke() {
      ops.push(["stroke"]);
    },
    fillText(...a) {
      ops.push(["fillText", ...a, state.font, state.fillStyle]);
    },
  };
  for (const key of Object.keys(state)) {
    Object.defineProperty(ctx, key, {
      get: () => state[key],
      set: (v) => {
        state[key] = v;
        ops.push(["set", key, v]);
      },
    });
  }
  return ctx;
}

function makeImage(w, h, fn) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const i = (y * w + x) * 4;
      const c = fn(x, y);
      data[i] = c[0];
      data[i + 1] = c[1];
      data[i + 2] = c[2];
      data[i + 3] = c[3] === undefined ? 255 : c[3];
    }
  }
  return { data, width: w, height: h };
}

/** 三块大色，中间一道竖直分隔。 */
function threePanels() {
  return makeImage(240, 180, (x) => {
    if (x < 80) return [40, 70, 160];
    if (x < 160) return [220, 180, 60];
    return [225, 225, 220];
  });
}

const textOps = (ctx) => ctx.ops.filter((o) => o[0] === "fillText");
const lineCount = (info) => info.lines;

test("三种模式：只留线 / 淡底 / 填满", () => {
  assert.equal(MODES.length, 3);
  assert.deepEqual(MODES.map(([k]) => k), ["blank", "tint", "fill"]);
  for (const [key, label] of MODES) {
    assert.equal(typeof label, "string");
    assert.ok(label.length > 1);
    assert.equal(normalize({ mode: key }).mode, key);
  }
});

test("默认档位就是最常用的一组，且都在合法范围内", () => {
  assert.ok(DEFAULT.cols >= MIN_COLS && DEFAULT.cols <= MAX_COLS);
  assert.ok(DEFAULT.colors >= MIN_COLORS && DEFAULT.colors <= MAX_COLORS);
  assert.equal(MODES.some(([k]) => k === DEFAULT.mode), true);
  assert.deepEqual(normalize({}), DEFAULT);
  assert.deepEqual(normalize(), DEFAULT);
});

test("参数收敛：列数与色数夹进范围，未知档位回落到默认", () => {
  assert.equal(normalize({ cols: 3 }).cols, MIN_COLS);
  assert.equal(normalize({ cols: 9999 }).cols, MAX_COLS);
  assert.equal(normalize({ colors: 0 }).colors, MIN_COLORS);
  assert.equal(normalize({ colors: 99 }).colors, MAX_COLORS);
  assert.equal(normalize({ mode: "nope" }).mode, DEFAULT.mode);
  assert.equal(normalize({ cols: "48" }).cols, 48);
});

test("空值与坏值回落，不抛", () => {
  assert.equal(normalize({ cols: null }).cols, DEFAULT.cols);
  assert.equal(normalize({ cols: undefined }).cols, DEFAULT.cols);
  assert.equal(normalize({ cols: "" }).cols, DEFAULT.cols);
  assert.equal(normalize({ cols: "abc" }).cols, DEFAULT.cols);
  assert.equal(normalize(null).cols, DEFAULT.cols);
  assert.equal(normalize({ numbers: undefined }).numbers, DEFAULT.numbers);
  assert.equal(normalize({ numbers: 0 }).numbers, false);
  assert.equal(normalize({ legend: false }).legend, false);
});

test("行数按长宽比算，至少一行", () => {
  assert.equal(rowsOf(240, 180, 24), 18);
  assert.equal(rowsOf(100, 400, 20), 80);
  assert.equal(rowsOf(1000, 1, 20), 1);
  assert.equal(rowsOf(1, 1, 20), 20);
  assert.ok(rowsOf(10, 10, 24) >= 1);
});

test("每格在源图上占多少像素", () => {
  assert.deepEqual(cellPxOf(240, 180, 24, 18), { x: 10, y: 10 });
  const half = cellPxOf(120, 90, 24, 18);
  assert.equal(half.x, 5);
  assert.equal(half.y, 5);
});

test("最近色按加权欧氏距离挑，绿通道权重不比红蓝大", () => {
  const list = [{ rgb: [0, 0, 0] }, { rgb: [255, 255, 255] }, { rgb: [0, 255, 0] }];
  assert.equal(nearestOf(10, 10, 10, list), 0);
  assert.equal(nearestOf(250, 250, 250, list), 1);
  assert.equal(nearestOf(20, 240, 20, list), 2);
});

test("连通块用四邻 BFS，L 形算两块而不是一块", () => {
  const index = new Int16Array([0, 0, 1, 0, 1, 1, 0, 1, 1]);
  const { labels, regions } = labelCells(index, 3, 3);
  assert.equal(regions.length, 2);
  assert.deepEqual(regions.map((r) => r.size).sort((a, b) => a - b), [4, 5]);
  assert.equal(new Set(Array.from(labels)).size, 2);
});

test("对角相邻不算连通：两粒孤立的同色格是两块", () => {
  const index = new Int16Array(4).fill(1);
  index[0] = 0;
  index[3] = 0;
  const { regions } = labelCells(index, 2, 2);
  assert.equal(regions.length, 4);
});

test("每块记下包围盒与重心", () => {
  // 1×4 的一横条，重心在 x=1.5
  const index = new Int16Array([5, 5, 5, 5]);
  const { regions } = labelCells(index, 4, 1);
  assert.equal(regions.length, 1);
  const r = regions[0];
  assert.deepEqual([r.minX, r.maxX, r.minY, r.maxY], [0, 3, 0, 0]);
  assert.equal(r.size, 4);
  assert.equal(r.cx, 1.5);
  assert.equal(r.cy, 0);
});

test("碎块并进四周主色，并完只剩下一种颜色", () => {
  const index = new Int16Array([0, 0, 0, 0, 1, 0, 0, 0, 0]);
  const first = labelCells(index, 9, 1);
  assert.equal(first.regions.length, 3);
  const merged = mergeSmall(index, 9, 1, first.labels, first.regions);
  assert.equal(merged, 1);
  assert.deepEqual(Array.from(index), [0, 0, 0, 0, 0, 0, 0, 0, 0]);
});

test("没有碎块时一块都不动", () => {
  // 两块各 4 格，都写得下号
  const index = new Int16Array([0, 0, 0, 0, 1, 1, 1, 1]);
  const first = labelCells(index, 8, 1);
  assert.equal(first.regions.length, 2);
  assert.equal(first.regions.every(canLabel), true);
  const merged = mergeSmall(index, 8, 1, first.labels, first.regions);
  assert.equal(merged, 0);
  assert.deepEqual(Array.from(index), [0, 0, 0, 0, 1, 1, 1, 1]);
});

test("写不写号只看格数：一格宽的色带够长也写得下", () => {
  assert.equal(canLabel({ size: MIN_REGION, minX: 0, maxX: 0, minY: 0, maxY: 12 }), true);
  assert.equal(canLabel({ size: MIN_REGION - 1, minX: 0, maxX: 3, minY: 0, maxY: 3 }), false);
});

test("没有像素就排不出图", () => {
  assert.equal(buildPlan(null, 10, 10, {}), null);
  assert.equal(buildPlan(new Uint8ClampedArray(0), 0, 0, {}), null);
  assert.equal(buildPlan(new Uint8ClampedArray(4), 0, 0, {}), null);
});

test("号按用量降序，格数加起来等于总格数", () => {
  const img = threePanels();
  const plan = buildPlan(img.data, img.width, img.height, { cols: 24, colors: 4 });
  const total = plan.cols * plan.rows;
  assert.equal(plan.palette.reduce((s, p) => s + p.cells, 0), total);
  for (let i = 1; i < plan.palette.length; i += 1) {
    assert.ok(plan.palette[i - 1].cells >= plan.palette[i].cells);
  }
  assert.equal(plan.numbers, plan.palette.length);
  assert.equal(plan.palette.length, 3);
  assert.equal(new Set(plan.palette.map((p) => p.hex)).size, plan.palette.length);
});

test("每格取值落在色号范围内，没有越界也没有 -1", () => {
  const img = threePanels();
  const plan = buildPlan(img.data, img.width, img.height, { cols: 20, colors: 6 });
  for (const v of plan.index) {
    assert.ok(Number.isInteger(v));
    assert.ok(v >= 0 && v < plan.palette.length);
  }
});

test("纯色图排出一块一色，占比是 1", () => {
  const img = makeImage(80, 60, () => [90, 130, 170]);
  const plan = buildPlan(img.data, img.width, img.height, { cols: 16, colors: 6 });
  assert.equal(plan.palette.length, 1);
  assert.equal(plan.regions.length, 1);
  assert.equal(plan.palette[0].share, 1);
  assert.equal(plan.merged, 0);
});

test("颜色数越多，排出的色块越多", () => {
  const img = makeImage(120, 90, (x, y) => [x * 2, y * 2, 128]);
  const few = buildPlan(img.data, img.width, img.height, { cols: 16, colors: 3 });
  const many = buildPlan(img.data, img.width, img.height, { cols: 16, colors: 10 });
  assert.ok(many.palette.length >= few.palette.length);
  assert.ok(many.palette.length <= 10);
});

test("碎块会被并掉：一格一色的碎图并完没有写不下号的块", () => {
  // 每格一个伪随机色：四邻几乎都不一样，切出来全是孤立的单格
  const img = makeImage(120, 90, (x, y) => {
    const gx = Math.floor(x / 5);
    const gy = Math.floor(y / 5);
    const h = (gx * 73 + gy * 149 + ((gx * gy) % 31) * 17) % 6;
    return [[20, 30, 40], [200, 60, 40], [40, 180, 90], [210, 200, 60], [60, 70, 200], [190, 60, 170]][h];
  });
  const plan = buildPlan(img.data, img.width, img.height, { cols: 24, colors: 8 });
  assert.ok(plan.merged > 0, "一格一色的碎图应该并掉一堆碎块");
  const tiny = plan.regions.filter((r) => r.size < MIN_REGION);
  assert.equal(tiny.length, 0);
});

test("图纸尺寸随格数涨，图例另占一条带", () => {
  const img = threePanels();
  const plan = buildPlan(img.data, img.width, img.height, { cols: 24, colors: 4 });
  const withLegend = sheetSize(plan, { legend: true });
  const without = sheetSize(plan, { legend: false });
  assert.equal(withLegend.width, PAD * 2 + plan.cols * CELL);
  assert.equal(without.height, PAD * 2 + plan.rows * CELL);
  assert.ok(withLegend.height > without.height);
  assert.ok(withLegend.width >= 1 && withLegend.height >= 1);
});

test("图纸先铺纸色，图例的色块叠在纸色之上", () => {
  const img = threePanels();
  const plan = buildPlan(img.data, img.width, img.height, { cols: 20, colors: 4 });
  const ctx = stubCtx();
  drawSheet(ctx, plan, { mode: "blank", legend: true });
  const first = ctx.ops.find((o) => o[0] === "fillRect");
  assert.equal(first[1], 0);
  assert.equal(first[2], 0);
  assert.equal(first[5], PAPER);
});

test("只留线时一个色块都不铺", () => {
  const img = threePanels();
  const plan = buildPlan(img.data, img.width, img.height, { cols: 20, colors: 4 });
  const ctx = stubCtx();
  const info = drawSheet(ctx, plan, { mode: "blank", legend: false });
  const rects = ctx.ops.filter((o) => o[0] === "fillRect");
  assert.equal(rects.length, 1); // 只有底色
  assert.ok(lineCount(info) > 0);
});

test("淡底给半透明，填满给实色", () => {
  const img = threePanels();
  const plan = buildPlan(img.data, img.width, img.height, { cols: 20, colors: 4 });
  const tint = stubCtx();
  drawSheet(tint, plan, { mode: "tint", legend: false });
  const tintAlphas = tint.ops.filter((o) => o[0] === "set" && o[1] === "globalAlpha").map((o) => o[2]);
  assert.equal(tintAlphas[0], 0.22);

  const fill = stubCtx();
  drawSheet(fill, plan, { mode: "fill", legend: false });
  const fillAlphas = fill.ops.filter((o) => o[0] === "set" && o[1] === "globalAlpha").map((o) => o[2]);
  assert.equal(fillAlphas[0], 1);
});

test("线只画相邻两格颜色不一样的边：纯色图只有外框", () => {
  const flat = makeImage(80, 60, () => [90, 130, 170]);
  const plan = buildPlan(flat.data, flat.width, flat.height, { cols: 12, colors: 3 });
  const ctx = stubCtx();
  const info = drawSheet(ctx, plan, { mode: "blank", numbers: false, legend: false });
  // 纯色图内部每对相邻两格都一样，一条内线都不该画，只剩最外一圈
  assert.equal(lineCount(info), plan.cols * 2 + plan.rows * 2);
});

test("两种颜色的图，分界那条线只画一遍", () => {
  const img = makeImage(60, 60, (x) => (x < 30 ? [0, 0, 0] : [255, 255, 255]));
  const plan = buildPlan(img.data, img.width, img.height, { cols: 12, colors: 3 });
  // 独立数一遍「颜色不一样的对」：每对只算一条线，外框另算
  let expected = plan.cols * 2 + plan.rows * 2;
  for (let cy = 0; cy < plan.rows; cy += 1) {
    for (let cx = 0; cx + 1 < plan.cols; cx += 1) {
      if (plan.index[cy * plan.cols + cx] !== plan.index[cy * plan.cols + cx + 1]) expected += 1;
    }
  }
  for (let cy = 0; cy + 1 < plan.rows; cy += 1) {
    for (let cx = 0; cx < plan.cols; cx += 1) {
      if (plan.index[cy * plan.cols + cx] !== plan.index[(cy + 1) * plan.cols + cx]) expected += 1;
    }
  }
  const ctx = stubCtx();
  const info = drawSheet(ctx, plan, { mode: "blank", numbers: false, legend: false });
  assert.equal(lineCount(info), expected);
});

test("号写在块的重心上，跟着块数走", () => {
  const img = threePanels();
  const plan = buildPlan(img.data, img.width, img.height, { cols: 24, colors: 4 });
  const ctx = stubCtx();
  const info = drawSheet(ctx, plan, { mode: "blank", numbers: true, legend: false });
  const texts = textOps(ctx);
  assert.equal(texts.length, info.labels);
  assert.equal(texts.length, plan.regions.filter(canLabel).length);
  for (const [op, value, x, y] of texts) {
    assert.equal(op, "fillText");
    assert.ok(/^\d+$/.test(value));
    assert.ok(x >= PAD && x <= PAD + plan.cols * CELL);
    assert.ok(y >= PAD && y <= PAD + plan.rows * CELL);
  }
});

test("关掉号就一个字都不写", () => {
  const img = threePanels();
  const plan = buildPlan(img.data, img.width, img.height, { cols: 20, colors: 4 });
  const ctx = stubCtx();
  const info = drawSheet(ctx, plan, { numbers: false, legend: false });
  assert.equal(info.labels, 0);
  assert.equal(textOps(ctx).length, 0);
});

test("图例给每罐色写「号 + 格数」，色块用这一罐的颜色", () => {
  const img = threePanels();
  const plan = buildPlan(img.data, img.width, img.height, { cols: 20, colors: 4 });
  const ctx = stubCtx();
  drawSheet(ctx, plan, { mode: "blank", numbers: false, legend: true });
  const texts = textOps(ctx);
  assert.equal(texts.length, plan.palette.length);
  for (let i = 0; i < texts.length; i += 1) {
    const [, value] = texts[i];
    assert.ok(value.startsWith(`${i + 1} · `));
    assert.ok(value.includes(String(plan.palette[i].cells)));
  }
  const swatches = ctx.ops.filter((o) => o[0] === "fillRect" && o[5] !== PAPER);
  assert.ok(swatches.length >= plan.palette.length);
});

test("同一张图跑两遍结果一样", () => {
  const img = threePanels();
  const a = buildPlan(img.data, img.width, img.height, { cols: 20, colors: 5 });
  const b = buildPlan(img.data, img.width, img.height, { cols: 20, colors: 5 });
  assert.deepEqual(Array.from(a.index), Array.from(b.index));
  assert.deepEqual(a.palette.map((p) => p.hex), b.palette.map((p) => p.hex));
});

test("极端尺寸与坏参数都不炸", () => {
  const one = makeImage(1, 1, () => [120, 90, 60]);
  const plan = buildPlan(one.data, 1, 1, { cols: 12, colors: 3 });
  assert.ok(plan.cols >= MIN_COLS);
  const ctx = stubCtx();
  const info = drawSheet(ctx, plan, {});
  assert.ok(info.width >= 1 && info.height >= 1);

  const wide = makeImage(400, 2, (x) => [x % 255, 40, 200]);
  assert.ok(buildPlan(wide.data, wide.width, wide.height, { cols: 96, colors: 18 }));
  const tall = makeImage(2, 400, (_, y) => [40, y % 255, 200]);
  assert.ok(buildPlan(tall.data, tall.width, tall.height, { cols: 12, colors: 3 }));
});

test("透明像素也参与排版，不会把图排空", () => {
  const img = makeImage(60, 40, (x) => (x < 30 ? [90, 40, 200, 255] : [90, 40, 200, 0]));
  const plan = buildPlan(img.data, img.width, img.height, { cols: 12, colors: 3 });
  assert.ok(plan);
  assert.ok(plan.palette.length >= 1);
  assert.equal(plan.palette.reduce((s, p) => s + p.cells, 0), plan.cols * plan.rows);
});

test("1600×1200 排一张 64 列的图纸在两秒内", () => {
  const big = makeImage(1600, 1200, (x, y) => [(x * 255) / 1600, (y * 255) / 1200, ((x + y) * 255) / 2800]);
  const t0 = Date.now();
  const plan = buildPlan(big.data, big.width, big.height, { cols: 64, colors: 10 });
  const ms = Date.now() - t0;
  assert.ok(plan.palette.length > 1);
  assert.ok(ms < 2000, `排一张图纸花了 ${ms}ms`);
  // 画一遍也不能慢
  const ctx = stubCtx();
  const t1 = Date.now();
  drawSheet(ctx, plan, {});
  const drawMs = Date.now() - t1;
  assert.ok(drawMs < 1500, `画一张图纸花了 ${drawMs}ms`);
});
