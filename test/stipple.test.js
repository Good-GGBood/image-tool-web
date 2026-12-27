import test from "node:test";
import assert from "node:assert/strict";

import {
  DEFAULT,
  INKS,
  PAPERS,
  PRESETS,
  MIN_SIZE,
  MAX_SIZE,
  normalize,
  presetOf,
  isIdentity,
  minDistanceOf,
  distanceFor,
  samplePoints,
  stipple,
} from "../src/core/stipple.js";

const W = 400;
const H = 300;

function flat(w = W, h = H, v = 128) {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i += 1) {
    d[i * 4] = v;
    d[i * 4 + 1] = v;
    d[i * 4 + 2] = v;
    d[i * 4 + 3] = 255;
  }
  return d;
}

/** 左黑右白的竖条。 */
function split(w = W, h = H) {
  const d = flat(w, h);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const v = x < w / 2 ? 18 : 236;
      const i = (y * w + x) * 4;
      d[i] = v;
      d[i + 1] = v;
      d[i + 2] = v;
    }
  }
  return d;
}

const lumOf = (d) => {
  const out = new Uint8Array(d.length / 4);
  for (let i = 0; i < out.length; i += 1) out[i] = (d[i * 4] * 77 + d[i * 4 + 1] * 151 + d[i * 4 + 2] * 28) >> 8;
  return out;
};

test("INKS / PAPERS / PRESETS / DEFAULT 的形状", () => {
  assert.deepEqual(INKS.map((k) => k[0]), ["mono", "color"]);
  assert.deepEqual(PAPERS.map((k) => k[0]), ["light", "dark", "none"]);
  assert.equal(PRESETS.length, 4);
  assert.equal(new Set(PRESETS.map((p) => p.key)).size, 4);
  for (const p of PRESETS) {
    assert.equal(p.amount, 100);
    assert.ok(p.size >= MIN_SIZE && p.size <= MAX_SIZE);
  }
  assert.equal(DEFAULT.amount, 0);
  assert.ok(DEFAULT.size > 0);
});

test("默认是恒等：amount 0 时一个字节都不动", () => {
  const img = split();
  const before = Uint8ClampedArray.from(img);
  const r = stipple(img, W, H, DEFAULT);
  assert.equal(r.dots, 0);
  assert.equal(r.touched, 0);
  assert.deepEqual(Array.from(img), Array.from(before));
});

test("isIdentity 只看 amount", () => {
  assert.ok(isIdentity({}));
  assert.ok(isIdentity({ amount: 0 }));
  assert.ok(!isIdentity({ amount: 1 }));
  assert.ok(!isIdentity({ amount: 100, size: 0 }));
});

test("normalize：越界夹住、空值回默认", () => {
  const n = normalize({ amount: 999, size: 999, tone: -5, ink: "x", paper: "y", dot: 0, seed: -7 });
  assert.equal(n.amount, 100);
  assert.equal(n.size, MAX_SIZE);
  assert.equal(n.tone, 0);
  assert.equal(n.ink, "mono");
  assert.equal(n.paper, "light");
  assert.equal(n.dot, 30);
  assert.equal(n.seed, 0);
  assert.deepEqual(normalize(undefined), DEFAULT);
  assert.equal(normalize({ size: 1 }).size, MIN_SIZE);
});

test("presetOf：四档都给完整参数，而且不是同一个对象", () => {
  for (const p of PRESETS) {
    const got = presetOf(p.key);
    assert.equal(got.size, p.size);
    assert.equal(got.key, undefined);
    got.size = 1;
    assert.notEqual(p.size, 1);
  }
  assert.deepEqual(presetOf("nope"), {});
});

test("最密处的间距按短边折算，跟分辨率无关", () => {
  const a = minDistanceOf(6, 600, 400);
  const b = minDistanceOf(6, 1200, 800);
  assert.ok(Math.abs(b / a - 2) < 0.02, `分辨率翻倍间距该翻倍：${a} → ${b}`);
  assert.ok(minDistanceOf(10, 600, 400) > minDistanceOf(4, 600, 400));
  assert.ok(minDistanceOf(MIN_SIZE, 10, 10) >= 1.2, "再小也得有个底");
});

test("亮度 → 间距：亮的稀、暗的密，tone 0 就一样密", () => {
  const base = 4;
  const dark = distanceFor(0, 100, base);
  const mid = distanceFor(128, 100, base);
  const bright = distanceFor(255, 100, base);
  assert.ok(dark < mid && mid < bright, `该单调递增：${dark} ${mid} ${bright}`);
  assert.ok(Math.abs(dark - base) < 1e-9, "最暗处就是最密处");
  assert.ok(Math.abs(bright - base * 2) < 1e-9, "最亮处稀一倍");
  const flatTone = distanceFor(0, 0, base);
  assert.ok(Math.abs(flatTone - distanceFor(255, 0, base)) < 1e-9, "tone 0 时疏密一样");
});

