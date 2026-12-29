// 联系表：版面几何、切页、编号文字。
//
// 这个模块最容易错的三处：
//   1. 格子坐标算错 —— 会重叠或跑出纸外，肉眼看才发现
//   2. 切页算错 —— 第 2 页的第一张会跟第 1 页的最后一张重复或漏掉
//   3. 编号补零 —— 100 张时第 7 张该是 007，不是 7（按文件名排序时 7 会跑到 10 后面）

import test from "node:test";
import assert from "node:assert/strict";

import {
  DEFAULT,
  LABELS,
  MAX_COLS,
  MIN_COLS,
  ORDERS,
  PAPERS,
  autoCols,
  captionFor,
  cellPlan,
  isIdentity,
  mmToPx,
  normalize,
  pageCount,
  paintSheet,
  paperOf,
  planSheets,
} from "../src/core/contactsheet.js";

const imgs = (n, w = 400, h = 300) => Array.from({ length: n }, () => ({ width: w, height: h }));
const names = (n) => Array.from({ length: n }, (_, i) => `IMG_${1000 + i}.jpg`);

/* ---------------- 枚举与归一化 ---------------- */

test("纸张表是 A 系列，宽高都为正", () => {
  assert.ok(PAPERS.length >= 4);
  for (const [key, label, w, h] of PAPERS) {
    assert.equal(typeof key, "string");
    assert.ok(label.length > 0);
    assert.ok(w > 0 && h > 0, `${key} 尺寸非法`);
    assert.ok(h > w, `${key} 应该是竖纸`);
  }
  assert.equal(new Set(PAPERS.map((p) => p[0])).size, PAPERS.length, "纸张 key 有重复");
});

test("paperOf 认不出来的 key 退回第一张，不抛异常", () => {
  assert.equal(paperOf("a4")[0], "a4");
  assert.equal(paperOf("nope")[0], PAPERS[0][0]);
  assert.equal(paperOf(undefined)[0], PAPERS[0][0]);
});

test("mmToPx 按 dpi 换算", () => {
  // 25.4mm = 1 英寸
  assert.equal(mmToPx(25.4, 300), 300);
  assert.equal(mmToPx(25.4, 72), 72);
  assert.equal(mmToPx(210, 150), 1240); // A4 宽在 150dpi 下
});

test("normalize 把越界值夹回来，枚举非法就退回默认", () => {
  const o = normalize({ cols: 999, margin: -5, gutter: 99, paper: "x", order: "x", label: "x", dpi: 5 });
  assert.equal(o.cols, MAX_COLS);
  assert.equal(o.margin, 0);
  assert.equal(o.gutter, 20);
  assert.equal(o.paper, DEFAULT.paper);
  assert.equal(o.order, DEFAULT.order);
  assert.equal(o.label, DEFAULT.label);
  assert.equal(o.dpi, 72);
});

test("normalize 认得出每一个合法枚举值", () => {
  for (const [k] of ORDERS) assert.equal(normalize({ order: k }).order, k);
  for (const [k] of LABELS) assert.equal(normalize({ label: k }).label, k);
  for (const [k] of PAPERS) assert.equal(normalize({ paper: k }).paper, k);
});

test("normalize 对空值不炸", () => {
  for (const v of [null, undefined, {}, { cols: null }, { cols: "abc" }]) {
    const o = normalize(v);
    assert.ok(o.cols >= MIN_COLS && o.cols <= MAX_COLS);
    assert.ok(Number.isFinite(o.margin));
  }
});

test("isIdentity 只在没图且不写字时为真", () => {
  assert.equal(isIdentity({ label: "none" }, 0), true);
  assert.equal(isIdentity({ label: "none" }, 1), false, "有图就不是恒等");
  assert.equal(isIdentity({ label: "index" }, 0), false, "要写字就不是恒等");
});

/* ---------------- 格子尺寸 ---------------- */

test("cellPlan：所有列加起来的宽度不超过可用宽度", () => {
  for (const cols of [1, 2, 3, 4, 6, 12]) {
    const p = cellPlan({ cols, margin: 10, gutter: 4 });
    const used = p.cellW * cols + 4 * (cols - 1);
    assert.ok(used <= p.innerW + 1e-9, `cols=${cols} 溢出: ${used} > ${p.innerW}`);
  }
});

