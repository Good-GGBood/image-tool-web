import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT,
  AXES,
  normalize,
  isIdentity,
  thresholdOf,
  windowOf,
  maxGainOf,
  profileOf,
  refOf,
  lagOf,
  gainOf,
  detect,
  destripe,
} from "../src/core/destripe.js";

const W = 80;
const H = 60;

function image(w, h, fn) {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const v = fn(x, y);
      const p = (y * w + x) * 4;
      if (Array.isArray(v)) {
        d[p] = v[0];
        d[p + 1] = v[1];
        d[p + 2] = v[2];
        d[p + 3] = v.length > 3 ? v[3] : 255;
      } else {
        d[p] = v;
        d[p + 1] = v;
        d[p + 2] = v;
        d[p + 3] = 255;
      }
    }
  }
  return d;
}

const lumaAt = (d, w, x, y) => {
  const p = (y * w + x) * 4;
  return 0.299 * d[p] + 0.587 * d[p + 1] + 0.114 * d[p + 2];
};

/** 每 5 行有一条暗条纹（−18%）的均匀灰。 */
function striped(w, h, period = 5, dip = 0.82) {
  return image(w, h, (x, y) => {
    const on = y % period === 3;
    return Math.round(180 * (on ? dip : 1));
  });
}

const meanOf = (d, w, x0, y0, x1, y1) => {
  let s = 0;
  let n = 0;
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      s += lumaAt(d, w, x, y);
      n++;
    }
  }
  return s / n;
};

test("normalize 夹住越界值", () => {
  const o = normalize({ amount: 300, axis: "col", window: 999, threshold: -20, limit: 200 });
  assert.equal(o.amount, 100);
  assert.equal(o.axis, "col");
  assert.equal(o.window, 60);
  assert.equal(o.threshold, 0);
  assert.equal(o.limit, 60);
});

test("normalize 对空串与 null 回落到默认", () => {
  const o = normalize({ amount: "", axis: null, window: null, threshold: "", limit: undefined });
  assert.equal(o.amount, DEFAULT.amount);
  assert.equal(o.axis, "row");
  assert.equal(o.window, DEFAULT.window);
  assert.equal(o.threshold, DEFAULT.threshold);
  assert.equal(o.limit, DEFAULT.limit);
});

test("normalize 不传参等于默认", () => {
  assert.deepEqual(normalize(), normalize({}));
});

test("axis 只认 row 与 col，其它回落 row", () => {
  assert.equal(normalize({ axis: "diag" }).axis, "row");
  assert.equal(normalize({ axis: "row" }).axis, "row");
  assert.equal(normalize({ axis: "col" }).axis, "col");
});

test("isIdentity 只在强度 0 时为真", () => {
  assert.equal(isIdentity(), true);
  assert.equal(isIdentity(null), true);
  assert.equal(isIdentity({ amount: 0.4 }), true);
  assert.equal(isIdentity({ amount: 1 }), false);
});

test("thresholdOf 单调递增", () => {
  assert.ok(thresholdOf(0) < thresholdOf(50));
  assert.ok(thresholdOf(50) < thresholdOf(100));
  assert.ok(Math.abs(thresholdOf(0) - 0.002) < 1e-6);
});

test("windowOf 是按边长的百分比，至少 3", () => {
  assert.equal(windowOf(20, 1000), 200);
  assert.equal(windowOf(5, 10), 3);
  assert.ok(windowOf(60, 200) === 120);
});

test("maxGainOf 把 0–60 变成 0–0.6", () => {
  assert.equal(maxGainOf(0), 0);
  assert.equal(maxGainOf(60), 0.6);
  assert.ok(Math.abs(maxGainOf(30) - 0.3) < 1e-9);
});

test("profileOf 横向条纹时逐行取值", () => {
  const d = striped(W, H, 5, 0.82);
  const prof = profileOf(d, W, H, "row");
  assert.equal(prof.length, H);
  assert.ok(Math.abs(prof[2] - 180) < 2);
  assert.ok(prof[3] < 160);
});