test("点不会扎堆：任意两点至少相隔两者中较小的那个半径", () => {
  const img = split(240, 180);
  const lay = samplePoints(240, 180, { ...DEFAULT, amount: 100, size: 6 }, lumOf(img));
  assert.ok(lay.count > 200, `点太少：${lay.count}`);
  let worst = Infinity;
  let bad = 0;
  for (let i = 0; i < lay.count; i += 1) {
    for (let j = i + 1; j < lay.count; j += 1) {
      const dx = lay.points[i * 3] - lay.points[j * 3];
      const dy = lay.points[i * 3 + 1] - lay.points[j * 3 + 1];
      const need = Math.min(lay.points[i * 3 + 2], lay.points[j * 3 + 2]);
      const ratio = Math.hypot(dx, dy) / need;
      if (ratio < worst) worst = ratio;
      if (ratio < 0.999) bad += 1;
    }
  }
  assert.equal(bad, 0, `有 ${bad} 对点太近，最小比值 ${worst}`);
  assert.ok(worst > 0.999 && worst < 1.05, `最小比值 ${worst} 该在 1 附近`);
});

test("点只在画面里", () => {
  const lay = samplePoints(W, H, { ...DEFAULT, amount: 100, size: 6 }, null);
  for (let i = 0; i < lay.count; i += 1) {
    const x = lay.points[i * 3];
    const y = lay.points[i * 3 + 1];
    assert.ok(x >= 0 && x < W, `x 越界：${x}`);
    assert.ok(y >= 0 && y < H, `y 越界：${y}`);
  }
});

test("暗处点多、亮处点稀", () => {
  const w = 300;
  const h = 200;
  const img = split(w, h);
  const lay = samplePoints(w, h, { ...DEFAULT, amount: 100, size: 5 }, lumOf(img));
  let left = 0;
  let right = 0;
  for (let i = 0; i < lay.count; i += 1) {
    if (lay.points[i * 3] < w / 2) left += 1;
    else right += 1;
  }
  assert.ok(left > right * 1.5, `暗半边 ${left} 点，亮半边 ${right} 点，暗的该明显多`);
});

test("tone 0 时疏密一样：左右点数接近", () => {
  const w = 300;
  const h = 200;
  const img = split(w, h);
  const lay = samplePoints(w, h, { ...DEFAULT, amount: 100, size: 5, tone: 0 }, lumOf(img));
  let left = 0;
  let right = 0;
  for (let i = 0; i < lay.count; i += 1) {
    if (lay.points[i * 3] < w / 2) left += 1;
    else right += 1;
  }
  const ratio = left / Math.max(1, right);
  assert.ok(ratio > 0.8 && ratio < 1.25, `tone 0 左右该差不多：${left} : ${right}`);
});

test("点的大小：暗处点更大", () => {
  const lay = samplePoints(W, H, { ...DEFAULT, amount: 100, size: 6 }, lumOf(split()));
  let darkSum = 0;
  let darkN = 0;
  let lightSum = 0;
  let lightN = 0;
  for (let i = 0; i < lay.count; i += 1) {
    const x = lay.points[i * 3];
    const r = lay.points[i * 3 + 2];
    if (x < W / 2) {
      darkSum += r;
      darkN += 1;
    } else {
      lightSum += r;
      lightN += 1;
    }
  }
  assert.ok(darkN > 0 && lightN > 0);
  assert.ok(darkSum / darkN < lightSum / lightN, "暗处的半径该更小（点更密）");
});

test("同一个 seed 撒出同一批点；换 seed 就换一批", () => {
  const a = samplePoints(W, H, { ...DEFAULT, amount: 100, size: 6, seed: 5 }, null);
  const b = samplePoints(W, H, { ...DEFAULT, amount: 100, size: 6, seed: 5 }, null);
  const c = samplePoints(W, H, { ...DEFAULT, amount: 100, size: 6, seed: 6 }, null);
  assert.deepEqual(Array.from(a.points), Array.from(b.points));
  const same = a.count === c.count && Array.from(a.points).every((v, i) => v === c.points[i]);
  assert.ok(!same, "换 seed 该是另一批点");
});

test("点数上限：点径拉到最小时不会失控", () => {
  const lay = samplePoints(600, 450, { ...DEFAULT, amount: 100, size: MIN_SIZE }, null);
  assert.ok(lay.count <= 40000, `点数 ${lay.count} 超了上限`);
  assert.equal(lay.capped, true, "这么小的点径该顶到上限");
  const loose = samplePoints(600, 450, { ...DEFAULT, amount: 100, size: MAX_SIZE }, null);
  assert.equal(loose.capped, false);
  assert.ok(loose.count < lay.count);
});

test("白纸：整幅铺白，墨点是深色", () => {
  const img = flat(W, H, 128);
  const r = stipple(img, W, H, { ...DEFAULT, amount: 100, paper: "light" });
  assert.ok(r.dots > 500);
  let paper = 0;
  let ink = 0;
  for (let i = 0; i < W * H; i += 1) {
    const v = img[i * 4];
    if (v > 235) paper += 1;
    else if (v < 60) ink += 1;
  }
  assert.ok(paper > W * H * 0.5, `白纸像素只有 ${paper}`);
  assert.ok(ink > 2000, `墨点像素只有 ${ink}`);
});