test("cellPlan：所有行加起来的高度不超过可用高度", () => {
  const p = cellPlan({ cols: 4 });
  const used = p.cellH * p.rows + 4 * (p.rows - 1);
  assert.ok(used <= p.innerH + 1e-9, `行溢出: ${used} > ${p.innerH}`);
});

test("cellPlan：caption 从格高里扣掉，图区不会压到字上", () => {
  const p = cellPlan({ cols: 4, caption: 5 });
  assert.ok(p.capH > 0);
  assert.ok(Math.abs(p.imgH + p.capH - p.cellH) < 1e-9, "图区 + 字高 应该正好等于格高");
});

test("cellPlan：caption 为 0 时图区占满整格", () => {
  const p = cellPlan({ cols: 3, caption: 0 });
  assert.equal(p.capH, 0);
  assert.ok(Math.abs(p.imgH - p.cellH) < 1e-9);
  assert.equal(p.fontSize, 0, "没留字高就不该有字号");
});

test("cellPlan：caption 不会超过格宽的 60%", () => {
  // 栏数拉满时格宽很小，capH 必须跟着收，否则图区会被压成负数
  const p = cellPlan({ cols: 12, caption: 20 });
  assert.ok(p.capH <= p.cellW * 0.6 + 1e-9, `capH=${p.capH} 超过格宽 60%`);
  assert.ok(p.imgH > 0);
});

test("cellPlan：字号随 caption 高度走，但有上限", () => {
  const small = cellPlan({ cols: 8, caption: 3 });
  const big = cellPlan({ cols: 2, caption: 8 });
  assert.ok(big.fontSize > small.fontSize, "caption 高时字号应该更大");
  assert.ok(big.fontSize <= big.cellW / 8 + 1e-9, "字号不该超过格宽的 1/8");
});

test("cellPlan：用户给了字号就用用户的", () => {
  assert.equal(cellPlan({ cols: 4, fontSize: 9 }).fontSize, 9);
});

test("cellPlan：rows 给 0 时按纸张自己算，给正数就用给的", () => {
  const auto = cellPlan({ cols: 4, rows: 0 });
  assert.ok(auto.rows >= 1);
  const fixed = cellPlan({ cols: 4, rows: 3 });
  assert.equal(fixed.rows, 3);
});

/* ---------------- 排格与切页 ---------------- */

test("planSheets：格子全在纸内，且互不重叠", () => {
  const plan = planSheets(imgs(12), { cols: 4, margin: 10, gutter: 4 });
  const { w: pw, h: ph } = plan.sheet;
  const all = plan.pages.flat();
  assert.equal(all.length, 12);
  for (const c of all) {
    assert.ok(c.x >= -1e-9 && c.y >= -1e-9, `格 ${c.index} 左上角在纸外`);
    assert.ok(c.x + c.w <= pw + 1e-9, `格 ${c.index} 右边出纸`);
    assert.ok(c.y + c.h <= ph + 1e-9, `格 ${c.index} 下边出纸`);
  }
  // 两两不重叠
  for (let i = 0; i < all.length; i++) {
    for (let j = i + 1; j < all.length; j++) {
      const a = all[i];
      const b = all[j];
      const overlap = a.x < b.x + b.w - 1e-9 && b.x < a.x + a.w - 1e-9 && a.y < b.y + b.h - 1e-9 && b.y < a.y + a.h - 1e-9;
      assert.ok(!overlap, `格 ${a.index} 和 ${b.index} 重叠`);
    }
  }
});

test("planSheets：每格图片完整放进去（contain），不被裁", () => {
  const plan = planSheets([{ width: 1200, height: 400 }], { cols: 4, caption: 5 });
  const c = plan.pages[0][0];
  // 原图 3:1，图区应该贴住宽度，高度按比例
  assert.ok(c.imgW <= c.w + 1e-9, "图超出格宽");
  assert.ok(c.imgH <= plan.cell.imgH + 1e-9, "图超出图区高度");
  const srcRatio = 1200 / 400;
  assert.ok(Math.abs(c.imgW / c.imgH - srcRatio) < 1e-6, "宽高比被改了，说明发生了拉伸");
});

test("planSheets：图在格内居中", () => {
  const plan = planSheets([{ width: 100, height: 400 }], { cols: 4, caption: 5 });
  const c = plan.pages[0][0];
  const leftGap = c.imgX - c.x;
  const rightGap = c.x + c.w - (c.imgX + c.imgW);
  assert.ok(Math.abs(leftGap - rightGap) < 1e-6, "水平没居中");
  const topGap = c.imgY - c.y;
  const bottomGap = c.y + plan.cell.imgH - (c.imgY + c.imgH);
  assert.ok(Math.abs(topGap - bottomGap) < 1e-6, "垂直没居中");
});

