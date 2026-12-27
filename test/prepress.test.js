import test from "node:test";
import assert from "node:assert/strict";
import {
  BAR,
  DEFAULT,
  MAX_BLEED,
  STANDARD,
  isIdentity,
  normalize,
  paintPrepress,
  prepressSize,
  pxPerMm,
} from "../src/core/prepress.js";

// 画布桩：只记「谁被调了几次」，不真的画 —— 这一项的效果全在几何上，验证几何就够了
function stubCtx() {
  const calls = { fillRect: [], drawImage: [], line: [], arc: [] };
  let cur = null;
  return {
    calls,
    fillStyle: "",
    strokeStyle: "",
    lineWidth: 1,
    globalAlpha: 1,
    save() {},
    restore() {},
    fillRect(x, y, w, h) {
      calls.fillRect.push({ x, y, w, h, fill: this.fillStyle });
    },
    drawImage(...args) {
      calls.drawImage.push(args);
    },
    beginPath() {
      cur = [];
    },
    moveTo(x, y) {
      cur?.push([x, y]);
    },
    lineTo(x, y) {
      cur?.push([x, y]);
    },
    stroke() {
      if (cur && cur.length >= 2) calls.line.push(cur.slice());
      cur = null;
    },
    arc(x, y, r) {
      calls.arc.push({ x, y, r });
    },
  };
}

const source = { width: 40, height: 30 };
const sw = 40;
const sh = 30;

test("normalize 把毫米数夹在合理范围里", () => {
  const o = normalize({ bleed: 99, markLen: 1, markGap: 40, dpi: 5000 });
  assert.equal(o.bleed, MAX_BLEED);
  assert.equal(o.markLen, 2);
  assert.equal(o.markGap, 10);
  assert.equal(o.dpi, 1200);
});

test("normalize 负值贴到 0", () => {
  const o = normalize({ bleed: -5, markGap: -1 });
  assert.equal(o.bleed, 0);
  assert.equal(o.markGap, 0);
});

test("normalize 遇到空串和 null 回落到默认值", () => {
  const o = normalize({ bleed: "", dpi: null, markLen: undefined });
  assert.equal(o.bleed, DEFAULT.bleed);
  assert.equal(o.dpi, DEFAULT.dpi);
  assert.equal(o.markLen, DEFAULT.markLen);
});

test("normalize 不传参也能用", () => {
  const o = normalize();
  assert.equal(o.bleed, 0);
  assert.equal(o.marks, 0);
  assert.equal(o.back, "#ffffff");
});

test("开关类字段只留 0 或 1，非数字串按「没给」处理", () => {
  const o = normalize({ marks: 7, reg: "yes", bar: 0 });
  assert.equal(o.marks, 1);
  assert.equal(o.reg, 0);
  assert.equal(o.bar, 0);
});

test("isIdentity 三档：全关是恒等、任一开着就不是、只出血也不是", () => {
  assert.equal(isIdentity({}), true);
  assert.equal(isIdentity({ marks: 1 }), false);
  assert.equal(isIdentity({ bleed: 3 }), false);
  assert.equal(isIdentity({ ...DEFAULT, bar: 1 }), false);
});

test("pxPerMm 在 300dpi 下一毫米约 11.8 像素", () => {
  assert.ok(Math.abs(pxPerMm(300) - 11.811) < 0.01);
  assert.ok(Math.abs(pxPerMm(150) - 5.905) < 0.01);
  assert.equal(pxPerMm(300) * 2, pxPerMm(600));
});

test("什么都不开时输出尺寸就是原图", () => {
  const g = prepressSize(sw, sh, {});
  assert.equal(g.width, sw);
  assert.equal(g.height, sh);
  assert.deepEqual(g.trim, { x: 0, y: 0, w: sw, h: sh });
});

test("出血把画布四边各撑开一圈，成品框正好在出血里面", () => {
  const g = prepressSize(sw, sh, { bleed: 3 });
  const b = Math.round(3 * pxPerMm(300));
  assert.equal(g.bleed, b);
  assert.equal(g.width, sw + b * 2);
  assert.equal(g.height, sh + b * 2);
  assert.deepEqual(g.trim, { x: b, y: b, w: sw, h: sh });
});

test("裁切标记在出血之外再占一圈，标记线不压画面", () => {
  const g = prepressSize(sw, sh, { bleed: 3, marks: 1 });
  const pad = g.bleed + g.markLen + g.markGap;
  assert.equal(g.padX, pad);
  assert.equal(g.trim.x, pad);
  assert.ok(g.trim.x - g.markGap >= g.bleed, "标记线起点必须落在出血外面");
});

test("色标让下边距比另外三边多一条带", () => {
  const plain = prepressSize(sw, sh, { bleed: 3, marks: 1 });
  const withBar = prepressSize(sw, sh, { bleed: 3, marks: 1, bar: 1 });
  assert.ok(withBar.barBand > 0);
  assert.equal(withBar.padX, plain.padX);
  assert.equal(withBar.padTop, plain.padTop);
  assert.equal(withBar.padBottom, plain.padBottom + withBar.barBand);
  assert.equal(withBar.height, plain.height + withBar.barBand);
});

test("只开色标不占两侧的标记圈", () => {
  const g = prepressSize(sw, sh, { bar: 1 });
  assert.equal(g.padX, 0);
  assert.ok(g.padBottom > 0);
  assert.equal(g.height, sh + g.padBottom);
});

