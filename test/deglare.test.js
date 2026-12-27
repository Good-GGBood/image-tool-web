import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT,
  MIN_RADIUS,
  MAX_RADIUS,
  BRIGHT_KNEE,
  VEIL_GAIN,
  BASE_SPAN,
  DETAIL_GAIN,
  normalize,
  isIdentity,
  radiusOf,
  glareMask,
  deglare,
} from "../src/core/deglare.js";

/** 造一张 w×h 图，cb(x,y) 返回 [r,g,b,a] */
function make(w, h, cb) {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const p = (y * w + x) * 4;
      const px = cb(x, y);
      d[p] = px[0];
      d[p + 1] = px[1];
      d[p + 2] = px[2];
      d[p + 3] = px[3] === undefined ? 255 : px[3];
    }
  }
  return d;
}

const at = (d, w, x, y, c = 0) => d[(y * w + x) * 4 + c];

test("normalize 夹值并回落空串", () => {
  const o = normalize({ strength: 300, threshold: 10, satTol: -5, radius: 999, restore: -20 });
  assert.equal(o.strength, 100);
  assert.equal(o.threshold, 120);
  assert.equal(o.satTol, 0);
  assert.equal(o.radius, MAX_RADIUS);
  assert.equal(o.restore, 0);
  const b = normalize({ strength: "", threshold: null, satTol: undefined, radius: "abc", restore: "" });
  assert.deepEqual(b, DEFAULT);
});

test("normalize 不传参也不炸", () => {
  assert.deepEqual(normalize(), DEFAULT);
  assert.deepEqual(normalize(null), DEFAULT);
});

test("isIdentity 只看强度", () => {
  assert.equal(isIdentity(DEFAULT), true);
  assert.equal(isIdentity(null), true);
  assert.equal(isIdentity({}), true);
  assert.equal(isIdentity({ strength: 0.001 }), true);
  assert.equal(isIdentity({ strength: 1 }), false);
  assert.equal(isIdentity({ strength: 100, threshold: 200 }), false);
});

test("radiusOf 单调递增、按短边算、有下限", () => {
  const a = radiusOf(10, 400, 300);
  const b = radiusOf(40, 400, 300);
  const c = radiusOf(100, 400, 300);
  assert.ok(a < b && b < c, `${a} ${b} ${c}`);
  assert.equal(radiusOf(40, 400, 300), radiusOf(40, 300, 400));
  assert.ok(radiusOf(MIN_RADIUS, 10, 10) >= 1);
  assert.equal(radiusOf(40, 400, 300), 40);
});

test("全灰图不动", () => {
  const d = make(60, 60, () => [128, 128, 128]);
  const before = Array.from(d);
  const r = deglare(d, 60, 60, { strength: 100 });
  assert.equal(r.covered, 0);
  assert.deepEqual(Array.from(d), before);
});

test("纯黑图不动", () => {
  const d = make(60, 60, () => [0, 0, 0]);
  const before = Array.from(d);
  const r = deglare(d, 60, 60, { strength: 100 });
  assert.equal(r.touched, false);
  assert.deepEqual(Array.from(d), before);
});

test("亮白区在暗底上被压暗", () => {
  // 暗底 40，中间一大块 230（够大，底色窗口才能看到外面的暗）
  const d = make(120, 120, (x, y) => (x > 35 && x < 85 && y > 35 && y < 85 ? [230, 230, 230] : [40, 40, 40]));
  const before = at(d, 120, 60, 60);
  deglare(d, 120, 120, { strength: 100, threshold: 150, restore: 0 });
  const after = at(d, 120, 60, 60);
  assert.ok(after < before - 20, `${before} → ${after}`);
});

test("亮而艳的色块不被碰", () => {
  const d = make(120, 120, (x, y) => (x > 35 && x < 85 && y > 35 && y < 85 ? [240, 60, 40] : [40, 40, 40]));
  const keep = [at(d, 120, 60, 60, 0), at(d, 120, 60, 60, 1), at(d, 120, 60, 60, 2)];
  const r = deglare(d, 120, 120, { strength: 100, threshold: 150, satTol: 18 });
  assert.deepEqual([at(d, 120, 60, 60, 0), at(d, 120, 60, 60, 1), at(d, 120, 60, 60, 2)], keep);
  assert.equal(r.covered, 0);
});

test("覆盖率随阈值升高而下降", () => {
  const mk = () => make(120, 120, (x, y) => (x > 30 && x < 90 && y > 30 && y < 90 ? [190, 190, 190] : [30, 30, 30]));
  const a = deglare(mk(), 120, 120, { strength: 100, threshold: 140 });
  const b = deglare(mk(), 120, 120, { strength: 100, threshold: 180 });
  assert.ok(a.covered > b.covered, `${a.covered} vs ${b.covered}`);
});

test("glareMask 是 0–1 且两条判据都要满足", () => {
  const d = make(4, 1, () => [0, 0, 0]);
  d.set([250, 250, 250, 255], 0);
  d.set([250, 20, 20, 255], 4);
  d.set([100, 100, 100, 255], 8);
  d.set([255, 255, 255, 255], 12);
  const m = glareMask(d, 4, 1, 150, 18);
  assert.ok(m[0] > 0.9, `亮灰该收: ${m[0]}`);
  assert.equal(m[1], 0, "亮而艳不收");
  assert.equal(m[2], 0, "暗的不收");
  assert.ok(m[3] > 0.99);
});

