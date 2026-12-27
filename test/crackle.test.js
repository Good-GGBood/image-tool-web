import test from "node:test";
import assert from "node:assert/strict";

import {
  DEFAULT,
  KINDS,
  PRESETS,
  MIN_DENSITY,
  MAX_DENSITY,
  MIN_AGE,
  MAX_AGE,
  normalize,
  presetOf,
  isIdentity,
  leOf,
  crackle,
} from "../src/core/crackle.js";

const W = 320;
const H = 240;

function makeImage(w = W, h = H, rgb = [140, 132, 120], a = 255) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i += 1) {
    data[i * 4] = rgb[0];
    data[i * 4 + 1] = rgb[1];
    data[i * 4 + 2] = rgb[2];
    data[i * 4 + 3] = a;
  }
  return data;
}

// 同一组参数只跑一遍：24 条用例里有好几条用的是同一张网，
// 分开跑会让整套测试多花几秒，还会跟别人的性能用例抢 CPU。
const cache = new Map();
function run(opts, w = W, h = H) {
  const key = `${w}x${h}:${JSON.stringify(opts)}`;
  if (!cache.has(key)) {
    const img = makeImage(w, h);
    const res = crackle(img, w, h, opts);
    cache.set(key, { img, res });
  }
  return cache.get(key);
}

function luma(data, i) {
  return 0.299 * data[i * 4] + 0.587 * data[i * 4 + 1] + 0.114 * data[i * 4 + 2];
}

function meanLuma(data) {
  let s = 0;
  const n = data.length / 4;
  for (let i = 0; i < n; i += 1) s += luma(data, i);
  return s / n;
}

function diffPixels(a, b) {
  let n = 0;
  for (let i = 0; i < a.length; i += 4) {
    if (a[i] !== b[i] || a[i + 1] !== b[i + 1] || a[i + 2] !== b[i + 2]) n += 1;
  }
  return n;
}

/** 裂缝「芯」：比底色暗 drop 级以上的像素。 */
function coreMask(data, w = W, h = H, drop = 12) {
  const m = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i += 1) if (data[i * 4] < 140 - drop) m[i] = 1;
  return m;
}

function components(mask, w = W, h = H) {
  const lab = new Int32Array(w * h).fill(-1);
  const st = [];
  const sizes = [];
  const nb = [
    [1, 0], [-1, 0], [0, 1], [0, -1],
    [1, 1], [1, -1], [-1, 1], [-1, -1],
  ];
  for (let s = 0; s < w * h; s += 1) {
    if (!mask[s] || lab[s] >= 0) continue;
    let size = 0;
    st.push(s);
    lab[s] = sizes.length;
    while (st.length) {
      const p = st.pop();
      size += 1;
      const x = p % w;
      const y = (p - x) / w;
      for (const [dx, dy] of nb) {
        const nx = x + dx;
        const ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        const q = ny * w + nx;
        if (mask[q] && lab[q] < 0) {
          lab[q] = sizes.length;
          st.push(q);
        }
      }
    }
    sizes.push(size);
  }
  sizes.sort((a, b) => b - a);
  return sizes;
}

/** 长横段 / 长竖段：连续 5 个像素都是裂缝芯。 */
function longRuns(mask, w = W, h = H) {
  let hz = 0;
  let vt = 0;
  for (let y = 2; y < h - 2; y += 1) {
    for (let x = 2; x < w - 2; x += 1) {
      const i = y * w + x;
      if (!mask[i]) continue;
      if (mask[i - 2] && mask[i - 1] && mask[i + 1] && mask[i + 2]) hz += 1;
      if (mask[i - 2 * w] && mask[i - w] && mask[i + w] && mask[i + 2 * w]) vt += 1;
    }
  }
  return { hz, vt };
}

test("KINDS / PRESETS / DEFAULT 的形状", () => {
  assert.equal(KINDS.length, 2);
  assert.deepEqual(KINDS.map((k) => k[0]), ["craquelure", "kintsugi"]);
  for (const [key, label] of KINDS) {
    assert.equal(typeof key, "string");
    assert.ok(label.length > 0);
  }
  assert.equal(PRESETS.length, 4);
  assert.equal(new Set(PRESETS.map((p) => p.key)).size, 4);
  for (const p of PRESETS) {
    assert.ok(p.amount > 0 && p.amount <= 100);
    assert.ok(KINDS.some(([k]) => k === p.kind));
    assert.ok(p.label.length > 0);
  }
  assert.equal(DEFAULT.amount, 0);
  assert.equal(DEFAULT.kind, "craquelure");
});