test("profileOf 纵向条纹时逐列取值", () => {
  const d = image(W, H, (x) => (x % 6 === 2 ? 140 : 200));
  const prof = profileOf(d, W, H, "col");
  assert.equal(prof.length, W);
  assert.ok(prof[2] < 150);
  assert.ok(prof[3] > 190);
});

test("profileOf 跳过透明与死黑死白", () => {
  const d = image(4, 1, (x) => (x === 0 ? [0, 0, 0, 0] : x === 1 ? 255 : 128));
  const prof = profileOf(d, 4, 1, "col");
  assert.equal(prof[0], -1);
  assert.equal(prof[1], -1);
  assert.ok(Math.abs(prof[2] - 128) < 1);
});

test("refOf 认出单行暗纹，并忽略紧贴内容块的干净行", () => {
  const prof = new Float32Array(60).fill(180);
  prof[30] = 147; // 一条暗纹
  for (let i = 40; i < 60; i++) prof[i] = 120; // 一块暗内容
  const base = refOf(prof, 3);
  assert.ok(Math.abs(base[30] - 180) < 3, `条纹的基准该是纸的亮度，实得 ${base[30]}`);
  assert.equal(base[39], -1, "紧贴内容块的干净行两侧不在一个水平，放弃");
  assert.equal(base[50], -1, "内容块内部不比两边都偏，不算纹");
});

test("gainOf 给暗行补上增益，其余行保持 1", () => {
  const d = striped(W, H, 5, 0.82);
  const prof = profileOf(d, W, H, "row");
  const base = refOf(prof, 3);
  const gains = gainOf(prof, base, { amount: 100, window: 35, threshold: 15, limit: 20 });
  assert.equal(gains.length, H);
  assert.ok(gains[3] > 1.05);
  assert.ok(Math.abs(gains[2] - 1) < 0.001);
});

test("强度 0 时一个字节都不动", () => {
  const d = striped(W, H);
  const before = d.slice(0);
  const res = destripe(d, W, H, { amount: 0 });
  assert.equal(res.touched, 0);
  assert.deepEqual(Array.from(d), Array.from(before));
});

test("detect 量出条纹行数与最差偏差", () => {
  const d = striped(W, H, 5, 0.8);
  const res = detect(d, W, H, { amount: 100, window: 35, threshold: 15, limit: 20 });
  assert.ok(res.lines >= 8);
  assert.ok(res.worst > 0.1);
  assert.ok(res.window >= 3);
});

test("平坦图里没有条纹", () => {
  const d = image(W, H, () => 180);
  const res = destripe(d, W, H, { amount: 100, window: 35 });
  assert.equal(res.touched, 0);
  assert.equal(res.lines, 0);
});

test("横向条纹被拉平：条纹行与普通行的均值差缩小八成", () => {
  const d = striped(W, H, 5, 0.82);
  const gapBefore = meanOf(d, W, 0, 2, W - 1, 4) - meanOf(d, W, 0, 3, W - 1, 3);
  destripe(d, W, H, { amount: 100, window: 35, threshold: 15, limit: 20 });
  const gapAfter = Math.abs(meanOf(d, W, 0, 2, W - 1, 4) - meanOf(d, W, 0, 3, W - 1, 3));
  assert.ok(gapBefore > 20);
  assert.ok(gapAfter < gapBefore * 0.2);
});

test("纵向条纹也能修，且不碰横向", () => {
  // 条纹只暗一成半 —— 在默认的两成上限内，能整条拉回来
  const d = image(W, H, (x, y) => (x % 6 === 2 ? 170 : 200 + (y % 3)));
  destripe(d, W, H, { amount: 100, axis: "col", window: 35, threshold: 15, limit: 20 });
  const c2 = meanOf(d, W, 2, 0, 2, H - 1);
  const c1 = meanOf(d, W, 1, 0, 1, H - 1);
  assert.ok(Math.abs(c2 - c1) < 8);
});

