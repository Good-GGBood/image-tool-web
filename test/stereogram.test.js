import test from "node:test";
import assert from "node:assert/strict";

import {
  DEFAULT,
  TILES,
  PRESETS,
  MIN_STRIPES,
  MAX_STRIPES,
  normalize,
  presetOf,
  isIdentity,
  stripeWidthOf,
  widthAt,
  columnMap,
  stereogram,
} from "../src/core/stereogram.js";

const W = 400;
const H = 120;

function mk(f, w = W, h = H) {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const j = (y * w + x) * 4;
      const v = f(x, y);
      d[j] = v;
      d[j + 1] = v;
      d[j + 2] = v;
      d[j + 3] = 255;
    }
  }
  return d;
}

const flat = (v = 128, w = W, h = H) => mk(() => v, w, h);
const stepImg = () => mk((x) => (x < W / 2 ? 0 : 255));
const gradImg = () => mk((x) => Math.round((255 * x) / (W - 1)));

/** 同一行里 (x, y) 与 (x + p, y) 相同的像素有多少对。 */
function periodicPairs(img, p, x0 = 0, x1 = W) {
  let same = 0;
  let diff = 0;
  for (let y = 0; y < H; y += 1) {
    for (let x = x0; x + p < x1; x += 1) {
      const a = (y * W + x) * 4;
      const b = (y * W + x + p) * 4;
      if (img[a] === img[b] && img[a + 1] === img[b + 1] && img[a + 2] === img[b + 2]) same += 1;
      else diff += 1;
    }
  }
  return { same, diff };
}

test("TILES / PRESETS / DEFAULT 的形状", () => {
  assert.deepEqual(TILES.map((k) => k[0]), ["dots", "photo"]);
  assert.equal(PRESETS.length, 4);
  assert.equal(new Set(PRESETS.map((p) => p.key)).size, 4);
  for (const p of PRESETS) assert.equal(p.amount, 100);
  assert.equal(DEFAULT.amount, 0);
  assert.equal(DEFAULT.tile, "dots");
});

test("默认是恒等：amount 0 时一个字节都不动", () => {
  const img = gradImg();
  const before = Uint8ClampedArray.from(img);
  const r = stereogram(img, W, H, DEFAULT);
  assert.equal(r.touched, 0);
  assert.deepEqual(Array.from(img), Array.from(before));
});

test("isIdentity 只看 amount", () => {
  assert.ok(isIdentity({}));
  assert.ok(isIdentity({ amount: 0 }));
  assert.ok(!isIdentity({ amount: 1 }));
});

test("normalize：越界夹住、空值回默认", () => {
  const n = normalize({ amount: 999, stripes: 1, depth: -3, tile: "x", dot: 99, invert: "yes", seed: -1 });
  assert.equal(n.amount, 100);
  assert.equal(n.stripes, MIN_STRIPES);
  assert.equal(n.depth, 0);
  assert.equal(n.tile, "dots");
  assert.equal(n.dot, 10);
  assert.equal(n.invert, false, "只认 true");
  assert.equal(n.seed, 0);
  assert.deepEqual(normalize(undefined), DEFAULT);
  assert.equal(normalize({ stripes: 999 }).stripes, MAX_STRIPES);
});

test("presetOf：四档都给完整参数，而且不是同一个对象", () => {
  for (const p of PRESETS) {
    const got = presetOf(p.key);
    assert.equal(got.stripes, p.stripes);
    assert.equal(got.key, undefined);
    got.stripes = 1;
    assert.notEqual(p.stripes, 1);
  }
  assert.deepEqual(presetOf("nope"), {});
});

test("条纹宽 = 画宽 / 条纹数，再小也有个底", () => {
  assert.equal(stripeWidthOf(400, 10), 40);
  assert.equal(stripeWidthOf(1200, 12), 100);
  assert.ok(stripeWidthOf(30, 24) >= 6, "再窄也得留 6 像素");
});

test("深度越大纹越窄，最多缩到 55%", () => {
  assert.equal(widthAt(0, 40), 40);
  assert.equal(widthAt(1, 40), 22, "40 × (1 − 0.45)");
  assert.ok(widthAt(0.5, 40) > widthAt(1, 40));
  assert.equal(widthAt(-5, 40), 40, "越界当 0");
  assert.equal(widthAt(9, 40), 22, "越界当 1");
});