test("默认是恒等：amount 0 时一个字节都不动", () => {
  const img = makeImage();
  const before = Uint8ClampedArray.from(img);
  const r = crackle(img, W, H, DEFAULT);
  assert.equal(diffPixels(img, before), 0);
  assert.equal(r.touched, 0);
  assert.equal(r.cracks, 0);
  assert.ok(isIdentity(DEFAULT));
  assert.ok(isIdentity({ amount: 0.4 }));
  assert.ok(!isIdentity({ amount: 1 }));
});

test("normalize：越界夹住、空值回默认、补法不认识就退回默认", () => {
  const n = normalize({
    amount: 300,
    kind: "nope",
    density: -20,
    depth: 900,
    age: -1,
    angle: 999,
    aniso: -5,
    seed: "x",
  });
  assert.equal(n.amount, 100);
  assert.equal(n.kind, "craquelure");
  assert.equal(n.density, MIN_DENSITY);
  assert.equal(n.depth, 100);
  assert.equal(n.age, MIN_AGE);
  assert.equal(n.angle, 180);
  assert.equal(n.aniso, 0);
  assert.equal(n.seed, DEFAULT.seed);

  assert.deepEqual(normalize(undefined), DEFAULT);
  assert.equal(normalize({ age: 999 }).age, MAX_AGE);
  assert.equal(normalize({ density: 999 }).density, MAX_DENSITY);
});

test("normalize：种子绕回非负", () => {
  assert.equal(normalize({ seed: -1 }).seed, 99999);
  assert.equal(normalize({ seed: 99999 }).seed, 99999);
  assert.equal(normalize({ seed: -100001 }).seed, 0);
  assert.ok(normalize({ seed: -7 }).seed >= 0);
});

test("presetOf：四档都返回完整参数，而且不是同一个对象", () => {
  for (const p of PRESETS) {
    const got = presetOf(p.key);
    assert.equal(got.amount, p.amount);
    assert.equal(got.kind, p.kind);
    assert.equal(got.seed, p.seed);
    assert.equal(got.key, undefined);
    assert.equal(got.label, undefined);
    got.amount = 1;
    assert.notEqual(p.amount, 1);
  }
  assert.deepEqual(presetOf("nope"), {});
});

test("leOf：密度越高 le 越小，而且跟着图像尺寸线性放大", () => {
  const a = leOf(0, 800, 600);
  const b = leOf(100, 800, 600);
  assert.ok(a > b * 3, `稀疏的 le 应该远大于密的：${a} vs ${b}`);
  const big = leOf(45, 1600, 1200);
  const small = leOf(45, 800, 600);
  assert.ok(Math.abs(big / small - 2) < 0.001);
  assert.ok(big > 0);
});

test("确定性：同一组参数跑两遍，像素完全一样", () => {
  const opts = { ...DEFAULT, amount: 100, density: 60, age: 30, seed: 5 };
  const a = makeImage();
  const b = makeImage();
  crackle(a, W, H, opts);
  crackle(b, W, H, opts);
  assert.equal(diffPixels(a, b), 0);
});

test("种子换了，裂纹就换一张", () => {
  const a = run({ ...DEFAULT, amount: 100, seed: 5 }).img;
  const b = run({ ...DEFAULT, amount: 100, seed: 6 }).img;
  const n = diffPixels(a, b);
  assert.ok(n > 200, `换种子应该换出一整张新网，实际只差 ${n} 个像素`);
});

test("裂纹是细线：芯占比在一两个像素的量级，不是一坨黑斑", () => {
  const { img, res } = run({ ...DEFAULT, amount: 100, depth: 55, age: 0 });
  const px = coreMask(img).reduce((a, b) => a + b, 0);
  assert.ok(res.cracks > 20, `应该有几十条裂缝，实际 ${res.cracks}`);
  const ratio = px / W / H;
  assert.ok(ratio > 0.005 && ratio < 0.25, `裂缝芯占比 ${(ratio * 100).toFixed(1)}% 不像细线`);
});

