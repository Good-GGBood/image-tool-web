import test from "node:test";
import assert from "node:assert/strict";

import {
  SIZES,
  PAPERS,
  MIN_DPI,
  MAX_DPI,
  MAX_GAP,
  MAX_MARGIN,
  DEFAULT,
  mmToPx,
  normalize,
  sizeOf,
  paperOf,
  photoPixels,
  sheetPixels,
  sheetLayout,
  coverRect,
} from "../src/core/idphoto.js";

test("一寸 25×35mm 在 300dpi 下是 295×413 像素", () => {
  const px = photoPixels({ size: "one", dpi: 300 });
  assert.equal(px.width, 295);
  assert.equal(px.height, 413);
});

test("同一尺寸在 600dpi 下正好是 300dpi 的两倍", () => {
  const a = photoPixels({ size: "two", dpi: 300 });
  const b = photoPixels({ size: "two", dpi: 600 });
  assert.ok(Math.abs(b.width - a.width * 2) <= 1, `${b.width} vs ${a.width * 2}`);
  assert.ok(Math.abs(b.height - a.height * 2) <= 1, `${b.height} vs ${a.height * 2}`);
});

test("毫米换像素按四舍五入，且永远至少 1 像素", () => {
  assert.equal(mmToPx(25.4, 300), 300);
  assert.equal(mmToPx(12.7, 300), 150);
  assert.equal(mmToPx(0, 300), 1);
  assert.equal(mmToPx(-5, 300), 1);
});

test("DPI 被夹在 150–600 之间，坏值回落默认", () => {
  assert.equal(normalize({ dpi: 5000 }).dpi, MAX_DPI);
  assert.equal(normalize({ dpi: 10 }).dpi, MIN_DPI);
  assert.equal(normalize({ dpi: "" }).dpi, DEFAULT.dpi);
  assert.equal(normalize({ dpi: null }).dpi, DEFAULT.dpi);
  assert.equal(normalize({ dpi: "abc" }).dpi, DEFAULT.dpi);
});

test("间距与页边距被夹在范围内，并保留一位小数", () => {
  assert.equal(normalize({ gap: 999 }).gap, MAX_GAP);
  assert.equal(normalize({ gap: -3 }).gap, 0);
  assert.equal(normalize({ gap: 2.34 }).gap, 2.3);
  assert.equal(normalize({ margin: 999 }).margin, MAX_MARGIN);
  assert.equal(normalize({ margin: -1 }).margin, 0);
});

test("未知尺寸与纸型都退回默认，不抛错", () => {
  const o = normalize({ size: "nope", paper: "nope" });
  assert.equal(o.size, DEFAULT.size);
  assert.equal(o.paper, DEFAULT.paper);
  assert.equal(normalize(null).size, DEFAULT.size);
  assert.ok(sizeOf({ size: "nope" }).w > 0);
  assert.ok(paperOf({ paper: "nope" }).h > 0);
});

test("所有尺寸表都合法：宽小于高、宽 20–40mm、高 30–60mm", () => {
  for (const s of SIZES) {
    assert.ok(s.w >= 20 && s.w <= 40, `${s.key} 宽 ${s.w}`);
    assert.ok(s.h >= 30 && s.h <= 60, `${s.key} 高 ${s.h}`);
    assert.ok(s.w < s.h, `${s.key} 该是竖的`);
  }
  for (const p of PAPERS) assert.ok(p.w < p.h, `${p.key} 相纸该是竖的`);
});

test("6 寸相纸按一寸 300dpi 排满：3 列 4 行共 12 张", () => {
  // 6 寸 102×152mm @300dpi = 1205×1795 像素；一寸 295×413、间距 24、页边 35
  // 横向 (1205-70+24)/(295+24) = 3.63 → 3 张；纵向 (1795-70+24)/(413+24) = 4.0 → 4 张
  const l = sheetLayout({ size: "one", paper: "six", dpi: 300, gap: 2, margin: 3 });
  assert.equal(l.perRow, 3);
  assert.equal(l.perCol, 4);
  assert.equal(l.count, 12);
  assert.equal(l.cells.length, 12);
});

test("紧挨着时不在照片之间留下单像素白线", () => {
  const l = sheetLayout({ gap: 0, margin: 0 });
  const [first, second] = l.cells;
  assert.equal(first.x + first.width, second.x);
  assert.equal(first.y + first.height, l.cells[l.perRow].y);
});

test("照片之间正好隔一个 gap，整块居中", () => {
  const l = sheetLayout({ size: "one", paper: "six", dpi: 300, gap: 2, margin: 3 });
  const gapPx = mmToPx(2, 300);
  const a = l.cells[0];
  const b = l.cells[1];
  assert.equal(b.x - (a.x + a.width), gapPx, "同排两张之间该隔着 gap");
  const below = l.cells[l.perRow];
  assert.equal(below.y - (a.y + a.height), gapPx, "上下两排之间该隔着 gap");
  const leftSpace = a.x;
  const rightSpace = l.width - (l.cells[l.perRow - 1].x + l.cells[l.perRow - 1].width);
  assert.ok(Math.abs(leftSpace - rightSpace) <= 1, `左右该居中：${leftSpace} vs ${rightSpace}`);
});

