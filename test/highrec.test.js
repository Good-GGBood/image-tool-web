import test from "node:test";
import assert from "node:assert/strict";
import { highlightRecovery, normalize, isIdentity, radiusOf, gridOf, cellsOf, DEFAULT, MIN_CLIP } from "../src/core/highrec.js";

function image(w, h, paint) {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) paint(d, (y * w + x) * 4, x, y);
  }
  for (let i = 0; i < w * h; i++) d[i * 4 + 3] = 255;
  return d;
}
const at = (d, w, x, y) => [...d.slice((y * w + x) * 4, (y * w + x) * 4 + 3)];
const maxOf = (px) => Math.max(px[0], px[1], px[2]);

// 一张「撞顶的白斑 + 周围暖色」的图：中间 8×8 全 255，其余是 (200,120,60)
function scene(w = 40, h = 40) {
  return image(w, h, (d, p, x, y) => {
    const inside = x >= 16 && x < 24 && y >= 16 && y < 24;
    const v = inside ? [255, 255, 255] : [200, 120, 60];
    d[p] = v[0];
    d[p + 1] = v[1];
    d[p + 2] = v[2];
  });
}

test("normalize 夹值", () => {
  assert.deepEqual(normalize({ amount: 999, clipAt: 9999, radius: -5 }), { amount: 100, clipAt: 254, radius: 1 });
});

test("normalize 空值回落", () => {
  const o = normalize({ amount: "", clipAt: null });
  assert.equal(o.amount, 0);
  assert.equal(o.clipAt, DEFAULT.clipAt);
});

test("normalize 不传参", () => {
  assert.deepEqual(normalize(), DEFAULT);
});

test("isIdentity", () => {
  assert.equal(isIdentity(DEFAULT), true);
  assert.equal(isIdentity({ amount: 0.4 }), true);
  assert.equal(isIdentity({ amount: 1 }), false);
});

test("radiusOf 随图尺寸与扩散一起变大", () => {
  const a = radiusOf(50, 400, 300);
  const b = radiusOf(50, 1600, 1200);
  assert.ok(b > a);
  assert.ok(radiusOf(1, 400, 300) < radiusOf(100, 400, 300));
});

test("强度 0 一字不动，但仍报撞顶数", () => {
  const d = scene();
  const copy = d.slice();
  const res = highlightRecovery(d, 40, 40, { amount: 0 });
  assert.equal(res.touched, 0);
  assert.equal(res.clipped, 64);
  assert.deepEqual([...d], [...copy]);
});

test("撞顶的白斑被补上周围的暖色", () => {
  const d = scene();
  const res = highlightRecovery(d, 40, 40, { amount: 100, radius: 60 });
  assert.ok(res.touched > 0);
  const c = at(d, 40, 20, 20);
  // 参考色是 (200,120,60)，最大通道缩到 250：红仍最大，蓝最小
  assert.ok(c[0] > c[1]);
  assert.ok(c[1] > c[2]);
});

test("补色不改变「红最大」这个次序", () => {
  const d = scene();
  highlightRecovery(d, 40, 40, { amount: 100, radius: 60 });
  const c = at(d, 40, 20, 20);
  assert.ok(c[0] >= c[1] && c[1] >= c[2]);
});

test("周围是中性灰时不补", () => {
  const d = image(40, 40, (d2, p, x, y) => {
    const inside = x >= 16 && x < 24 && y >= 16 && y < 24;
    const v = inside ? 255 : 180;
    d2[p] = v;
    d2[p + 1] = v;
    d2[p + 2] = v;
  });
  const res = highlightRecovery(d, 40, 40, { amount: 100, radius: 60 });
  assert.equal(res.touched, 0);
});

test("没撞顶的图一个像素都不动", () => {
  const d = image(40, 40, (d2, p, x) => {
    d2[p] = 40 + x;
    d2[p + 1] = 90;
    d2[p + 2] = 120;
  });
  const copy = d.slice();
  const res = highlightRecovery(d, 40, 40, { amount: 100 });
  assert.equal(res.clipped, 0);
  assert.deepEqual([...d], [...copy]);
});

test("门限调低后更多像素算撞顶", () => {
  const d = image(30, 30, (d2, p) => {
    d2[p] = 240;
    d2[p + 1] = 238;
    d2[p + 2] = 235;
  });
  const hi = highlightRecovery(d.slice(), 30, 30, { amount: 0, clipAt: 254 });
  const lo = highlightRecovery(d.slice(), 30, 30, { amount: 0, clipAt: 235 });
  assert.ok(lo.clipped > hi.clipped);
});