test("planSheets：切页不重不漏", () => {
  const n = 23;
  const plan = planSheets(imgs(n), { cols: 4 });
  const per = plan.perPage;
  assert.ok(per > 0);
  assert.equal(plan.pageCount, Math.ceil(n / per));
  const seen = [];
  for (const page of plan.pages) {
    assert.ok(page.length <= per, "一页装多了");
    for (const c of page) seen.push(c.index);
  }
  assert.deepEqual(seen, Array.from({ length: n }, (_, i) => i + 1), "编号不是 1..n 连续，说明切页有重或有漏");
});

test("planSheets：先横后竖 vs 先竖后横，坐标真的不同", () => {
  const lr = planSheets(imgs(6), { cols: 3, order: "lrtb" });
  const tb = planSheets(imgs(6), { cols: 3, order: "tblr" });
  // 第 2 张：先横后竖应该往右一格；先竖后横应该往下
  const a = lr.pages[0][1];
  const b = tb.pages[0][1];
  assert.ok(a.x > lr.pages[0][0].x, "先横后竖的第 2 张应该往右");
  assert.ok(Math.abs(a.y - lr.pages[0][0].y) < 1e-9);
  assert.ok(Math.abs(b.x - tb.pages[0][0].x) < 1e-9, "先竖后横的第 2 张不该往右");
  assert.ok(b.y > tb.pages[0][0].y, "先竖后横的第 2 张应该往下");
});

test("planSheets：空列表返回 0 页而不是 1 页空格子", () => {
  const plan = planSheets([], { cols: 4 });
  assert.equal(plan.pageCount, 0);
  assert.equal(plan.pages.length, 0);
  assert.equal(plan.count, 0);
});

test("planSheets：退化尺寸的图不会算出 NaN", () => {
  const plan = planSheets([{ width: 0, height: 0 }, {}, null, { width: -5, height: 3 }], { cols: 2 });
  for (const c of plan.pages.flat()) {
    for (const k of ["x", "y", "w", "h", "imgX", "imgY", "imgW", "imgH"]) {
      assert.ok(Number.isFinite(c[k]), `格 ${c.index} 的 ${k} 是 ${c[k]}`);
    }
    assert.ok(c.imgW > 0 && c.imgH > 0);
  }
});

test("planSheets：paper 尺寸跟着枚举走", () => {
  const a4 = planSheets(imgs(1), { paper: "a4" });
  const a5 = planSheets(imgs(1), { paper: "a5" });
  assert.ok(a4.sheet.w > a5.sheet.w, "A4 应该比 A5 宽");
  assert.equal(a4.sheet.w, paperOf("a4")[2]);
});

/* ---------------- 文字 ---------------- */

test("captionFor：编号补到三位", () => {
  assert.equal(captionFor(0, "a.jpg", "index"), "001  a.jpg");
  assert.equal(captionFor(6, "b.jpg", "index"), "007  b.jpg");
  assert.equal(captionFor(99, "c.jpg", "index"), "100  c.jpg");
  // 超过 999 不再补（不能把编号截断）
  assert.equal(captionFor(999, "d.jpg", "indexOnly"), "1000");
});

test("captionFor：四种标签格式", () => {
  assert.equal(captionFor(0, "x.jpg", "indexOnly"), "001");
  assert.equal(captionFor(0, "x.jpg", "name"), "x.jpg");
  assert.equal(captionFor(0, "x.jpg", "none"), "");
  assert.equal(captionFor(0, "x.jpg", "index"), "001  x.jpg");
});

test("captionFor：没有文件名时只写编号", () => {
  assert.equal(captionFor(4, "", "index"), "005");
  assert.equal(captionFor(4, undefined, "index"), "005");
  assert.equal(captionFor(4, "   ", "index"), "005");
  assert.equal(captionFor(4, null, "name"), "");
});

test("planSheets：格子上的文字跟编号对得上", () => {
  const plan = planSheets(imgs(5), { cols: 3, label: "index" }, names(5));
  const texts = plan.pages.flat().map((c) => c.text);
  assert.deepEqual(texts, ["001  IMG_1000.jpg", "002  IMG_1001.jpg", "003  IMG_1002.jpg", "004  IMG_1003.jpg", "005  IMG_1004.jpg"]);
});