test("STANDARD 是印厂常要的那套：3mm 出血 + 三种标记全开", () => {
  const o = normalize(STANDARD);
  assert.equal(o.bleed, 3);
  assert.equal(o.marks, 1);
  assert.equal(o.reg, 1);
  assert.equal(o.bar, 1);
  assert.equal(isIdentity(STANDARD), false);
});

test("DPI 越高，同一毫米数占的像素越多", () => {
  const lo = prepressSize(sw, sh, { bleed: 3, dpi: 150 });
  const hi = prepressSize(sw, sh, { bleed: 3, dpi: 600 });
  assert.ok(hi.bleed > lo.bleed * 3);
});

test("不画出出血时只贴一次原图", () => {
  const ctx = stubCtx();
  paintPrepress(ctx, source, sw, sh, { bleed: 0, marks: 1 });
  assert.equal(ctx.calls.drawImage.length, 1);
});

test("有出血时一共贴九次：主体 + 四边 + 四角", () => {
  const ctx = stubCtx();
  paintPrepress(ctx, source, sw, sh, { bleed: 3 });
  assert.equal(ctx.calls.drawImage.length, 9);
});

test("四角用的是 1×1 源像素，不是把整图缩进去", () => {
  const ctx = stubCtx();
  paintPrepress(ctx, source, sw, sh, { bleed: 3 });
  // drawImage 的参数是 (源, sx, sy, sw, sh, dx, dy, dw, dh)，源宽高在第 4、5 位
  const corners = ctx.calls.drawImage.slice(5);
  assert.equal(corners.length, 4);
  for (const c of corners) {
    assert.equal(c[3], 1, "源宽必须是 1");
    assert.equal(c[4], 1, "源高必须是 1");
  }
});

test("底色先铺满整张画布", () => {
  const ctx = stubCtx();
  const g = paintPrepress(ctx, source, sw, sh, STANDARD);
  const first = ctx.calls.fillRect[0];
  assert.equal(first.x, 0);
  assert.equal(first.y, 0);
  assert.equal(first.w, g.width);
  assert.equal(first.h, g.height);
  assert.equal(first.fill, DEFAULT.back);
});

test("裁切标记正好八条线段，全在成品框外面", () => {
  const ctx = stubCtx();
  const g = paintPrepress(ctx, source, sw, sh, { bleed: 3, marks: 1 });
  assert.equal(g.marks, 8);
  assert.equal(ctx.calls.line.length, 8);
  for (const seg of ctx.calls.line) {
    const [a, b] = seg;
    const insideX = a[0] > g.trim.x && a[0] < g.trim.x + g.trim.w;
    const insideY = a[1] > g.trim.y && a[1] < g.trim.y + g.trim.h;
    assert.equal(insideX && insideY, false, "裁切线不许伸进画面");
  }
});

test("规矩线是四组十字加四个圆", () => {
  const ctx = stubCtx();
  const g = paintPrepress(ctx, source, sw, sh, { bleed: 3, reg: 1 });
  assert.equal(g.cross, 4);
  assert.equal(ctx.calls.arc.length, 4);
  assert.equal(ctx.calls.line.length, 8);
});

test("色标一共八块，颜色就是那八个标准色", () => {
  const ctx = stubCtx();
  const g = paintPrepress(ctx, source, sw, sh, { bleed: 3, bar: 1 });
  assert.equal(g.swatch, BAR.length);
  const blocks = ctx.calls.fillRect.slice(1);
  assert.equal(blocks.length, BAR.length);
  assert.deepEqual(
    blocks.map((b) => b.fill),
    BAR,
  );
});

test("色标排在成品框下面，不压画面也不压裁切线", () => {
  const ctx = stubCtx();
  const g = paintPrepress(ctx, source, sw, sh, STANDARD);
  const blocks = ctx.calls.fillRect.slice(1);
  for (const b of blocks) {
    assert.ok(b.y >= g.trim.y + g.trim.h + g.bleed, "色标必须在成品框与出血之下");
    assert.ok(b.y + b.h <= g.height, "色标不许画出画布");
  }
});

test("三样全开时标记数量加起来对得上", () => {
  const ctx = stubCtx();
  const g = paintPrepress(ctx, source, sw, sh, STANDARD);
  assert.equal(g.marks + g.cross + g.swatch, 20);
});

test("关掉的东西一个都不画", () => {
  const ctx = stubCtx();
  const g = paintPrepress(ctx, source, sw, sh, { bleed: 3 });
  assert.equal(g.marks, 0);
  assert.equal(g.cross, 0);
  assert.equal(g.swatch, 0);
  assert.equal(ctx.calls.line.length, 0);
  assert.equal(ctx.calls.fillRect.length, 1);
});

test("两次画同一份参数结果完全一样", () => {
  const a = paintPrepress(stubCtx(), source, sw, sh, STANDARD);
  const b = paintPrepress(stubCtx(), source, sw, sh, STANDARD);
  assert.deepEqual(a, b);
});

test("1×1 的图也不崩", () => {
  const ctx = stubCtx();
  const g = paintPrepress(ctx, { width: 1, height: 1 }, 1, 1, STANDARD);
  assert.ok(g.width > 1);
  assert.ok(g.height > 1);
  assert.equal(ctx.calls.drawImage.length, 9);
});

test("返回值带上 dpi，面板直接显示", () => {
  const g = paintPrepress(stubCtx(), source, sw, sh, { bleed: 3, dpi: 600 });
  assert.equal(g.dpi, 600);
});