test("强度越大反光退得越多", () => {
  const mk = () => make(160, 120, (x, y) => (x > 40 && x < 120 && y > 30 && y < 90 ? [215, 215, 215] : [45, 45, 45]));
  const a = mk();
  const b = mk();
  deglare(a, 160, 120, { strength: 40, restore: 0 });
  deglare(b, 160, 120, { strength: 100, restore: 0 });
  assert.ok(at(b, 160, 80, 60) < at(a, 160, 80, 60), `${at(a, 160, 80, 60)} vs ${at(b, 160, 80, 60)}`);
});

test("质感越大细节越多", () => {
  // 低频区里带细纹：条纹振幅 12
  const mk = () =>
    make(160, 120, (x, y) => {
      const base = x > 40 && x < 120 && y > 30 && y < 90 ? 200 : 45;
      const v = base + (x % 2 === 0 ? 12 : -12);
      return [v, v, v];
    });
  const a = mk();
  const b = mk();
  deglare(a, 160, 120, { strength: 100, restore: 0 });
  deglare(b, 160, 120, { strength: 100, restore: 100 });
  const spread = (d) => Math.abs(at(d, 160, 80, 60) - at(d, 160, 81, 60));
  assert.ok(spread(b) > spread(a), `${spread(a)} vs ${spread(b)}`);
});

test("强度 0 恒等", () => {
  const d = make(60, 60, (x) => [200 + (x % 5), 200, 200]);
  const before = Array.from(d);
  const r = deglare(d, 60, 60, { strength: 0 });
  assert.equal(r.touched, false);
  assert.deepEqual(Array.from(d), before);
});

test("alpha 不被改", () => {
  const d = make(120, 120, (x, y) => (x > 30 && x < 90 && y > 30 && y < 90 ? [225, 225, 225, x < 60 ? 255 : 77] : [40, 40, 40, 255]));
  deglare(d, 120, 120, { strength: 100, restore: 0 });
  assert.equal(at(d, 120, 20, 20, 3), 255);
  assert.equal(at(d, 120, 80, 60, 3), 77);
});

test("透明像素不动", () => {
  const d = make(60, 60, () => [240, 240, 240, 0]);
  const before = Array.from(d);
  const r = deglare(d, 60, 60, { strength: 100 });
  assert.equal(r.touched, false);
  assert.deepEqual(Array.from(d), before);
});

test("同参数两次结果一致", () => {
  const mk = () => make(90, 90, (x, y) => [180 + ((x + y) % 40), 180, 178]);
  const a = mk();
  const b = mk();
  deglare(a, 90, 90, { strength: 70, radius: 30, restore: 0 });
  deglare(b, 90, 90, { strength: 70, radius: 30, restore: 0 });
  assert.deepEqual(Array.from(a), Array.from(b));
});

test("坏数据与 0×0 不崩", () => {
  assert.equal(deglare(new Uint8ClampedArray(0), 0, 0, { strength: 100 }).touched, false);
  assert.equal(deglare(new Uint8ClampedArray(4), 10, 10, { strength: 100 }).touched, false);
  const one = new Uint8ClampedArray([230, 230, 230, 255]);
  assert.doesNotThrow(() => deglare(one, 1, 1, { strength: 100 }));
});

test("合成图：反光被减掉后与原场景更接近", () => {
  // 场景：暗房间里的斜坡 + 一条门框；反光：右半边覆一层半透明白纱
  const w = 160;
  const h = 100;
  const scene = make(w, h, (x, y) => {
    const base = 40 + Math.round((x / w) * 120);
    const v = y > 44 && y < 54 ? base - 30 : base;
    return [v, v, v];
  });
  const composed = scene.slice(0);
  for (let y = 0; y < h; y++) {
    for (let x = 80; x < w; x++) {
      const p = (y * w + x) * 4;
      for (let c = 0; c < 3; c++) composed[p + c] = composed[p + c] * 0.35 + 215 * 0.65;
    }
  }
  const gap = (img) => {
    let s = 0;
    let n = 0;
    for (let y = 0; y < h; y++) {
      for (let x = 80; x < w; x++) {
        const p = (y * w + x) * 4;
        s += Math.abs(img[p] - scene[p]);
        n++;
      }
    }
    return s / n;
  };
  const before = gap(composed);
  deglare(composed, w, h, { strength: 100, threshold: 150, satTol: 24, radius: 40, restore: 0 });
  const after = gap(composed);
  assert.ok(after < before * 0.85, `处理后该明显更接近原场景：${before.toFixed(1)} → ${after.toFixed(1)}`);
});

test("遮罩糊平后区域边界没有硬缝", () => {
  const d = make(160, 80, (x) => (x > 40 && x < 120 ? [230, 230, 230] : [60, 60, 60]));
  deglare(d, 160, 80, { strength: 100, threshold: 150, radius: 60, restore: 0 });
  const jump = Math.abs(at(d, 160, 39, 40) - at(d, 160, 40, 40));
  assert.ok(jump < 70, `边界跳变 ${jump}`);
});

test("常量约定", () => {
  assert.equal(DEFAULT.strength, 0);
  assert.equal(DEFAULT.restore, 60);
  assert.ok(BRIGHT_KNEE > 0);
  assert.ok(VEIL_GAIN > 0 && VEIL_GAIN <= 1);
  assert.ok(BASE_SPAN >= 2, "底色窗口必须比低频窗口大得多，否则减数为 0");
  assert.ok(DETAIL_GAIN > 1);
  assert.ok(MIN_RADIUS < MAX_RADIUS);
});
