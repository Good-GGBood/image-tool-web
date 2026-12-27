import test from "node:test";
import assert from "node:assert/strict";
import { DEFAULT, MIN_LEVELS, MAX_LEVELS, contourMap, isIdentity, normalize, rampAt } from "../src/core/contour.js";

function image(w, h, paint) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const p = (y * w + x) * 4;
      const v = paint(x, y);
      const [r, g, b, a] = Array.isArray(v) ? v : [v, v, v, 255];
      data[p] = r;
      data[p + 1] = g;
      data[p + 2] = b;
      data[p + 3] = a ?? 255;
    }
  }
  return data;
}

const at = (d, w, x, y) => {
  const p = (y * w + x) * 4;
  return [d[p], d[p + 1], d[p + 2], d[p + 3]];
};

const lumaOf = (px) => px[0] * 0.299 + px[1] * 0.587 + px[2] * 0.114;

/** 缓坡：从左到右 0 → 255 的均匀渐变，一圈一圈的等高线应该等间距 */
const ramp = (w = 120, h = 60) => image(w, h, (x) => Math.round((x / (w - 1)) * 255));

test("normalize 把越界值夹回来", () => {
  const o = normalize({ amount: 400, levels: 100, width: 99, tint: -5, shade: 300, smooth: -3 });
  assert.equal(o.amount, 100);
  assert.equal(o.levels, MAX_LEVELS);
  assert.equal(o.width, 4);
  assert.equal(o.tint, 0);
  assert.equal(o.shade, 100);
  assert.equal(o.smooth, 0);
});

test("normalize 对空值回落默认", () => {
  const o = normalize({ amount: null, levels: "", width: undefined, tint: null, shade: "", smooth: null });
  assert.deepEqual(o, DEFAULT);
});

test("normalize 不传参时等于默认", () => {
  assert.deepEqual(normalize(), { ...DEFAULT });
});

test("levels 不会掉到下限以下", () => {
  assert.equal(normalize({ levels: 1 }).levels, MIN_LEVELS);
  assert.equal(normalize({ levels: 0 }).levels, MIN_LEVELS);
});

test("强度 0 时一个字节都不改", () => {
  const d = ramp();
  const before = Uint8ClampedArray.from(d);
  const res = contourMap(d, 120, 60, { ...DEFAULT, amount: 0 });
  assert.deepEqual(Uint8ClampedArray.from(d), before);
  assert.equal(res.touched, 0);
});

test("isIdentity 只看强度", () => {
  assert.equal(isIdentity({ ...DEFAULT }), true);
  assert.equal(isIdentity({ ...DEFAULT, levels: 30, tint: 90 }), true);
  assert.equal(isIdentity({ ...DEFAULT, amount: 1 }), false);
  assert.equal(isIdentity({ ...DEFAULT, amount: 40 }), false);
});

test("均匀一块平地切不出任何线", () => {
  const d = image(60, 40, () => 128);
  const res = contourMap(d, 60, 40, { ...DEFAULT, amount: 100, levels: 10 });
  assert.equal(res.lines, 0);
  assert.equal(res.touched, 0);
});

test("渐变上切出的线条数与层数同量级", () => {
  const res = contourMap(ramp(), 120, 60, { ...DEFAULT, amount: 100, levels: 10, smooth: 0, tint: 0, shade: 0 });
  // 一条竖线穿过 60 行，10 层就是 9 条分界，线像素约 9 × 60
  assert.ok(res.lines > 0, `lines=${res.lines}`);
  assert.equal(res.levels, 10);
});

test("层数越多线越密", () => {
  const few = contourMap(ramp(), 120, 60, { ...DEFAULT, amount: 100, levels: 4, smooth: 0, tint: 0, shade: 0 });
  const many = contourMap(ramp(), 120, 60, { ...DEFAULT, amount: 100, levels: 30, smooth: 0, tint: 0, shade: 0 });
  assert.ok(many.lines > few.lines, `few=${few.lines} many=${many.lines}`);
});

test("线宽越大，被线改到的像素越多", () => {
  const thin = contourMap(ramp(), 120, 60, { ...DEFAULT, amount: 100, levels: 8, width: 1, smooth: 0, tint: 0, shade: 0 });
  const thick = contourMap(ramp(), 120, 60, { ...DEFAULT, amount: 100, levels: 8, width: 3, smooth: 0, tint: 0, shade: 0 });
  assert.ok(thick.touched > thin.touched, `thin=${thin.touched} thick=${thick.touched}`);
});

test("分层设色把暗处涂成蓝、亮处涂成白", () => {
  const d = ramp();
  contourMap(d, 120, 60, { ...DEFAULT, amount: 100, levels: 10, tint: 100, shade: 0, smooth: 0 });
  const left = at(d, 120, 1, 30);
  const right = at(d, 120, 118, 30);
  assert.ok(left[2] > left[0], `左边应该偏蓝，实得 ${left}`);
  assert.ok(right[0] > 230 && right[2] > 230, `右边应该接近白，实得 ${right}`);
});

test("设色浓度 0 时保留原色，只画线和阴影", () => {
  const d = ramp();
  const before = Uint8ClampedArray.from(d);
  contourMap(d, 120, 60, { ...DEFAULT, amount: 100, levels: 6, tint: 0, shade: 0, smooth: 0 });
  // 非线像素应当还是原来的灰
  const mid = at(d, 120, 30, 30);
  assert.equal(mid[0], before[(30 * 120 + 30) * 4]);
  assert.equal(mid[1], mid[0]);
  assert.equal(mid[2], mid[0]);
});

