// 标题卡：断行、字号折算、整块居中有没有算对。
// Canvas2D 的文字接口用一个最小桩，宽度按「字数 × 字号 × 0.6」估 ——
// 这个宽度模型是线性的，所以能反推出确切的行数与行宽。

import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT,
  ALIGNS,
  MAX_LINES,
  MAX_SIZE,
  MIN_SIZE,
  fontOf,
  fontSpec,
  isIdentity,
  layoutTypeset,
  normalize,
  tokens,
  wrapLines,
  drawTypeset,
} from "../src/core/typeset.js";

function stubCtx() {
  const state = { alpha: 1, fill: null, font: "10px sans-serif", align: null, baseline: null, stroke: null, lw: 1 };
  return {
    state,
    fills: [],
    strokes: [],
    save() {},
    restore() {},
    beginPath() {},
    closePath() {},
    moveTo() {},
    lineTo() {},
    quadraticCurveTo() {},
    fill() {
      this.fills.push(this.state === undefined ? null : "path");
    },
    fillText(text, x, y) {
      this.fills.push({ t: "text", text, x, y, font: this.state.font, align: this.state.align });
    },
    strokeText(text, x, y) {
      this.strokes.push({ text, x, y, width: this.state.lw, color: this.state.stroke });
    },
    measureText(text) {
      const size = Number(/(\d+(?:\.\d+)?)px/.exec(this.state.font)?.[1] ?? 10);
      return { width: text.length * size * 0.6 };
    },
    set globalAlpha(v) {
      state.alpha = v;
    },
    get globalAlpha() {
      return state.alpha;
    },
    set fillStyle(v) {
      state.fill = v;
    },
    get fillStyle() {
      return state.fill;
    },
    set strokeStyle(v) {
      state.stroke = v;
    },
    get strokeStyle() {
      return state.stroke;
    },
    set lineWidth(v) {
      state.lw = v;
    },
    get lineWidth() {
      return state.lw;
    },
    set lineJoin(v) {
      state.join = v;
    },
    get lineJoin() {
      return state.join;
    },
    set font(v) {
      state.font = v;
    },
    get font() {
      return state.font;
    },
    set textAlign(v) {
      state.align = v;
    },
    get textAlign() {
      return state.align;
    },
    set textBaseline(v) {
      state.baseline = v;
    },
    get textBaseline() {
      return state.baseline;
    },
    set shadowColor(v) {
      state.shadow = v;
    },
    get shadowColor() {
      return state.shadow;
    },
    set shadowBlur(v) {
      state.blur = v;
    },
    get shadowBlur() {
      return state.blur;
    },
    set shadowOffsetY(v) {
      state.offsetY = v;
    },
    get shadowOffsetY() {
      return state.offsetY;
    },
  };
}

/* ── 参数 ─────────────────────────────────────────────── */

test("normalize 夹住越界值", () => {
  const o = normalize({ size: 2, width: 9, stroke: 5, bar: 900, shadow: -3, subRatio: 0, lineGap: 9, gap: -1, x: 4, y: -2 });
  assert.equal(o.size, MAX_SIZE);
  assert.equal(o.width, 1);
  assert.equal(o.stroke, 0.2);
  assert.equal(o.bar, 100);
  assert.equal(o.shadow, 0);
  assert.equal(o.subRatio, 0.2);
  assert.equal(o.lineGap, 2.4);
  assert.equal(o.gap, 0);
  assert.equal(o.x, 1);
  assert.equal(o.y, 0);
});

test("空串与 null 回落到默认", () => {
  const o = normalize({ size: "", width: null, color: "  ", align: "middle", title: null });
  assert.equal(o.size, DEFAULT.size);
  assert.equal(o.width, DEFAULT.width);
  assert.equal(o.color, DEFAULT.color);
  assert.equal(o.align, DEFAULT.align);
  assert.equal(o.title, "");
});

test("不传参数等于默认", () => {
  assert.deepEqual(normalize(), normalize(DEFAULT));
  assert.deepEqual(normalize(undefined), normalize({}));
});

test("没有字就不生效，有一个字就生效", () => {
  assert.equal(isIdentity(), true);
  assert.equal(isIdentity({ title: "", sub: "   " }), true);
  assert.equal(isIdentity({ title: "夏" }), false);
  assert.equal(isIdentity({ sub: "副标题" }), false);
});