test("横贯全幅的暗色内容行不被当成条纹抹掉", () => {
  // 一条 6 行高的深色横带（表格线、下划线）
  const d = image(W, H, (x, y) => (y >= 27 && y <= 32 ? 40 : 200));
  const before = meanOf(d, W, 0, 27, W - 1, 32);
  destripe(d, W, H, { amount: 100, window: 35, threshold: 15, limit: 20 });
  const after = meanOf(d, W, 0, 27, W - 1, 32);
  assert.ok(before < 50);
  assert.ok(after < 90); // 没被补成灰色
});

test("透明像素原样，alpha 不改", () => {
  const d = image(W, H, (x, y) => (y % 5 === 3 ? [150, 150, 150, 0] : [180, 180, 180, 255]));
  destripe(d, W, H, { amount: 100, window: 35 });
  for (let x = 0; x < W; x++) {
    const p = (3 * W + x) * 4;
    assert.equal(d[p], 150);
    assert.equal(d[p + 3], 0);
  }
  assert.equal(d[(0 * W + 0) * 4 + 3], 255);
});

test("强度是比例：半强度只补一半", () => {
  const full = striped(W, H, 5, 0.82);
  const half = full.slice(0);
  const before = Math.abs(180 - 0.82 * 180);
  destripe(full, W, H, { amount: 100, window: 35, threshold: 15, limit: 20 });
  destripe(half, W, H, { amount: 50, window: 35, threshold: 15, limit: 20 });
  const leftFull = Math.abs(lumaAt(full, W, 10, 3) - 180);
  const leftHalf = Math.abs(lumaAt(half, W, 10, 3) - 180);
  assert.ok(leftFull < leftHalf);
  assert.ok(leftHalf < before);
});

test("幅度上限挡住真内容，调大上限才敢动", () => {
  const tight = image(W, H, (x, y) => (y % 5 === 3 ? 90 : 200));
  const loose = tight.slice(0);
  destripe(tight, W, H, { amount: 100, window: 35, threshold: 15, limit: 10 });
  destripe(loose, W, H, { amount: 100, window: 35, threshold: 15, limit: 55 });
  assert.ok(lumaAt(loose, W, 10, 3) > lumaAt(tight, W, 10, 3) + 5);
});

test("同参数两次结果一致", () => {
  const a = striped(W, H, 4, 0.8);
  const b = a.slice(0);
  destripe(a, W, H, { amount: 80, window: 40 });
  destripe(b, W, H, { amount: 80, window: 40 });
  assert.deepEqual(Array.from(a), Array.from(b));
});

test("空图与 1×1 不崩", () => {
  assert.deepEqual(destripe(new Uint8ClampedArray(0), 0, 0, { amount: 100 }), {
    touched: 0,
    lines: 0,
    worst: 0,
  });
  assert.equal(destripe(new Uint8ClampedArray(4), 1, 1, { amount: 100 }).touched, 0);
  assert.equal(destripe(null, 10, 10, { amount: 100 }).touched, 0);
});

test("坏输入不抛", () => {
  assert.doesNotThrow(() => destripe(new Uint8ClampedArray(16), 2, 2, null));
  assert.doesNotThrow(() => detect(new Uint8ClampedArray(16), 2, 2, null));
  assert.doesNotThrow(() => normalize(undefined));
});

test("返回值带三个字段", () => {
  const res = destripe(striped(W, H), W, H, { amount: 100, window: 35 });
  assert.equal(typeof res.touched, "number");
  assert.equal(typeof res.lines, "number");
  assert.equal(typeof res.worst, "number");
});

test("AXES 常量自洽", () => {
  assert.deepEqual(AXES.map((a) => a[0]), ["row", "col"]);
  assert.equal(DEFAULT.amount, 0);
  assert.equal(DEFAULT.axis, "row");
});
