// 色域分布图：xy 色度、三角形判定、采样、覆盖比例。
//
// 判据（都能拿公开数值对账）：
//   1. sRGB 的三个顶点必须正好落在 (0.64,0.33) (0.30,0.60) (0.15,0.06)
//   2. Display P3 的绿必须更"纯"：(0.265,0.69)，所以它的三角形要包住 sRGB 的绿顶点
//   3. 白点在 (0.3127, 0.3290) 附近（D65）
//   4. 纯黑没有色度，返回 null，不计入统计
//   5. P3 的纯绿在 sRGB 三角形外 —— 这就是"超出色域"的样子
//   6. 性能：400×300 采样在 120 ms 内

import { test } from "node:test";
import assert from "node:assert/strict";

import { SPACES } from "../src/core/colorspace.js";
import {
  barycentric,
  insideTriangle,
  outsideAmount,
  plotMatrix,
  report,
  sample,
  triangleOf,
  verdictOf,
  worstText,
  xyOf,
} from "../src/core/gamutmap.js";

const close = (a, b, eps = 0.002) => Math.abs(a - b) < eps;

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

test("sRGB 的三个顶点就是规范里的色度坐标", () => {
  const [r, g, b] = triangleOf(SPACES.srgb);
  assert.ok(close(r[0], 0.64) && close(r[1], 0.33), `红 ${r}`);
  assert.ok(close(g[0], 0.3) && close(g[1], 0.6), `绿 ${g}`);
  assert.ok(close(b[0], 0.15) && close(b[1], 0.06), `蓝 ${b}`);
});

test("Display P3 的顶点也对，且绿更纯", () => {
  const [r, g, b] = triangleOf(SPACES.p3);
  assert.ok(close(r[0], 0.68) && close(r[1], 0.32), `红 ${r}`);
  assert.ok(close(g[0], 0.265) && close(g[1], 0.69), `绿 ${g}`);
  assert.ok(close(b[0], 0.15) && close(b[1], 0.06), `蓝 ${b}`);
  const s = triangleOf(SPACES.srgb);
  assert.ok(g[0] < s[1][0], "P3 绿应该比 sRGB 绿更靠左");
  assert.ok(g[1] > s[1][1], "P3 绿应该比 sRGB 绿更高");
});

test("纯白落在 D65 白点上", () => {
  const xy = xyOf(SPACES.srgb, 255, 255, 255);
  assert.ok(close(xy[0], 0.3127, 0.003), `x ${xy[0]}`);
  assert.ok(close(xy[1], 0.329, 0.003), `y ${xy[1]}`);
});

test("纯黑没有色度", () => {
  assert.equal(xyOf(SPACES.srgb, 0, 0, 0), null);
});

test("sRGB 的红绿蓝都在自己的三角形顶点上", () => {
  const [r, g, b] = triangleOf(SPACES.srgb);
  const pr = xyOf(SPACES.srgb, 255, 0, 0);
  const pg = xyOf(SPACES.srgb, 0, 255, 0);
  const pb = xyOf(SPACES.srgb, 0, 0, 255);
  assert.ok(close(pr[0], r[0]) && close(pr[1], r[1]));
  assert.ok(close(pg[0], g[0]) && close(pg[1], g[1]));
  assert.ok(close(pb[0], b[0]) && close(pb[1], b[1]));
});

test("重心坐标：顶点是 (1,0,0) 这类，重心是 (1/3,1/3,1/3)", () => {
  const tri = triangleOf(SPACES.srgb);
  const w0 = barycentric(tri, tri[0][0], tri[0][1]);
  assert.ok(close(w0[0], 1, 1e-9) && close(w0[1], 0, 1e-9));
  const cx = (tri[0][0] + tri[1][0] + tri[2][0]) / 3;
  const cy = (tri[0][1] + tri[1][1] + tri[2][1]) / 3;
  const wc = barycentric(tri, cx, cy);
  assert.ok(close(wc[0], 1 / 3, 1e-9) && close(wc[1], 1 / 3, 1e-9));
});

test("三角形判定：白点在 sRGB 内，P3 纯绿在 sRGB 外", () => {
  const tri = triangleOf(SPACES.srgb);
  assert.equal(insideTriangle(tri, 0.3127, 0.329), true);
  const p3green = xyOf(SPACES.p3, 0, 255, 0);
  assert.equal(insideTriangle(tri, p3green[0], p3green[1]), false, `P3 绿 ${p3green}`);
  assert.ok(outsideAmount(tri, p3green[0], p3green[1]) > 0.02, "出界量应该明显");
  // 反过来：sRGB 的绿在 P3 里
  const p3tri = triangleOf(SPACES.p3);
  const sgreen = xyOf(SPACES.srgb, 0, 255, 0);
  assert.equal(insideTriangle(p3tri, sgreen[0], sgreen[1]), true);
});

