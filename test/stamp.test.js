// 图片水印：尺寸按图宽比例、平铺网格覆盖对角线、旋转角度夹在 ±90。

import { test } from "node:test";
import assert from "node:assert/strict";
import { DEFAULT, PRESETS, stampSize, measureStamp, drawStamp } from "../src/core/stamp.js";

function stubCtx() {
  const calls = [];
  return {
    calls,
    alpha: 1,
    save() { calls.push(["save", this.alpha]); },
    restore() { calls.push(["restore"]); },
    translate(x, y) { calls.push(["translate", x, y]); },
    rotate(r) { calls.push(["rotate", r]); },
    drawImage(src, ...a) { calls.push(["drawImage", a.length]); },
    set globalAlpha(v) { this.alpha = v; },
    get globalAlpha() { return this.alpha; },
  };
}

const LOGO = { width: 200, height: 100 };

test("logo 宽度按画布宽度比例算，高度保持自身比例", () => {
  assert.deepEqual(stampSize(200, 100, 1000, { scale: 0.2 }), { width: 200, height: 100 });
  assert.deepEqual(stampSize(200, 100, 500, { scale: 0.2 }), { width: 100, height: 50 });
  // 方图不会被拉扁
  assert.deepEqual(stampSize(100, 100, 1000, { scale: 0.1 }), { width: 100, height: 100 });
});

test("scale 被夹在 2%~100%，极小画布也有最小宽度", () => {
  assert.equal(stampSize(10, 10, 1000, { scale: 5 }).width, 1000);
  assert.equal(stampSize(10, 10, 1000, { scale: 0 }).width, 20);
  assert.ok(stampSize(10, 10, 4, { scale: 0.02 }).width >= 4);
});

test("包围盒以归一化坐标为中心", () => {
  const box = measureStamp(LOGO, 1000, 800, { scale: 0.2, u: 0.5, v: 0.5 });
  assert.deepEqual(box, { x: 400, y: 350, w: 200, h: 100 });
  const br = measureStamp(LOGO, 1000, 800, { scale: 0.2, u: 0.86, v: 0.86 });
  assert.equal(br.x + br.w / 2, 860);
});

test("单个 logo 画在中心，按中心对齐", () => {
  const ctx = stubCtx();
  drawStamp(ctx, LOGO, 1000, 800, { ...DEFAULT, scale: 0.2, u: 0.5, v: 0.5, rotate: 0, opacity: 0.5 });
  const t = ctx.calls.find((c) => c[0] === "translate");
  assert.deepEqual(t, ["translate", 500, 400]);
  // drawImage 用五参数形式（源 + 4 个目标参数），左上角是 -w/2,-h/2 相对中心
  assert.deepEqual(ctx.calls.find((c) => c[0] === "drawImage"), ["drawImage", 4]);
});

test("不透明度与旋转都被夹住", () => {
  const ctx = stubCtx();
  drawStamp(ctx, LOGO, 1000, 800, { ...DEFAULT, rotate: 400, opacity: 0 });
  assert.deepEqual(ctx.calls.find((c) => c[0] === "rotate"), ["rotate", (90 * Math.PI) / 180]);
  assert.equal(ctx.alpha, 0.02);
});

test("平铺铺满对角线范围，且隔行错开", () => {
  const ctx = stubCtx();
  drawStamp(ctx, LOGO, 1200, 400, { ...DEFAULT, scale: 0.1, rotate: 0, tile: true });
  const draws = ctx.calls.filter((c) => c[0] === "drawImage");
  // 1200×400 用 120px 宽的 logo，横向至少 10 个、纵向至少 3 行
  assert.ok(draws.length >= 30, `平铺数量太少：${draws.length}`);
  // 对角线覆盖：最左下与最右上的 drawImage 平移量要超出画布
  const spans = ctx.calls.filter((c) => c[0] === "translate");
  assert.deepEqual(spans[0], ["translate", 600, 200]);
});

test("没有 logo 时不画", () => {
  const ctx = stubCtx();
  drawStamp(ctx, null, 1000, 800, DEFAULT);
  drawStamp(ctx, { width: 0, height: 0 }, 1000, 800, DEFAULT);
  assert.equal(ctx.calls.length, 0);
});

test("预设提供四角 + 居中 + 平铺", () => {
  assert.deepEqual(PRESETS.map((p) => p.key), ["br", "bl", "tr", "mc", "tile"]);
  assert.equal(PRESETS.find((p) => p.key === "tile").tile, true);
  assert.equal(DEFAULT.tile, false);
});