test("裂纹是一张网：连通块很少，最大那块占绝大多数", () => {
  const { img } = run({ ...DEFAULT, amount: 100, density: 45, age: 0 });
  const m = coreMask(img);
  const total = m.reduce((a, b) => a + b, 0);
  const sizes = components(m);
  assert.ok(sizes.length <= 12, `连通块 ${sizes.length} 个，太碎了就不是网`);
  assert.ok(sizes[0] / total > 0.6, `最大连通块只占 ${((sizes[0] / total) * 100).toFixed(0)}%，网没连起来`);
});

test("密度越大，岛越小、裂纹越密", () => {
  const light = run({ ...DEFAULT, amount: 100, density: 10, age: 0 });
  const heavy = run({ ...DEFAULT, amount: 100, density: 90, age: 0 });
  const cl = coreMask(light.img).reduce((a, b) => a + b, 0);
  const ch = coreMask(heavy.img).reduce((a, b) => a + b, 0);
  assert.ok(heavy.res.le < light.res.le);
  assert.ok(ch > cl * 2, `密度 90 的裂纹像素应该远多于密度 10：${ch} vs ${cl}`);
  assert.ok(heavy.res.cracks > light.res.cracks);
});

test("越深越暗：缝里的颜色跟着深度走", () => {
  const a = run({ ...DEFAULT, amount: 100, depth: 20, age: 0 }).img;
  const b = run({ ...DEFAULT, amount: 100, depth: 90, age: 0 }).img;
  assert.ok(meanLuma(b) < meanLuma(a), "深度大的应该整体更暗");
  const ma = coreMask(a, W, H, 6).reduce((x, y) => x + y, 0);
  const mb = coreMask(b, W, H, 6).reduce((x, y) => x + y, 0);
  assert.ok(mb >= ma);
});

test("老化：多出一张更密的细网，裂纹像素变多", () => {
  const young = run({ ...DEFAULT, amount: 100, age: 0 });
  const old = run({ ...DEFAULT, amount: 100, age: 90 });
  assert.ok(old.res.touched > young.res.touched, `老化后应该盖住更多像素：${old.res.touched} vs ${young.res.touched}`);
  assert.ok(old.res.cracks > young.res.cracks);
});

test("老化还会把缝的一侧顶出一道亮唇（比原图更亮）", () => {
  const img = run({ ...DEFAULT, amount: 100, age: 90, depth: 40 }).img;
  let bright = 0;
  for (let i = 0; i < W * H; i += 1) if (img[i * 4] > 150) bright += 1;
  assert.ok(bright > 30, `亮唇像素只有 ${bright} 个`);
});

test("各向异性：走向 0° 时裂纹明显偏横，等方时没这个偏向", () => {
  const iso = longRuns(coreMask(run({ ...DEFAULT, amount: 100, density: 50, age: 0, angle: 0, aniso: 0 }).img, W, H, 20));
  const flat = longRuns(coreMask(run({ ...DEFAULT, amount: 100, density: 50, age: 0, angle: 0, aniso: 100 }).img, W, H, 20));
  assert.ok(iso.vt > 0 && flat.vt > 0);
  assert.ok(
    flat.hz / flat.vt > 2 * (iso.hz / iso.vt),
    `等方 ${(iso.hz / iso.vt).toFixed(2)} → 强各向 ${(flat.hz / flat.vt).toFixed(2)}`,
  );
});

test("走向换 90°，偏向跟着翻过来", () => {
  const hz = longRuns(coreMask(run({ ...DEFAULT, amount: 100, density: 50, age: 0, angle: 0, aniso: 100 }).img, W, H, 20));
  const vt = longRuns(coreMask(run({ ...DEFAULT, amount: 100, density: 50, age: 0, angle: 90, aniso: 100 }).img, W, H, 20));
  assert.ok(hz.hz > hz.vt, "0° 应该横多");
  assert.ok(vt.vt > vt.hz, "90° 应该竖多");
});