/* ---------------- 真正画一遍（假 context） ---------------- */

function fakeCtx() {
  const calls = { fillRect: [], strokeRect: [], fillText: [], drawImage: [], fonts: [] };
  return {
    calls,
    fillStyle: "",
    strokeStyle: "",
    lineWidth: 0,
    font: "",
    textAlign: "",
    textBaseline: "",
    save() {},
    restore() {},
    fillRect(x, y, w, h) {
      calls.fillRect.push([x, y, w, h]);
    },
    strokeRect(x, y, w, h) {
      calls.strokeRect.push([x, y, w, h]);
    },
    fillText(t, x, y) {
      calls.fillText.push([t, x, y]);
    },
    drawImage(...a) {
      calls.drawImage.push(a);
    },
    set font_(v) {},
  };
}

test("极端边距、栏数、行数和间距下，图片与文字均不超过纸张可用区", () => {
  for (const [paper] of PAPERS) for (const rows of [0, 1, 12]) for (const cols of [1, 4, 12]) {
    const opts = { paper, cols, rows, gutter: 20, margin: 40, caption: 20, fontSize: 16 };
    const { cell, pages, sheet } = planSheets(imgs(147), opts);
    assert.ok(cell.gutter >= 0 && cell.gutter <= opts.gutter);
    assert.ok(cell.printFontSize <= cell.capH);
    assert.equal(pages.flat().length, 147);
    for (const c of pages.flat()) {
      assert.ok(c.x + c.w <= sheet.w - 40 + 1e-8);
      assert.ok(c.captionY + c.captionH <= sheet.h - 40 + 1e-8);
    }
  }
});

test("极细图片至少画一像素，文字区为零时手填字号也不绘字", () => {
  const opts = { dpi: 72, caption: 0, fontSize: 12, frame: true };
  const plan = planSheets([{ width: 1, height: 2400 }, { width: 2400, height: 1 }], opts);
  const ctx = fakeCtx();
  paintSheet(ctx, plan.pages[0], plan, opts, {
    images: [1, 2], drawImage: (c, src, x, y, w, h) => c.drawImage(w, h),
  });
  assert.equal(ctx.calls.drawImage[0][0], 1);
  assert.equal(ctx.calls.drawImage[1][1], 1);
  assert.equal(ctx.calls.fillText.length, 0);
  assert.equal(ctx.calls.strokeRect.length, 0);
});

test("paintSheet：先铺底色，再画图，再写字", () => {
  const opts = { cols: 2, dpi: 100, caption: 6, frame: false };
  const plan = planSheets(imgs(3), opts, names(3));
  const ctx = fakeCtx();
  const sources = [1, 2, 3].map((i) => ({ id: i }));
  const draw = (c, src, x, y, w, h) => c.calls.drawImage.push([src.id, x, y, w, h]);
  const out = paintSheet(ctx, plan.pages[0], plan, opts, { images: sources, drawImage: draw });

  assert.equal(out.width, mmToPx(plan.sheet.w, 100));
  assert.equal(out.height, mmToPx(plan.sheet.h, 100));
  assert.equal(out.cells, 3);
  assert.equal(ctx.calls.fillRect.length, 1, "底色应该只铺一次");
  assert.equal(ctx.calls.fillRect[0][2], out.width, "底色宽度应该铺满");
  assert.equal(ctx.calls.drawImage.length, 3);
  assert.equal(ctx.calls.fillText.length, 3);
  assert.equal(ctx.calls.fillText[0][0], "001  IMG_1000.jpg");
});

test("paintSheet：frame 关掉就不描边", () => {
  const opts = { cols: 2, frame: false };
  const plan = planSheets(imgs(2), opts);
  const ctx = fakeCtx();
  paintSheet(ctx, plan.pages[0], plan, opts, { images: [1, 2], drawImage: () => {} });
  assert.equal(ctx.calls.strokeRect.length, 0);
  const opts2 = { cols: 2, frame: true };
  const plan2 = planSheets(imgs(2), opts2);
  const ctx2 = fakeCtx();
  paintSheet(ctx2, plan2.pages[0], plan2, opts2, { images: [1, 2], drawImage: () => {} });
  assert.equal(ctx2.calls.strokeRect.length, 2, "每格描一道边");
});