test("采样：纯色图只有一个点，计数等于采样数", () => {
  const s = sample(solid(200, 60, 40, 40, 40), 40, 40, { step: 1 });
  assert.equal(s.points.length, 1);
  assert.equal(s.points[0].count, 1600);
  assert.equal(s.pixels, 1600);
});

test("采样：透明像素不算，纯黑记进 skipped", () => {
  const data = new Uint8ClampedArray(4 * 4 * 4);
  // 前一半全透明，后一半纯黑不透明
  for (let p = 0; p < 16; p += 1) data[p * 4 + 3] = p < 8 ? 0 : 255;
  const s = sample(data, 4, 4, { step: 1 });
  assert.equal(s.pixels, 8);
  assert.equal(s.skipped, 8);
  assert.equal(s.points.length, 0);
});

test("报告：sRGB 图按 sRGB 判定，覆盖 100%", () => {
  const r = report(solid(180, 90, 60, 32, 32), 32, 32, { space: "srgb", ref: "srgb", step: 2 });
  assert.equal(r.outside, 0);
  assert.equal(r.coverage, 1);
  assert.equal(r.worst, null);
  assert.match(verdictOf(r), /全在 sRGB 里/);
  assert.match(worstText(r), /没有超界/);
});

test("报告：P3 的纯绿按 P3 解释时，在 sRGB 判定下超界", () => {
  // 同一个 8 位值 (0,255,0)：按 P3 解释是 P3 绿，按 sRGB 解释是 sRGB 绿
  const data = solid(0, 255, 0, 16, 16);
  const asP3 = report(data, 16, 16, { space: "p3", ref: "srgb", step: 2 });
  // 同是 (0,255,0) 这个 8 位值，按 sRGB 解释就是 sRGB 纯绿，落在顶点上，不超界
  const asSrgb = report(data, 16, 16, { space: "srgb", ref: "srgb", step: 2 });
  assert.equal(asP3.outside > 0, true, "P3 绿应该判为超界");
  assert.equal(asSrgb.outside, 0);
  assert.ok(asP3.worstAmount > 0.02);
  assert.match(worstText(asP3), /出界/);
  assert.match(verdictOf(asP3), /落在 sRGB 外面/);
});

test("报告：参考色域换成 P3 后，同一张 P3 图不再超界", () => {
  const data = solid(0, 255, 0, 16, 16);
  const r = report(data, 16, 16, { space: "p3", ref: "p3", step: 2 });
  assert.equal(r.outside, 0);
  assert.equal(r.coverage, 1);
});

test("结论里的百分比算的是「占多少」，不是「多少个点」", () => {
  // 这是第一版的 bug：r.outside 是点数量，直接乘 100 会打出 2000000%
  const r = { total: 1000, inside: 995, outside: 5, coverage: 0.995, space: "p3", ref: "srgb", worst: null };
  const text = verdictOf(r);
  assert.match(text, /0\.5%/);
  assert.ok(!/2000/.test(text), text);
});

test("结论分级：99% 以上说「基本看不出差别」", () => {
  const r = { total: 1000, inside: 995, outside: 5, coverage: 0.995, space: "p3", ref: "srgb", worst: null };
  assert.match(verdictOf(r), /基本看不出差别/);
  const r2 = { total: 1000, inside: 970, outside: 30, coverage: 0.97, space: "p3", ref: "srgb", worst: null };
  assert.match(verdictOf(r2), /深色饱和区/);
  const r3 = { total: 1000, inside: 800, outside: 200, coverage: 0.8, space: "p3", ref: "srgb", worst: null };
  assert.match(verdictOf(r3), /有损的/);
});

test("画图矩阵不做白点适配（否则三角形会歪）", () => {
  // plotMatrix 的三列相加应该等于该空间白点的 XYZ（D65），不是 D50
  const m = plotMatrix(SPACES.srgb);
  const sum = [0, 1, 2].map((i) => m[i][0] + m[i][1] + m[i][2]);
  assert.ok(close(sum[0], 0.95047, 0.002), `X ${sum[0]}`);
  assert.ok(close(sum[1], 1, 0.002), `Y ${sum[1]}`);
  assert.ok(close(sum[2], 1.08883, 0.002), `Z ${sum[2]}`);
});

test("空输入不抛", () => {
  const r = report(null, 0, 0);
  assert.equal(r.total, 0);
  assert.match(verdictOf(r), /没有可用像素/);
});

test("性能：400×300 采样与判定在 120 ms 内", () => {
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
  const r = report(data, w, h, { space: "srgb", ref: "p3" });
  const ms = performance.now() - t0;
  assert.ok(r.total > 1000, `采样点太少 ${r.total}`);
  assert.ok(ms < 120, `${ms.toFixed(0)}ms 太慢`);
});