test("整块不会超出相纸（常规设置下）", () => {
  const l = sheetLayout({ size: "one", paper: "six", dpi: 300, gap: 2, margin: 3 });
  assert.equal(l.overflow, false);
  assert.ok(l.block.x >= 0);
  assert.ok(l.block.y >= 0);
  assert.ok(l.block.x + l.block.width <= l.width);
  assert.ok(l.block.y + l.block.height <= l.height);
});

test("间距越大能放的张数越少或持平，绝不增加", () => {
  const counts = [0, 4, 8].map((gap) => sheetLayout({ size: "one", paper: "six", dpi: 300, gap, margin: 3 }).count);
  assert.ok(counts[0] >= counts[1] && counts[1] >= counts[2], `张数该单调减：${counts}`);
});

test("二寸比一寸占地方，同纸能放的张数更少", () => {
  const one = sheetLayout({ size: "one", paper: "six", dpi: 300, gap: 2, margin: 3 }).count;
  const two = sheetLayout({ size: "two", paper: "six", dpi: 300, gap: 2, margin: 3 }).count;
  assert.ok(two < one, `二寸该更少：${two} vs ${one}`);
});

test("纸比照片小时也至少给一张，并标出超出纸面", () => {
  const l = sheetLayout({ size: "big1", paper: "five", dpi: 600, gap: 0, margin: 10 });
  assert.ok(l.count >= 1);
  if (l.photo.width > l.width || l.photo.height > l.height) assert.equal(l.overflow, true);
});

test("DPI 翻倍：像素尺寸翻倍，张数不变或略减（整数取整带来的边界）", () => {
  const a = sheetLayout({ size: "one", paper: "six", dpi: 300, gap: 2, margin: 3 });
  const b = sheetLayout({ size: "one", paper: "six", dpi: 600, gap: 2, margin: 3 });
  assert.ok(Math.abs(b.photo.width - a.photo.width * 2) <= 1);
  assert.ok(Math.abs(b.count - a.count) <= 1, `张数该基本不变：${b.count} vs ${a.count}`);
});

test("coverRect：源比目标更宽时裁左右，上下不动", () => {
  // 4000×2000 的源取 295×413（很瘦）→ 按高对齐，左右各裁一半
  const r = coverRect(4000, 2000, 295, 413);
  assert.equal(r.sy, 0);
  assert.equal(r.sh, 2000);
  assert.ok(r.sw < 4000);
  assert.ok(Math.abs(r.sx * 2 + r.sw - 4000) <= 1, "左右该均分");
  const ratio = r.sw / r.sh;
  assert.ok(Math.abs(ratio - 295 / 413) < 0.01, `比例该对上：${ratio}`);
});

test("coverRect：源比目标更窄时裁上下，左右不动", () => {
  const r = coverRect(1000, 3000, 300, 300, 50);
  assert.equal(r.sx, 0);
  assert.equal(r.sw, 1000);
  assert.ok(r.sh < 3000);
  assert.ok(Math.abs(r.sy * 2 + r.sh - 3000) <= 1, "上下该均分");
});

test("横向取景支持靠左、居中、靠右和非法值限制", () => {
  const left = anchorX => coverRect(500, 200, 100, 200, 50, anchorX).sx;
  assert.deepEqual([-1, 0, 25, 50, 100, 999].map(left), [0, 0, 100, 200, 400, 400]);
});

test("coverRect 的 anchor 决定竖向着眼点：0 贴上、100 贴下、50 居中", () => {
  const top = coverRect(1000, 3000, 300, 300, 0);
  const mid = coverRect(1000, 3000, 300, 300, 50);
  const bottom = coverRect(1000, 3000, 300, 300, 100);
  assert.equal(top.sy, 0);
  assert.equal(bottom.sy, 3000 - bottom.sh);
  assert.ok(top.sy < mid.sy && mid.sy < bottom.sy, `眼里该单调：${top.sy} ${mid.sy} ${bottom.sy}`);
});

test("coverRect 在比例已经对上时不裁", () => {
  const r = coverRect(590, 826, 295, 413);
  assert.equal(r.sx, 0);
  assert.equal(r.sy, 0);
  assert.equal(r.sw, 590);
  assert.equal(r.sh, 826);
});

test("coverRect 对零尺寸与坏值不崩", () => {
  const r = coverRect(0, 0, 0, 0);
  assert.ok(r.sw >= 1 && r.sh >= 1 && r.sx >= 0 && r.sy >= 0);
  const r2 = coverRect(null, undefined, "x", "");
  assert.ok(Number.isFinite(r2.sw) && Number.isFinite(r2.sh));
});

test("sheetLayout 对 null / 空对象 / 1×1 总给出可用结果", () => {
  for (const o of [null, {}, { dpi: 1, gap: 999, margin: 999 }]) {
    const l = sheetLayout(o);
    assert.ok(l.width >= 1 && l.height >= 1);
    assert.ok(l.count >= 1);
    assert.ok(l.cells.every((c) => Number.isFinite(c.x) && Number.isFinite(c.y)));
  }
});

test("两次调用逐字段一致", () => {
  const a = sheetLayout({ size: "two", paper: "five", dpi: 350, gap: 1.5, margin: 2 });
  const b = sheetLayout({ size: "two", paper: "five", dpi: 350, gap: 1.5, margin: 2 });
  assert.deepEqual(a, b);
});

test("参考线开关只影响显示，不影响排布", () => {
  const on = sheetLayout({ size: "one", guides: true });
  const off = sheetLayout({ size: "one", guides: false });
  assert.deepEqual(on.cells, off.cells);
});