test("paintSheet：label 为 none 时不写字，但图照样画", () => {
  const opts = { cols: 2, label: "none" };
  const plan = planSheets(imgs(2), opts, names(2));
  const ctx = fakeCtx();
  const draw = (c, src, x, y, w, h) => c.calls.drawImage.push([src, x, y, w, h]);
  paintSheet(ctx, plan.pages[0], plan, opts, { images: [1, 2], drawImage: draw });
  assert.equal(ctx.calls.fillText.length, 0);
  assert.equal(ctx.calls.drawImage.length, 2);
});

test("paintSheet：字画在格子下方，不压在图区里", () => {
  const opts = { cols: 2, caption: 6, dpi: 100 };
  const plan = planSheets(imgs(1), opts, names(1));
  const ctx = fakeCtx();
  paintSheet(ctx, plan.pages[0], plan, opts, { images: [1], drawImage: () => {} });
  const c = plan.pages[0][0];
  const k = 100 / 25.4;
  const textY = ctx.calls.fillText[0][2];
  const imgBottom = (c.imgY + c.imgH) * k;
  assert.ok(textY >= imgBottom - 1e-6, `字在 ${textY}，图底在 ${imgBottom}，压上了`);
});

test("paintSheet：缺图（undefined）时跳过绘制但照样占格", () => {
  const opts = { cols: 2 };
  const plan = planSheets(imgs(3), opts, names(3));
  const ctx = fakeCtx();
  const draw = (c, src, x, y, w, h) => c.calls.drawImage.push([src, x, y, w, h]);
  const out = paintSheet(ctx, plan.pages[0], plan, opts, { images: [1], drawImage: draw });
  assert.equal(out.cells, 3, "格子数按版面算，跟有没有图无关");
  assert.equal(ctx.calls.drawImage.length, 1, "只有一张有图");
  assert.equal(ctx.calls.fillText.length, 3, "没图的格子也要写字");
});

/* ---------------- 辅助 ---------------- */

test("pageCount 跟 planSheets 算出来的一致", () => {
  for (const n of [0, 1, 5, 8, 9, 17, 40]) {
    const opts = { cols: 3, caption: 5 };
    assert.equal(pageCount(n, opts), planSheets(imgs(n), opts).pageCount, `n=${n} 页数不一致`);
  }
});

test("autoCols：宽图给少栏，竖图给多栏", () => {
  const wide = autoCols(imgs(8, 1600, 400), {});
  const tall = autoCols(imgs(8, 400, 1600), {});
  assert.ok(tall > wide, `竖图应该比宽图多栏：wide=${wide} tall=${tall}`);
  for (const v of [wide, tall]) assert.ok(v >= MIN_COLS && v <= MAX_COLS);
});

test("autoCols：空列表退回默认栏数", () => {
  assert.equal(autoCols([], { cols: 5 }), 5);
  assert.equal(autoCols(null, { cols: 5 }), 5);
});

test("autoCols 的结果用起来不会溢出纸张", () => {
  for (const [w, h] of [[1600, 400], [400, 1600], [1000, 1000], [3000, 200]]) {
    const cols = autoCols(imgs(4, w, h), {});
    const plan = planSheets(imgs(4, w, h), { cols });
    for (const c of plan.pages.flat()) {
      assert.ok(c.x + c.w <= plan.sheet.w + 1e-9, `${w}x${h} cols=${cols} 右边出纸`);
      assert.ok(c.y + c.h <= plan.sheet.h + 1e-9, `${w}x${h} cols=${cols} 下边出纸`);
    }
  }
});

/* ---------------- 跟既有代码对表 ---------------- */

test("stitch 一行 fillText 都没有 —— 这就是联系表存在的理由", async () => {
  const fs = await import("node:fs");
  const stitch = fs.readFileSync(new URL("../src/core/stitch.js", import.meta.url), "utf8");
  assert.ok(!stitch.includes("fillText"), "stitch 现在会写字了，联系表的定位说明要重写");
  const self = fs.readFileSync(new URL("../src/core/contactsheet.js", import.meta.url), "utf8");
  assert.ok(self.includes("fillText"), "联系表自己必须写字");
});

test("imposition 和 socialsize 不写文件名 —— 分工不重复", async () => {
  const fs = await import("node:fs");
  for (const f of ["imposition", "socialsize"]) {
    const src = fs.readFileSync(new URL(`../src/core/${f}.js`, import.meta.url), "utf8");
    assert.ok(!src.includes("fillText"), `${f} 开始写字了，跟联系表有重叠`);
  }
});