test("线是深墨：亮的层上线比周围暗", () => {
  const d = ramp();
  contourMap(d, 120, 60, { ...DEFAULT, amount: 100, levels: 6, tint: 0, shade: 0, smooth: 0 });
  let darkest = 255;
  for (let x = 0; x < 120; x++) darkest = Math.min(darkest, at(d, 120, x, 30)[0]);
  assert.ok(darkest < 120, `亮层上的线应该压暗，最暗处 ${darkest}`);
});

test("山体阴影让坡的一侧更亮、另一侧更暗", () => {
  // 左边坡向右上升，右边坡向右下降：同一个光源，两侧亮度关系应当相反
  const w = 120;
  const d = image(w, 40, (x) => Math.round(x < 60 ? (x / 59) * 200 + 20 : 220 - ((x - 60) / 59) * 200));
  contourMap(d, w, 40, { ...DEFAULT, amount: 100, levels: 0 + 6, tint: 0, shade: 100, smooth: 2 });
  const up = lumaOf(at(d, w, 40, 20));
  const down = lumaOf(at(d, w, 80, 20));
  assert.ok(up !== down, `两侧亮度应当不同：${up} vs ${down}`);
});

test("强度是比例：50 的效果落在 0 与 100 之间", () => {
  const base = ramp();
  const half = Uint8ClampedArray.from(base);
  const full = Uint8ClampedArray.from(base);
  contourMap(half, 120, 60, { ...DEFAULT, amount: 50, levels: 8, tint: 80, shade: 40, smooth: 0 });
  contourMap(full, 120, 60, { ...DEFAULT, amount: 100, levels: 8, tint: 80, shade: 40, smooth: 0 });
  const i = (30 * 120 + 60) * 4;
  const orig = base[i];
  const mid = Math.abs(half[i] - orig);
  const all = Math.abs(full[i] - orig);
  assert.ok(mid <= all + 1, `mid=${mid} all=${all}`);
});

test("透明像素原样保留", () => {
  const d = image(40, 20, (x) => (x < 20 ? [120, 140, 90, 0] : [120, 140, 90, 255]));
  contourMap(d, 40, 20, { ...DEFAULT, amount: 100, levels: 8, tint: 90, shade: 60, smooth: 0 });
  assert.equal(at(d, 40, 5, 10)[3], 0);
  assert.equal(at(d, 40, 10, 10)[3], 0);
});

test("alpha 通道不被改写", () => {
  const d = image(40, 20, (x, y) => [x * 6, y * 12, 90, 200]);
  contourMap(d, 40, 20, { ...DEFAULT, amount: 100, levels: 8, tint: 70, shade: 50 });
  for (let y = 0; y < 20; y++) {
    for (let x = 0; x < 40; x++) assert.equal(at(d, 40, x, y)[3], 200);
  }
});

test("两次跑出一样的结果", () => {
  const a = ramp();
  const b = ramp();
  const o = { ...DEFAULT, amount: 80, levels: 12, width: 2, tint: 60, shade: 45, smooth: 2 };
  const ra = contourMap(a, 120, 60, o);
  const rb = contourMap(b, 120, 60, o);
  assert.deepEqual(Uint8ClampedArray.from(a), Uint8ClampedArray.from(b));
  assert.equal(ra.lines, rb.lines);
  assert.equal(ra.touched, rb.touched);
});

test("空输入与 1×1 不崩", () => {
  assert.deepEqual(contourMap(new Uint8ClampedArray(0), 0, 0, DEFAULT), { touched: 0, lines: 0, levels: 12 });
  assert.deepEqual(contourMap(null, 3, 3, DEFAULT), { touched: 0, lines: 0, levels: 12 });
  const one = image(1, 1, () => 90);
  const res = contourMap(one, 1, 1, { ...DEFAULT, amount: 100 });
  assert.equal(res.lines, 0);
});

test("返回值带上线数与层数", () => {
  const res = contourMap(ramp(), 120, 60, { ...DEFAULT, amount: 100, levels: 9, smooth: 0 });
  assert.equal(res.levels, 9);
  assert.ok(res.lines > 0);
  assert.ok(res.touched > 0);
});

test("rampAt 两端与单调性", () => {
  const lo = rampAt(0);
  const hi = rampAt(1);
  assert.ok(lo[2] > lo[0], `低处应当偏蓝：${lo}`);
  assert.ok(hi[0] > 240 && hi[1] > 240, `高处应当接近白：${hi}`);
  const mid = rampAt(0.5);
  assert.ok(mid[0] > lo[0], "中途的红色分量应当高于最低处");
  assert.ok(mid[2] < lo[2], "中途的蓝色分量应当低于最低处");
});

test("rampAt 对越界输入夹取而不是抛错", () => {
  assert.deepEqual(rampAt(-3), rampAt(0));
  assert.deepEqual(rampAt(9), rampAt(1));
});

test("平滑越大，线越少（噪声被糊掉了）", () => {
  // 高频棋盘：不平滑会切出一地碎线
  const d = image(80, 80, (x, y) => ((x >> 1) + (y >> 1)) % 2 === 0 ? 60 : 200);
  const rough = contourMap(d, 80, 80, { ...DEFAULT, amount: 100, levels: 8, smooth: 0, tint: 0, shade: 0 });
  const flat = contourMap(d, 80, 80, { ...DEFAULT, amount: 100, levels: 8, smooth: 6, tint: 0, shade: 0 });
  assert.ok(flat.lines < rough.lines, `rough=${rough.lines} flat=${flat.lines}`);
});
