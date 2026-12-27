// 对比度体检：WCAG 对比度公式、分格统计、结论文字。
//
// 判据：
//   1. 公式要对：纯黑对纯白是 21:1，同色是 1:1，中灰（#767676）对白约 4.54:1（WCAG 的经典边界）
//   2. 亮度不是平均灰度：纯绿 0.7152、纯红 0.2126、纯蓝 0.0722
//   3. 白字看格子最亮的像素，黑字看最暗的 —— 最坏情况才是真实情况
//   4. 透明像素不算，空格子不算进统计
//   5. 分级边界要准：4.5 / 3 / 7

import { test } from "node:test";
import assert from "node:assert/strict";

import {
  AA_LARGE,
  AA_TEXT,
  AAA_TEXT,
  GRID_COLS,
  GRID_ROWS,
  analyze,
  cellSwatch,
  gradeOf,
  luminance,
  ratioOf,
  textRatio,
  verdictOf,
} from "../src/core/contrast.js";

/** 造一张纯色图 */
function solid(r, g, b, w = 8, h = 8, a = 255) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = r;
    data[i + 1] = g;
    data[i + 2] = b;
    data[i + 3] = a;
  }
  return data;
}

test("相对亮度：黑 0、白 1、绿比红亮三倍多", () => {
  assert.equal(luminance(0, 0, 0), 0);
  assert.ok(Math.abs(luminance(255, 255, 255) - 1) < 1e-6);
  assert.ok(Math.abs(luminance(0, 255, 0) - 0.7152) < 1e-3, `绿 ${luminance(0, 255, 0)}`);
  assert.ok(Math.abs(luminance(255, 0, 0) - 0.2126) < 1e-3, `红 ${luminance(255, 0, 0)}`);
  assert.ok(Math.abs(luminance(0, 0, 255) - 0.0722) < 1e-3, `蓝 ${luminance(0, 0, 255)}`);
});

test("对比度公式：黑白 21:1，同色 1:1，顺序无关", () => {
  assert.ok(Math.abs(ratioOf(0, 1) - 21) < 1e-6, `${ratioOf(0, 1)}`);
  assert.ok(Math.abs(ratioOf(1, 0) - 21) < 1e-6);
  assert.ok(Math.abs(ratioOf(0.3, 0.3) - 1) < 1e-9);
});

test("中灰 #767676 对白约 4.54:1（WCAG 的经典边界）", () => {
  const l = luminance(0x76, 0x76, 0x76);
  const r = textRatio(l, true);
  assert.ok(r > 4.5 && r < 4.6, `实际 ${r.toFixed(3)}`);
  assert.equal(gradeOf(r), "AA");
});

test("分级边界：4.5 / 3 / 7", () => {
  assert.equal(gradeOf(7), "AAA");
  assert.equal(gradeOf(6.99), "AA");
  assert.equal(gradeOf(4.5), "AA");
  assert.equal(gradeOf(4.49), "仅大字");
  assert.equal(gradeOf(AA_LARGE), "仅大字");
  assert.equal(gradeOf(2.99), "不合格");
  assert.equal(AA_TEXT, 4.5);
  assert.equal(AAA_TEXT, 7);
});

test("白字看最亮像素，黑字看最暗像素", () => {
  // 一张 8×8：左半黑、右半白，切 2 列 1 行
  const w = 8;
  const h = 8;
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const v = x < 4 ? 0 : 255;
      const i = (y * w + x) * 4;
      data[i] = v;
      data[i + 1] = v;
      data[i + 2] = v;
      data[i + 3] = 255;
    }
  }
  const r = analyze(data, w, h, { cols: 2, rows: 1 });
  assert.equal(r.cells.length, 2);
  const [dark, light] = r.cells;
  assert.equal(dark.pick, "white");
  assert.ok(Math.abs(dark.white - 21) < 1e-6);
  assert.equal(light.pick, "black");
  assert.ok(Math.abs(light.black - 21) < 1e-6);
  assert.equal(r.bestCell.grade, "AAA");
});

test("一格里既有黑又有白：白字与黑字都不合格，最坏情况说了算", () => {
  const w = 4;
  const h = 4;
  const data = new Uint8ClampedArray(w * h * 4);
  for (let p = 0; p < w * h; p += 1) {
    const v = p % 2 ? 0 : 255;
    const i = p * 4;
    data[i] = v;
    data[i + 1] = v;
    data[i + 2] = v;
    data[i + 3] = 255;
  }
  const r = analyze(data, w, h, { cols: 1, rows: 1 });
  const c = r.cells[0];
  assert.ok(Math.abs(c.white - 1) < 1e-6, `白字 ${c.white}`);
  assert.ok(Math.abs(c.black - 1) < 1e-6, `黑字 ${c.black}`);
  assert.equal(c.grade, "不合格");
  assert.match(verdictOf(r).join(""), /没有一块够放正文/);
});

