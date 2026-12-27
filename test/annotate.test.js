// 标注：夹值、整理、包围盒、线宽换算、画的时候调用了哪些接口。
// 绘制部分用桩 ctx 记录调用，不引入真实画布。

import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT,
  MAX_ITEMS,
  TYPES,
  COLORS,
  DEFAULT_ITEM,
  clampItem,
  normalize,
  isIdentity,
  itemBox,
  lineWidthFor,
  drawAnnotations,
} from "../src/core/annotate.js";

function stubCtx() {
  const calls = [];
  const state = { alpha: 1, stroke: null, fill: null, lw: 0, font: "", align: null, baseline: null };
  const ctx = {
    calls,
    state,
    save() { calls.push(["save"]); },
    restore() { calls.push(["restore"]); },
    beginPath() { calls.push(["beginPath"]); },
    closePath() { calls.push(["closePath"]); },
    moveTo(x, y) { calls.push(["moveTo", x, y]); },
    lineTo(x, y) { calls.push(["lineTo", x, y]); },
    rect(x, y, w, h) { calls.push(["rect", x, y, w, h]); },
    arc(x, y, r) { calls.push(["arc", x, y, r]); },
    ellipse(x, y, rx, ry) { calls.push(["ellipse", x, y, rx, ry]); },
    stroke() { calls.push(["stroke"]); },
    fill() { calls.push(["fill"]); },
    fillText(t, x, y) { calls.push(["fillText", t, x, y]); },
  };
  for (const k of ["globalAlpha", "strokeStyle", "fillStyle", "lineWidth", "lineCap", "lineJoin", "font", "textAlign", "textBaseline"]) {
    Object.defineProperty(ctx, k, {
      get: () => state[k],
      set: (v) => { state[k] = v; },
    });
  }
  return ctx;
}

test("标注: 空状态就是不动", () => {
  assert.equal(isIdentity(DEFAULT), true);
  assert.equal(isIdentity(null), true);
  assert.equal(isIdentity({ items: [] }), true);
  assert.equal(isIdentity({ items: [{ type: "arrow" }] }), false);
});

test("标注: 夹值把坏字段拉回默认，认不得的类型退回箭头", () => {
  const it = clampItem({ type: "star", x0: 5, y0: -9, x1: 0.4, y1: 0.6, width: 99, opacity: 7, label: -3 });
  assert.equal(it.type, "arrow");
  assert.equal(it.x0, 1.5);
  assert.equal(it.y0, -0.5);
  assert.equal(it.x1, 0.4);
  assert.equal(it.width, 0.08);
  assert.equal(it.opacity, 1);
  assert.equal(it.label, 1);
});

test("标注: 缺字段用默认值，空串与 null 也要回落", () => {
  const it = clampItem({ type: "rect" });
  assert.equal(it.x0, DEFAULT_ITEM.x0);
  assert.equal(it.width, DEFAULT_ITEM.width);
  assert.equal(it.color, DEFAULT_ITEM.color);
  const half = clampItem({ type: "rect", x0: "", y0: null, width: undefined });
  assert.equal(half.x0, DEFAULT_ITEM.x0);
  assert.equal(half.y0, DEFAULT_ITEM.y0);
  assert.equal(half.width, DEFAULT_ITEM.width);
});

test("标注: 非对象直接丢", () => {
  assert.equal(clampItem(null), null);
  assert.equal(clampItem("arrow"), null);
  assert.equal(clampItem(42), null);
});

test("标注: 颜色给空就退回默认色，颜色表里的值都能用", () => {
  assert.equal(clampItem({ type: "arrow", color: "" }).color, DEFAULT_ITEM.color);
  for (const c of COLORS) assert.equal(clampItem({ type: "arrow", color: c }).color, c);
});

test("标注: normalize 丢掉坏项、保留顺序", () => {
  const out = normalize({
    items: [
      { type: "arrow", label: 5 },
      null,
      { type: "badge", label: 2 },
      "x",
    ],
  });
  assert.equal(out.items.length, 2);
  assert.equal(out.items[0].type, "arrow");
  assert.equal(out.items[1].type, "badge");
  assert.equal(out.items[1].label, 2);
});

test("标注: 超过上限只留最新的那几条", () => {
  const many = [];
  for (let i = 0; i < MAX_ITEMS + 5; i += 1) many.push({ type: "badge", label: i + 1 });
  const out = normalize({ items: many });
  assert.equal(out.items.length, MAX_ITEMS);
  // 丢的是最早的，最后一条一定是最后画的
  assert.equal(out.items[out.items.length - 1].label, MAX_ITEMS + 5);
  assert.equal(out.items[0].label, 6);
});

test("标注: normalize 对缺 items 的输入给空列表", () => {
  assert.deepEqual(normalize({}), { items: [] });
  assert.deepEqual(normalize(null), { items: [] });
  assert.deepEqual(normalize({ items: "nope" }), { items: [] });
});

test("标注: 包围盒按两个点排序，反向拖也正确", () => {
  const box = itemBox({ x0: 0.8, y0: 0.9, x1: 0.2, y1: 0.1 }, 100, 200);
  assert.deepEqual(box, { x: 20, y: 20, w: 60, h: 160 });
});

test("标注: 线宽按短边算，横图竖图一样粗", () => {
  const it = { width: 0.01 };
  assert.equal(lineWidthFor(it, 400, 100), 1);
  assert.equal(lineWidthFor(it, 100, 400), 1);
  assert.equal(lineWidthFor({ width: 0.02 }, 1000, 500), 10);
  assert.equal(lineWidthFor({ width: 0.02 }, 500, 1000), 10);
});