test("全平的深度：图案坐标严格按条纹宽周期", () => {
  const depth = new Float32Array(W).fill(0);
  const map = columnMap(W, H, { ...DEFAULT, amount: 100 }, depth);
  assert.equal(map.stripe, 40);
  for (let x = 0; x + 40 < W; x += 1) {
    assert.equal(map.cols[x], map.cols[x + 40], `x=${x} 的相位该跟 x+40 一样`);
  }
});

test("图案坐标：每走一个像素前进 1/纹宽", () => {
  const depth = new Float32Array(W).fill(0.3);
  const map = columnMap(W, H, { ...DEFAULT, amount: 100 }, depth);
  const want = 1 / widthAt(0.3, 40);
  let worst = 0;
  for (let x = 0; x + 1 < W; x += 1) {
    let d = map.cols[x + 1] - map.cols[x];
    if (d < 0) d += 1;
    const err = Math.abs(d - want);
    if (err > worst) worst = err;
  }
  assert.ok(worst < 1e-6, `步进误差 ${worst}`);
});

test("图案坐标都在 0–1 之间", () => {
  const depth = new Float32Array(W);
  for (let x = 0; x < W; x += 1) depth[x] = (x % 7) / 6;
  const map = columnMap(W, H, { ...DEFAULT, amount: 100 }, depth);
  for (let x = 0; x < W; x += 1) {
    assert.ok(map.cols[x] >= 0 && map.cols[x] < 1, `x=${x} 的相位 ${map.cols[x]}`);
  }
});

test("深度台阶：两半各自按自己的周期重复", () => {
  const depth = new Float32Array(W);
  for (let x = 0; x < W / 2; x += 1) depth[x] = 1;
  const map = columnMap(W, H, { ...DEFAULT, amount: 100 }, depth);
  for (let x = 0; x + 22 < W / 2; x += 1) assert.equal(map.cols[x], map.cols[x + 22], `近处 x=${x}`);
  for (let x = W / 2; x + 40 < W; x += 1) assert.equal(map.cols[x], map.cols[x + 40], `远处 x=${x}`);
});

test("全平的地方：渲染出来严格按条纹宽周期", () => {
  const img = flat(128);
  const r = stereogram(img, W, H, { ...DEFAULT, amount: 100, depth: 0 });
  assert.equal(r.stripe, 40);
  assert.equal(r.periodMin, 40);
  const { same, diff } = periodicPairs(img, 40);
  assert.equal(diff, 0, `有 ${diff} 对像素没跟上周期`);
  assert.ok(same > 40000);
});

test("近的地方周期更短：台阶图的右半边仍严格周期", () => {
  const img = stepImg();
  const r = stereogram(img, W, H, { ...DEFAULT, amount: 100, depth: 100 });
  assert.equal(r.periodMin, 22, "黑的那半（近）纹宽 22");
  assert.equal(r.periodMax, 40, "白的那半（远）纹宽 40");
  const { diff } = periodicPairs(img, 40, W / 2, W);
  assert.equal(diff, 0, `远处那半有 ${diff} 对没跟上周期`);
});

test("深度不参与时（depth 0）整幅都是同一个周期", () => {
  const img = gradImg();
  const r = stereogram(img, W, H, { ...DEFAULT, amount: 100, depth: 0 });
  assert.equal(r.periodMin, 40);
  assert.equal(r.periodMax, 40);
});

test("渐变深度：周期在两端之间连续变化", () => {
  const img = gradImg();
  const r = stereogram(img, W, H, { ...DEFAULT, amount: 100, depth: 80 });
  assert.ok(r.periodMin < r.periodMax, `该有变化：${r.periodMin} ~ ${r.periodMax}`);
  assert.ok(r.periodMax <= 40.001 && r.periodMin >= 40 * 0.55 - 0.001, "都该在 22–40 之间");
});

test("反相：近远对调", () => {
  const base = stepImg();
  const a = Uint8ClampedArray.from(base);
  const b = Uint8ClampedArray.from(base);
  stereogram(a, W, H, { ...DEFAULT, amount: 100, depth: 100 });
  stereogram(b, W, H, { ...DEFAULT, amount: 100, depth: 100, invert: true });
  // 正相：黑的一半（近）周期 22，白的一半（远）周期 40
  assert.equal(periodicPairs(a, 22, 0, W / 2).diff, 0, "正相左半该是 22");
  assert.equal(periodicPairs(a, 40, W / 2, W).diff, 0, "正相右半该是 40");
  // 反相：左半变远 → 40，右半变近 → 22
  assert.equal(periodicPairs(b, 40, 0, W / 2).diff, 0, "反相左半该是 40");
  assert.equal(periodicPairs(b, 22, W / 2, W).diff, 0, "反相右半该是 22");
  let diff = 0;
  for (let i = 0; i < a.length; i += 4) if (a[i] !== b[i]) diff += 1;
  assert.ok(diff > 5000, `正反相只差 ${diff} 个像素`);
});