test("透明像素不算：整张透明时没有可用格子", () => {
  const data = new Uint8ClampedArray(4 * 4 * 4);
  const r = analyze(data, 4, 4, { cols: 2, rows: 2 });
  assert.equal(r.pixels, 0);
  assert.equal(r.emptyCells, 4);
  assert.equal(r.bestCell, null);
  assert.match(verdictOf(r)[0], /没有可用像素/);
});

test("统计比例：干净的一半能放正文，花掉的一半不能", () => {
  // 8×4，切 4 列（每格 2px 宽）：左两格纯黑，右两格里黑白相间
  const w = 8;
  const h = 4;
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const v = x < 4 ? 0 : x % 2 ? 255 : 0;
      const i = (y * w + x) * 4;
      data[i] = v;
      data[i + 1] = v;
      data[i + 2] = v;
      data[i + 3] = 255;
    }
  }
  const r = analyze(data, w, h, { cols: 4, rows: 1 });
  assert.equal(r.white.passAA, 2, `passAA ${r.white.passAA}`);
  assert.equal(r.white.passLarge, 2);
  // 纯黑格与花格都放不了黑字：一个 1:1，一个被最暗像素拉死
  assert.equal(r.black.passAA, 0);
  const v = verdictOf(r);
  assert.ok(v.some((s) => s.includes("50%")), v.join(" | "));
  assert.ok(v.some((s) => s.includes("正文得避开")), v.join(" | "));
});

test("均匀底色总能放下一种颜色：最坏也是 4.58:1（白黑打平的那点）", () => {
  // 这是 WCAG 公式的一个性质：(L+0.05)/0.05 与 1.05/(L+0.05) 在 L≈0.175 处相等且约 4.58
  let worst = Infinity;
  for (let v = 0; v < 256; v += 1) {
    const l = luminance(v, v, v);
    worst = Math.min(worst, Math.max(textRatio(l, true), textRatio(l, false)));
  }
  assert.ok(worst > 4.5, `最坏情况 ${worst.toFixed(3)} 应该仍然过 AA`);
  assert.ok(worst < 4.7, `最坏情况 ${worst.toFixed(3)}`);
});

test("整张纯黑：白字 AAA，黑字不合格", () => {
  const r = analyze(solid(0, 0, 0), 8, 8, { cols: 2, rows: 2 });
  assert.equal(r.white.passAAA, 4);
  assert.equal(r.black.passAA, 0);
  const v = verdictOf(r).join("");
  assert.match(v, /整张图都够放正文/);
  assert.match(v, /偏暗/);
});

test("整张纯白：黑字 AAA，白字不合格", () => {
  const r = analyze(solid(255, 255, 255), 8, 8, { cols: 2, rows: 2 });
  assert.equal(r.black.passAAA, 4);
  assert.equal(r.white.passAA, 0);
  assert.match(verdictOf(r).join(""), /偏亮/);
});

test("默认网格 8×6", () => {
  const r = analyze(solid(128, 128, 128, 64, 48), 64, 48);
  assert.equal(r.cols, GRID_COLS);
  assert.equal(r.rows, GRID_ROWS);
  assert.equal(r.cells.length, 48);
});

test("格子数量被夹在 1..32", () => {
  const r = analyze(solid(10, 10, 10, 16, 16), 16, 16, { cols: 99, rows: 0 });
  assert.equal(r.cols, 32);
  assert.equal(r.rows, 1);
});

test("空格子的底色取中性灰，不炸", () => {
  assert.match(cellSwatch({ luminance: 0 }), /^#000000$/);
  assert.match(cellSwatch({ luminance: 1 }), /^#ffffff$/);
  assert.match(cellSwatch({ luminance: 0.5 }), /^#[0-9a-f]{6}$/);
});

test("空输入不抛", () => {
  const r = analyze(null, 0, 0);
  assert.equal(r.cells.length, 0);
  assert.equal(r.pixels, 0);
});

test("性能：400×300 分格统计在 60 ms 内", () => {
  const w = 400;
  const h = 300;
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = i & 255;
    data[i + 1] = (i >> 3) & 255;
    data[i + 2] = (i >> 5) & 255;
    data[i + 3] = 255;
  }
  const t0 = performance.now();
  const r = analyze(data, w, h);
  const ms = performance.now() - t0;
  assert.equal(r.pixels, w * h);
  assert.ok(ms < 60, `${ms.toFixed(0)}ms 太慢`);
});