test("字号按短边折算，不是按宽", () => {
  assert.equal(fontOf(0.1, 1000, 500), 50);
  assert.equal(fontOf(0.1, 500, 1000), 50);
  assert.equal(fontOf(0.1, 1000, 400), 40);
  assert.ok(fontOf(0.001, 100, 100) >= 7);
  assert.equal(fontOf(0.9, 100, 100), Math.round(100 * MAX_SIZE));
});

test("fontSpec 带上字重与字号", () => {
  assert.match(fontSpec(32, 800), /^800 32px /);
  assert.match(fontSpec(12, 500), /sans-serif$/);
});

/* ── 分词与断行 ─────────────────────────────────────────────── */

test("数字不会被从中间切开", () => {
  assert.deepEqual(tokens("2026年12月"), ["2026", "年", "12", "月"]);
  assert.deepEqual(tokens("hello world"), ["hello", " ", "world"]);
});

test("换行按实测宽度断，不按字数", () => {
  const ctx = stubCtx();
  ctx.font = fontSpec(40, 800); // 单字 24
  const lines = wrapLines(ctx, "一二三四五六七八", 24 * 4 + 1);
  assert.equal(lines.length, 2);
  assert.equal(lines[0], "一二三四");
  assert.equal(lines[1], "五六七八");
});

test("中英混排按各自宽度断", () => {
  const ctx = stubCtx();
  ctx.font = fontSpec(20, 800); // 每个字符 12
  const lines = wrapLines(ctx, "ab中文cd", 12 * 4 + 1);
  assert.deepEqual(lines, ["ab中文", "cd"]);
});

test("显式换行符一定断", () => {
  const ctx = stubCtx();
  ctx.font = fontSpec(20, 800);
  assert.deepEqual(wrapLines(ctx, "上\n下", 1000), ["上", "下"]);
});

test("空白不出现在行首行尾", () => {
  const ctx = stubCtx();
  ctx.font = fontSpec(20, 800);
  const lines = wrapLines(ctx, "  abc  ", 1000);
  assert.deepEqual(lines, ["abc"]);
  assert.deepEqual(wrapLines(ctx, "abc\n\ndef", 1000), ["abc", "def"]);
});

test("超长单词独占一行而不是被吞掉", () => {
  const ctx = stubCtx();
  ctx.font = fontSpec(10, 800); // 每字符 6
  const lines = wrapLines(ctx, "abcdefghijklmnop", 30);
  assert.equal(lines.length, 1);
  assert.equal(lines[0], "abcdefghijklmnop");
});

test("行数上限截断，不无限堆", () => {
  const ctx = stubCtx();
  ctx.font = fontSpec(20, 800);
  const many = Array.from({ length: 30 }, (_, i) => `第${i}行`).join("\n");
  assert.equal(wrapLines(ctx, many, 1000).length, MAX_LINES);
});

test("空文字没有行", () => {
  assert.deepEqual(wrapLines(stubCtx(), "", 100), []);
  assert.deepEqual(wrapLines(stubCtx(), "   \n  ", 100), []);
});

/* ── 布局 ─────────────────────────────────────────────── */

test("没字时没有布局", () => {
  assert.equal(layoutTypeset(stubCtx(), {}, 400, 300), null);
  assert.equal(layoutTypeset(stubCtx(), { title: "  " }, 400, 300), null);
});

test("整块的竖向中心落在 y 上", () => {
  const ctx = stubCtx();
  const box = layoutTypeset(ctx, { title: "一二三", y: 0.5 }, 400, 300);
  assert.ok(Math.abs(box.top + box.height / 2 - 150) < 0.001);
});

test("加副标题，整块仍居中，主标题上移", () => {
  const ctx = stubCtx();
  const a = layoutTypeset(ctx, { title: "主标题三个字" }, 400, 300);
  const b = layoutTypeset(ctx, { title: "主标题三个字", sub: "副标题" }, 400, 300);
  assert.ok(b.top < a.top);
  assert.ok(Math.abs(b.top + b.height / 2 - 150) < 0.001);
  assert.ok(b.height > a.height);
});

test("主标题行高按 lineGap 拉开", () => {
  const ctx = stubCtx();
  const one = layoutTypeset(ctx, { title: "一二三四五六七八", size: 0.1, width: 0.3 }, 400, 300);
  const two = layoutTypeset(ctx, { title: "一二三四五六七八", size: 0.1, width: 0.3, lineGap: 2 }, 400, 300);
  assert.ok(one.rows.length >= 2);
  assert.ok(two.height > one.height);
});