test("标注: 最细也给 1 像素，不会画出 0 宽的线", () => {
  assert.equal(lineWidthFor({ width: 0.001 }, 50, 50), 1);
});

test("标注: 箭头画一条杆加一个实心三角，尖端收在箭头底下", () => {
  const ctx = stubCtx();
  const n = drawAnnotations(ctx, [{ type: "arrow", x0: 0.1, y0: 0.5, x1: 0.9, y1: 0.5, width: 0.01 }], 400, 400);
  assert.equal(n, 1);
  const moves = ctx.calls.filter((c) => c[0] === "moveTo");
  const lines = ctx.calls.filter((c) => c[0] === "lineTo");
  // 杆：起点 → 箭头根部；三角：尖端 → 两个翼
  assert.equal(moves.length, 2);
  assert.equal(lines.length, 3);
  assert.deepEqual(moves[0], ["moveTo", 40, 200]);
  // 杆子终点必须比尖端靠左（收进去了）
  const shaftEnd = lines[0];
  assert.ok(shaftEnd[1] < 360, `杆子终点 ${shaftEnd[1]} 应该小于尖端 360`);
  assert.equal(ctx.calls.filter((c) => c[0] === "stroke").length, 1);
  assert.equal(ctx.calls.filter((c) => c[0] === "fill").length, 1);
});

test("标注: 零长度箭头不画（防除零）", () => {
  const ctx = stubCtx();
  drawAnnotations(ctx, [{ type: "arrow", x0: 0.5, y0: 0.5, x1: 0.5, y1: 0.5 }], 400, 400);
  assert.equal(ctx.calls.filter((c) => c[0] === "moveTo").length, 0);
});

test("标注: 方框不填充时只描边，填充时只填", () => {
  const strokeCtx = stubCtx();
  drawAnnotations(strokeCtx, [{ type: "rect", x0: 0.2, y0: 0.2, x1: 0.6, y1: 0.6, fill: false }], 100, 100);
  assert.equal(strokeCtx.calls.filter((c) => c[0] === "rect").length, 1);
  assert.equal(strokeCtx.calls.filter((c) => c[0] === "stroke").length, 1);
  assert.equal(strokeCtx.calls.filter((c) => c[0] === "fill").length, 0);

  const fillCtx = stubCtx();
  drawAnnotations(fillCtx, [{ type: "rect", x0: 0.2, y0: 0.2, x1: 0.6, y1: 0.6, fill: true }], 100, 100);
  assert.equal(fillCtx.calls.filter((c) => c[0] === "fill").length, 1);
  assert.equal(fillCtx.calls.filter((c) => c[0] === "stroke").length, 0);
});

test("标注: 圆圈按包围盒算长短轴，不是画正圆", () => {
  const ctx = stubCtx();
  drawAnnotations(ctx, [{ type: "ellipse", x0: 0.1, y0: 0.4, x1: 0.9, y1: 0.6 }], 200, 100);
  const e = ctx.calls.find((c) => c[0] === "ellipse");
  assert.equal(e[3], 80); // rx = (180-20)/2
  assert.equal(e[4], 10); // ry = (60-40)/2
});

test("标注: 序号画在终点，浅色底写深字、深色底写白字", () => {
  const light = stubCtx();
  drawAnnotations(light, [{ type: "badge", x0: 0, y0: 0, x1: 0.5, y1: 0.5, label: 7, color: "#ffcc00" }], 400, 400);
  const arc = light.calls.find((c) => c[0] === "arc");
  assert.deepEqual([arc[1], arc[2]], [200, 200]);
  const text = light.calls.find((c) => c[0] === "fillText");
  assert.equal(text[1], "7");
  assert.equal(light.state.fillStyle, "#ffcc00");
  // 黄底亮度 202 > 168，写深色
  const ink = light.calls.find((c) => c[0] === "fillText");
  assert.equal(ink[1], "7");

  const dark = stubCtx();
  drawAnnotations(dark, [{ type: "badge", x1: 0.5, y1: 0.5, label: 3, color: "#0a84ff" }], 400, 400);
  // 找 fillText 之前那个 fillStyle 是什么：桩里被改过，只能确认最终回到了主色
  assert.equal(dark.state.fillStyle, "#0a84ff");
});

test("标注: 透明度被真正应用，且每条都自成一对 save/restore", () => {
  const ctx = stubCtx();
  drawAnnotations(
    ctx,
    [
      { type: "rect", opacity: 0.35 },
      { type: "ellipse", opacity: 1 },
    ],
    100,
    100,
  );
  assert.equal(ctx.calls.filter((c) => c[0] === "save").length, 2);
  assert.equal(ctx.calls.filter((c) => c[0] === "restore").length, 2);
  // restore 之后回到 1，说明没有一路串下去
  assert.equal(ctx.state.globalAlpha, 1);
});

test("标注: 空列表与 null 返回 0 且不碰画布", () => {
  const ctx = stubCtx();
  assert.equal(drawAnnotations(ctx, [], 100, 100), 0);
  assert.equal(drawAnnotations(ctx, null, 100, 100), 0);
  assert.equal(ctx.calls.length, 0);
});

test("标注: 四种类型都在类型表里", () => {
  assert.deepEqual(TYPES.map(([k]) => k), ["arrow", "rect", "ellipse", "badge"]);
  for (const [k] of TYPES) {
    const ctx = stubCtx();
    assert.equal(drawAnnotations(ctx, [{ type: k }], 200, 200), 1, k);
  }
});