test("黑纸：底是黑的，点是白的", () => {
  const img = flat(W, H, 128);
  stipple(img, W, H, { ...DEFAULT, amount: 100, paper: "dark" });
  let paper = 0;
  let ink = 0;
  for (let i = 0; i < W * H; i += 1) {
    const v = img[i * 4];
    if (v < 40) paper += 1;
    else if (v > 200) ink += 1;
  }
  assert.ok(paper > W * H * 0.5, `黑底像素只有 ${paper}`);
  assert.ok(ink > 2000, `白点像素只有 ${ink}`);
});

test("透明底：不铺底，只留墨点", () => {
  const img = flat(W, H, 128);
  stipple(img, W, H, { ...DEFAULT, amount: 100, paper: "none" });
  let clear = 0;
  let ink = 0;
  for (let i = 0; i < W * H; i += 1) {
    if (img[i * 4 + 3] === 0) clear += 1;
    else if (img[i * 4] < 60) ink += 1;
  }
  assert.ok(ink > 2000, `墨点像素只有 ${ink}`);
  assert.ok(clear > W * H * 0.5, `透明像素只有 ${clear}`);
});

test("彩色墨：点取的是那一处的原色", () => {
  const w = 240;
  const h = 180;
  const img = flat(w, h, 0);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const i = (y * w + x) * 4;
      img[i] = 200;
      img[i + 1] = 40;
      img[i + 2] = 40;
      img[i + 3] = 255;
    }
  }
  stipple(img, w, h, { ...DEFAULT, amount: 100, ink: "color", paper: "light" });
  let reddish = 0;
  for (let i = 0; i < w * h; i += 1) {
    const j = i * 4;
    if (img[j] > 150 && img[j + 1] < 100) reddish += 1;
  }
  assert.ok(reddish > 500, `红色墨点像素只有 ${reddish}`);
});

test("强度一半：底和墨都只走一半", () => {
  const img = flat(120, 90, 0);
  for (let i = 0; i < 120 * 90; i += 1) {
    const j = i * 4;
    img[j] = 0;
    img[j + 1] = 0;
    img[j + 2] = 0;
    img[j + 3] = 255;
  }
  const before = Uint8ClampedArray.from(img);
  stipple(img, 120, 90, { ...DEFAULT, amount: 50, paper: "light", size: 10 });
  const corner = (before[0] + 250) / 2;
  assert.ok(Math.abs(img[0] - corner) < 6, `50% 该是半途：${img[0]} vs ${corner}`);
});

test("透明像素不动", () => {
  const img = flat(W, H, 90);
  for (let i = 0; i < W * H; i += 1) img[i * 4 + 3] = 0;
  const before = Uint8ClampedArray.from(img);
  const r = stipple(img, W, H, { ...DEFAULT, amount: 100 });
  assert.deepEqual(Array.from(img), Array.from(before));
  assert.equal(r.touched, 0);
});

test("小图不崩", () => {
  for (const [w, h] of [[1, 1], [2, 3], [5, 5], [16, 9]]) {
    const img = flat(w, h, 100);
    const r = stipple(img, w, h, { ...DEFAULT, amount: 100 });
    assert.ok(r.dots >= 1, `${w}×${h} 至少得有一个点`);
    assert.ok(Number.isFinite(r.touched));
  }
});

test("坏输入不崩，返回零", () => {
  assert.equal(stipple(null, 10, 10, { amount: 100 }).dots, 0);
  assert.equal(stipple(flat(10, 10), 0, 10, { amount: 100 }).dots, 0);
  assert.equal(stipple(new Uint8ClampedArray(10), 10, 10, { amount: 100 }).dots, 0);
});

test("两次跑出来的像素完全一样", () => {
  const opts = { ...DEFAULT, amount: 100, size: 5, seed: 3 };
  const a = split();
  const b = split();
  stipple(a, W, H, opts);
  stipple(b, W, H, opts);
  assert.deepEqual(Array.from(a), Array.from(b));
});

test("1200×900 两秒钟量级内跑完", () => {
  const w = 1200;
  const h = 900;
  const img = flat(w, h, 128);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const i = (y * w + x) * 4;
      const v = Math.round(255 * (0.5 + 0.5 * Math.sin(x / 40) * Math.cos(y / 50)));
      img[i] = v;
      img[i + 1] = v;
      img[i + 2] = v;
    }
  }
  const t0 = Date.now();
  const r = stipple(img, w, h, { ...DEFAULT, amount: 100, size: 6 });
  const ms = Date.now() - t0;
  assert.ok(r.dots > 3000, `点太少：${r.dots}`);
  assert.ok(ms < 2000, `点彩跑了 ${ms} ms`);
});