test("左对齐时行靠块左边，居中时靠中间", () => {
  const ctx = stubCtx();
  const box = layoutTypeset(ctx, { title: "一", x: 0.5, width: 0.6 }, 400, 300);
  assert.equal(box.left, 200 - 240 / 2);
  assert.equal(box.align, "center");
  const left = layoutTypeset(ctx, { title: "一", align: "left" }, 400, 300);
  assert.equal(left.align, "left");
});

test("文本框宽度随 width 变", () => {
  const ctx = stubCtx();
  const a = layoutTypeset(ctx, { title: "一", width: 0.3 }, 400, 300);
  const b = layoutTypeset(ctx, { title: "一", width: 0.9 }, 400, 300);
  assert.ok(Math.abs(a.maxWidth - 120) < 0.001);
  assert.ok(Math.abs(b.maxWidth - 360) < 0.001);
});

test("字号在 MIN 与 MAX 之间被夹住", () => {
  assert.equal(fontOf(MIN_SIZE / 2, 1000, 1000), Math.round(1000 * MIN_SIZE));
  assert.equal(fontOf(MAX_SIZE * 2, 1000, 1000), Math.round(1000 * MAX_SIZE));
});

/* ── 绘制 ─────────────────────────────────────────────── */

test("画主副标题：两行字 + 字重不同", () => {
  const ctx = stubCtx();
  const n = drawTypeset(ctx, { title: "主", sub: "副" }, 400, 300);
  assert.equal(n, 2);
  const texts = ctx.fills.filter((f) => f && f.t === "text");
  assert.deepEqual(texts.map((t) => t.text), ["主", "副"]);
  assert.match(texts[0].font, /^800 /);
  assert.match(texts[1].font, /^500 /);
});

test("描边在填充之前，宽度是字号的 stroke 倍", () => {
  const ctx = stubCtx();
  drawTypeset(ctx, { title: "字", stroke: 0.1, strokeColor: "#102030" }, 400, 300);
  assert.equal(ctx.strokes.length, 1);
  assert.equal(ctx.strokes[0].color, "#102030");
  const px = fontOf(DEFAULT.size, 400, 300);
  assert.ok(Math.abs(ctx.strokes[0].width - Math.max(1, px * 0.1 * 2)) < 0.001);
});

test("不描边就一次 strokeText 都不调", () => {
  const ctx = stubCtx();
  drawTypeset(ctx, { title: "字", stroke: 0 }, 400, 300);
  assert.equal(ctx.strokes.length, 0);
});

test("底板先铺一层再写字", () => {
  const ctx = stubCtx();
  drawTypeset(ctx, { title: "字", bar: 60, barColor: "#000000" }, 400, 300);
  assert.equal(ctx.fills[0], "path");
  assert.ok(ctx.fills[1] && ctx.fills[1].t === "text");
});

test("不垫底板时一个 path 都不画", () => {
  const ctx = stubCtx();
  drawTypeset(ctx, { title: "字", bar: 0 }, 400, 300);
  assert.ok(ctx.fills.every((f) => f && f.t === "text"));
});

test("空文字不画也不报错", () => {
  const ctx = stubCtx();
  assert.equal(drawTypeset(ctx, {}, 400, 300), 0);
  assert.equal(ctx.fills.length, 0);
  assert.equal(drawTypeset(ctx, null, 1, 1), 0);
});

test("极端尺寸不崩", () => {
  const ctx = stubCtx();
  assert.ok(drawTypeset(ctx, { title: "小" }, 1, 1) >= 0);
  assert.ok(drawTypeset(ctx, { title: "大" }, 20000, 20000) >= 0);
});

test("同一参数画两次结果一致", () => {
  const run = () => {
    const ctx = stubCtx();
    drawTypeset(ctx, { title: "一二三", sub: "副" }, 400, 300);
    return ctx.fills.filter((f) => f && f.t === "text").map((f) => [f.text, f.x, f.y]);
  };
  assert.deepEqual(run(), run());
});

test("ALIGNS 三档都在 normalize 里认得", () => {
  assert.equal(ALIGNS.length, 3);
  for (const [key] of ALIGNS) assert.equal(normalize({ align: key }).align, key);
});