test("门限越低补出来的亮度越低", () => {
  const a = scene();
  const b = scene();
  highlightRecovery(a, 40, 40, { amount: 100, radius: 60, clipAt: 250 });
  highlightRecovery(b, 40, 40, { amount: 100, radius: 60, clipAt: 236 });
  assert.ok(maxOf(at(a, 40, 20, 20)) > maxOf(at(b, 40, 20, 20)));
});

test("强度是比例", () => {
  const half = scene();
  const full = scene();
  highlightRecovery(half, 40, 40, { amount: 50, radius: 60 });
  highlightRecovery(full, 40, 40, { amount: 100, radius: 60 });
  const h = at(half, 40, 20, 20)[2];
  const f = at(full, 40, 20, 20)[2];
  assert.ok(f < h);
});

test("透明像素保留", () => {
  const d = scene();
  const p = (20 * 40 + 20) * 4;
  d[p + 3] = 0;
  highlightRecovery(d, 40, 40, { amount: 100, radius: 60 });
  assert.equal(d[p + 3], 0);
});

test("alpha 不被改", () => {
  const d = scene();
  highlightRecovery(d, 40, 40, { amount: 100, radius: 60 });
  for (let i = 0; i < 40 * 40; i++) assert.equal(d[i * 4 + 3], 255);
});

test("两次跑结果一致", () => {
  const a = scene();
  const b = scene();
  highlightRecovery(a, 40, 40, { amount: 70, radius: 40 });
  highlightRecovery(b, 40, 40, { amount: 70, radius: 40 });
  assert.deepEqual([...a], [...b]);
});

test("参考半径越大越平滑", () => {
  const small = scene();
  const big = scene();
  highlightRecovery(small, 40, 40, { amount: 100, radius: 20 });
  highlightRecovery(big, 40, 40, { amount: 100, radius: 100 });
  // 半径大时中心那块白斑拿到更多外围暖色，蓝通道被推得更高
  assert.ok(at(big, 40, 20, 20)[2] >= at(small, 40, 20, 20)[2]);
});

test("空输入与 1×1 不崩", () => {
  assert.equal(highlightRecovery(new Uint8ClampedArray(0), 0, 0, { amount: 100 }).touched, 0);
  const one = new Uint8ClampedArray([255, 255, 255, 255]);
  assert.doesNotThrow(() => highlightRecovery(one, 1, 1, { amount: 100 }));
});

test("返回值带 radius 与 clipped", () => {
  const res = highlightRecovery(scene(), 40, 40, { amount: 100, radius: 50 });
  assert.ok(res.radius > 0);
  assert.equal(res.clipped, 64);
  assert.ok(res.hint > 0);
});

test("MIN_CLIP 是 230", () => {
  assert.equal(MIN_CLIP, 230);
});

test("纯色撞顶图没有参考色，不补", () => {
  const d = image(20, 20, (d2, p) => {
    d2[p] = 255;
    d2[p + 1] = 255;
    d2[p + 2] = 255;
  });
  const res = highlightRecovery(d, 20, 20, { amount: 100, radius: 60 });
  assert.equal(res.touched, 0);
});

test("黑图不崩且不改", () => {
  const d = image(16, 16, () => {});
  const copy = d.slice();
  const res = highlightRecovery(d, 16, 16, { amount: 100 });
  assert.equal(res.clipped, 0);
  assert.deepEqual([...d], [...copy]);
});

test("大片撞顶区的正中间也能补上（不是只补一圈边）", () => {
  // 200×200 的图，中间 120×120 全白 —— 比任何参考窗口都大得多
  const d = image(200, 200, (d2, p, x, y) => {
    const inside = x >= 40 && x < 160 && y >= 40 && y < 160;
    const v = inside ? [255, 255, 255] : [190, 130, 70];
    d2[p] = v[0];
    d2[p + 1] = v[1];
    d2[p + 2] = v[2];
  });
  const res = highlightRecovery(d, 200, 200, { amount: 100, radius: 30 });
  assert.ok(res.touched > 120 * 120 * 0.9);
  const c = at(d, 200, 100, 100);
  assert.ok(c[0] > c[1] && c[1] > c[2], `正中间应当带上暖色，实际 ${c}`);
});

test("gridOf 与 cellsOf 都随参数单调", () => {
  assert.ok(gridOf(1600, 1200) > gridOf(400, 300));
  assert.ok(cellsOf(100) > cellsOf(1));
  assert.equal(cellsOf(1), 1);
});
