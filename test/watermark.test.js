// 水印：字号换算、包围盒、平铺覆盖、空文字不画。
// 只用 Canvas2D 的文字接口，这里给一个最小桩。

import { test } from "node:test";
import assert from "node:assert/strict";
import { DEFAULT, measureWatermark, drawWatermark, PRESETS, COLORS } from "../src/core/watermark.js";

function stubCtx() {
  const state = { alpha: 1, fill: null, font: "", align: null, baseline: null };
  return {
    state,
    calls: [],
    save() {},
    restore() {},
    translate(x, y) {
      this.calls.push({ t: "translate", x, y });
    },
    scale(x, y) {
      this.calls.push({ t: "scale", x, y });
    },
    rotate(r) {
      this.calls.push({ t: "rotate", r });
    },
    fillText(text, x, y) {
      this.calls.push({ t: "fillText", text, x, y });
    },
    measureText(text) {
      // 粗略按字号 0.6 倍宽度估算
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
  };
}

test("空文字什么都不画，也测不出包围盒", () => {
  const ctx = stubCtx();
  assert.equal(measureWatermark(ctx, { ...DEFAULT, text: "" }, 1000, 800), null);
  assert.equal(measureWatermark(ctx, { ...DEFAULT, text: "   " }, 1000, 800), null);
  drawWatermark(ctx, { ...DEFAULT, text: "" }, 1000, 800);
  assert.equal(ctx.calls.length, 0);
});

test("字号按画布宽度线性缩放：4000px 图上的字号是 1000px 的 4 倍", () => {
  const small = measureWatermark(stubCtx(), { ...DEFAULT, text: "A", size: 0.05 }, 1000, 800);
  const big = measureWatermark(stubCtx(), { ...DEFAULT, text: "A", size: 0.05 }, 4000, 3200);
  assert.equal(small.fontSize, 50);
  assert.equal(big.fontSize, 200);
  assert.equal(big.w, small.w * 4);
});

test("包围盒中心落在 u/v 指定的归一化位置", () => {
  const box = measureWatermark(stubCtx(), { ...DEFAULT, text: "ABC", u: 0.8, v: 0.9 }, 1000, 800);
  assert.equal(Math.round(box.x + box.w / 2), 800);
  assert.equal(Math.round(box.y + box.h / 2), 720);
});

test("非平铺只画一次，平铺画很多次", () => {
  const single = stubCtx();
  drawWatermark(single, { ...DEFAULT, text: "W", tile: false }, 1200, 800);
  const texts = single.calls.filter((c) => c.t === "fillText");
  assert.equal(texts.length, 1);

  const tiled = stubCtx();
  drawWatermark(tiled, { ...DEFAULT, text: "W", tile: true }, 1200, 800);
  assert.ok(tiled.calls.filter((c) => c.t === "fillText").length > 10);
});

test("透明度和角度被夹在合理范围", () => {
  const ctx = stubCtx();
  drawWatermark(ctx, { ...DEFAULT, text: "A", opacity: 5, rotate: 400 }, 1000, 800);
  assert.equal(ctx.state.alpha, 1);
  const rot = ctx.calls.find((c) => c.t === "rotate");
  assert.equal(rot.r, (90 * Math.PI) / 180);
});

test("预设与色板结构完整", () => {
  assert.equal(PRESETS.length, 4);
  assert.ok(PRESETS.some((p) => p.tile));
  assert.equal(COLORS.length, 4);
  for (const p of PRESETS) {
    assert.ok(p.u >= 0 && p.u <= 1 && p.v >= 0 && p.v <= 1);
  }
});

test("单次旋转水印在右下角完整可见，过长时统一等比缩小", () => {
  for (const [W, H] of [[801, 503], [301, 505], [160, 640]]) {
    for (const rotate of [-90, -20, 0, 35, 90]) {
      for (const size of [0.045, 0.2]) {
        const mark = { ...DEFAULT, text: "仅供内部评审使用".repeat(3), u: 0.8, v: 0.9, rotate, size };
        const ctx = stubCtx();
        const b = measureWatermark(ctx, mark, W, H);
        assert.ok(b.x > 0 && b.y > 0 && b.x + b.w < W && b.y + b.h < H);
        drawWatermark(ctx, mark, W, H);
        const at = ctx.calls.find(c => c.t === "translate");
        assert.equal(at.x, b.x + b.w / 2);
        assert.equal(at.y, b.y + b.h / 2);
        const shrink = ctx.calls.find(c => c.t === "scale");
        if (b.scale < 1) assert.ok(shrink && shrink.x === b.scale && shrink.y === b.scale);
      }
    }
  }
});