test("换图案：随机点和原图花纹出来的像素不一样", () => {
  const a = flat(128);
  const b = flat(128);
  stereogram(a, W, H, { ...DEFAULT, amount: 100, depth: 60, tile: "dots" });
  stereogram(b, W, H, { ...DEFAULT, amount: 100, depth: 60, tile: "photo" });
  let diff = 0;
  for (let i = 0; i < a.length; i += 4) if (a[i] !== b[i]) diff += 1;
  assert.ok(diff > 5000, `两种图案只差 ${diff} 个像素`);
});

test("同一个 seed 画出同一幅；换 seed 换一批点", () => {
  const a = flat(128);
  const b = flat(128);
  const c = flat(128);
  const o = { ...DEFAULT, amount: 100, depth: 60, seed: 4 };
  stereogram(a, W, H, o);
  stereogram(b, W, H, o);
  stereogram(c, W, H, { ...o, seed: 5 });
  assert.deepEqual(Array.from(a), Array.from(b));
  let diff = 0;
  for (let i = 0; i < a.length; i += 4) if (a[i] !== c[i]) diff += 1;
  assert.ok(diff > 5000, `换 seed 只差 ${diff} 个像素`);
});

test("强度一半：走到半路", () => {
  const img = flat(0);
  const before = Uint8ClampedArray.from(img);
  stereogram(img, W, H, { ...DEFAULT, amount: 50, depth: 60, seed: 3 });
  let mid = 0;
  let full = 0;
  const ref = flat(0);
  stereogram(ref, W, H, { ...DEFAULT, amount: 100, depth: 60, seed: 3 });
  for (let i = 0; i < img.length; i += 4) {
    if (Math.abs(img[i] - (before[i] + ref[i]) / 2) < 4) mid += 1;
    if (img[i] === ref[i]) full += 1;
  }
  assert.ok(mid > W * H * 0.9, `只有 ${mid} 个像素落在半路`);
  assert.ok(full < W * H * 0.5, "不该跟全强度一样");
});

test("透明像素不动", () => {
  const img = flat(90);
  for (let i = 0; i < W * H; i += 1) img[i * 4 + 3] = 0;
  const before = Uint8ClampedArray.from(img);
  const r = stereogram(img, W, H, { ...DEFAULT, amount: 100 });
  assert.deepEqual(Array.from(img), Array.from(before));
  assert.equal(r.touched, 0);
});

test("小图不崩", () => {
  for (const [w, h] of [[1, 1], [2, 2], [9, 5], [60, 40]]) {
    const img = flat(120, w, h);
    const r = stereogram(img, w, h, { ...DEFAULT, amount: 100 });
    assert.ok(r.stripes >= MIN_STRIPES);
    assert.ok(Number.isFinite(r.touched));
  }
});

test("坏输入不崩，返回零", () => {
  assert.equal(stereogram(null, 10, 10, { amount: 100 }).touched, 0);
  assert.equal(stereogram(flat(10, 10, 10), 0, 10, { amount: 100 }).touched, 0);
  assert.equal(stereogram(new Uint8ClampedArray(10), 10, 10, { amount: 100 }).touched, 0);
});

test("两次跑出来的像素完全一样", () => {
  const opts = { ...DEFAULT, amount: 100, stripes: 9, depth: 70 };
  const a = gradImg();
  const b = gradImg();
  stereogram(a, W, H, opts);
  stereogram(b, W, H, opts);
  assert.deepEqual(Array.from(a), Array.from(b));
});

test("1200×900 两秒钟量级内跑完", () => {
  const w = 1200;
  const h = 900;
  const img = mk((x, y) => Math.round(255 * (0.5 + 0.5 * Math.sin(x / 60) * Math.cos(y / 70))), w, h);
  const t0 = Date.now();
  const r = stereogram(img, w, h, { ...DEFAULT, amount: 100, stripes: 10, depth: 70 });
  const ms = Date.now() - t0;
  assert.ok(r.touched === w * h);
  assert.ok(ms < 2000, `立体画跑了 ${ms} ms`);
});