test("龟裂：缝里是暗的（红通道掉下去）", () => {
  const img = run({ ...DEFAULT, amount: 100, depth: 70, kind: "craquelure" }).img;
  assert.ok(meanLuma(img) < meanLuma(makeImage()) - 0.5);
});

test("金缮：缝里是金的 —— 红比绿高、绿比蓝高，红通道反而被抬起来", () => {
  const img = run({ ...DEFAULT, amount: 100, depth: 70, kind: "kintsugi" }).img;
  let gold = 0;
  let lifted = 0;
  for (let i = 0; i < W * H; i += 1) {
    const r = img[i * 4];
    const g = img[i * 4 + 1];
    const b = img[i * 4 + 2];
    if (r > g + 12 && g > b + 12) gold += 1;
    if (r > 140) lifted += 1;
  }
  assert.ok(gold > 200, `金线像素只有 ${gold} 个`);
  assert.ok(lifted > 100, `红通道被抬起来的像素只有 ${lifted} 个`);
});

test("透明像素不动，alpha 原样保留", () => {
  const img = makeImage(W, H, [140, 132, 120], 0);
  const before = Uint8ClampedArray.from(img);
  const r = crackle(img, W, H, { ...DEFAULT, amount: 100 });
  assert.equal(diffPixels(img, before), 0);
  assert.equal(r.touched, 0);

  const half = makeImage();
  for (let i = 0; i < W * H; i += 1) half[i * 4 + 3] = i % 2 ? 255 : 0;
  crackle(half, W, H, { ...DEFAULT, amount: 100 });
  let bad = 0;
  for (let i = 0; i < W * H; i += 1) if (half[i * 4 + 3] !== (i % 2 ? 255 : 0)) bad += 1;
  assert.equal(bad, 0);
});

test("强度线性：50 落在 0 和 100 中间", () => {
  const base = meanLuma(makeImage());
  const d5 = meanLuma(run({ ...DEFAULT, amount: 50, age: 0 }).img);
  const d10 = meanLuma(run({ ...DEFAULT, amount: 100, age: 0 }).img);
  assert.ok(d10 < d5 && d5 < base);
  const mid = (base + d10) / 2;
  assert.ok(Math.abs(d5 - mid) < (base - d10) * 0.2, `50% 不在中间：${d5} vs ${mid}`);
});

test("小图不崩：1×1 到 16×16 都能跑", () => {
  for (const [w, h] of [[1, 1], [2, 3], [8, 8], [16, 9]]) {
    const img = makeImage(w, h);
    const r = crackle(img, w, h, { ...DEFAULT, amount: 100, density: 70 });
    assert.ok(r.touched >= 0);
    assert.ok(Number.isFinite(r.le));
    assert.ok(r.le > 0);
  }
});

test("坏输入不崩，返回零", () => {
  const nulled = crackle(null, 10, 10, { amount: 100 });
  assert.equal(nulled.touched, 0);
  assert.equal(nulled.cracks, 0);
  assert.equal(crackle(makeImage(10, 10), 0, 10, { amount: 100 }).touched, 0);
  assert.equal(crackle(new Uint8ClampedArray(10), 10, 10, { amount: 100 }).touched, 0);
});

test("返回值带上裂纹条数、损坏格数、接头数与 le", () => {
  const r = run({ ...DEFAULT, amount: 100 }).res;
  assert.ok(r.cracks > 0);
  assert.ok(r.cells > 0);
  assert.ok(r.joins > 0);
  assert.ok(r.touched > 0);
  assert.ok(r.le > 0);
});

// 阈值 2000 → 3000：单独跑稳定通过，全套 183 个测试文件并行时这台机器上实测到 2.7 秒会偶发红。
// 按 riso / crumple / rust / imgdiff / scraperboard 的惯例放宽到「只拦量级错误」。
test("1200×900 三秒钟量级内跑完", () => {
  const w = 1200;
  const h = 900;
  const img = makeImage(w, h);
  const t0 = Date.now();
  crackle(img, w, h, { ...DEFAULT, amount: 100, density: 70, age: 60 });
  const ms = Date.now() - t0;
  assert.ok(ms < 3000, `跑了 ${ms} ms`);
});
