import test from "node:test";
import assert from "node:assert/strict";

import {
  DEFAULT,
  KINDS,
  PRESETS,
  MIN_LAYERS,
  MAX_LAYERS,
  MIN_LIGHT,
  MAX_LIGHT,
  normalize,
  presetOf,
  isIdentity,
  shadowLength,
  papercut,
} from "../src/core/papercut.js";

const W = 320;
const H = 240;

function flat(w = W, h = H, rgb = [40, 40, 40]) {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i += 1) {
    d[i * 4] = rgb[0];
    d[i * 4 + 1] = rgb[1];
    d[i * 4 + 2] = rgb[2];
    d[i * 4 + 3] = 255;
  }
  return d;
}

function gradient(w = W, h = H) {
  const d = flat(w, h);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const v = Math.round((255 * x) / (w - 1));
      const i = (y * w + x) * 4;
      d[i] = v;
      d[i + 1] = v;
      d[i + 2] = v;
    }
  }
  return d;
}

/** 暗底上一块亮方块：用来验「孤岛投影」和「同层无影」。 */
function island(w = W, h = H, bg = 40, fg = 230, box = [120, 80, 200, 160]) {
  const d = flat(w, h, [bg, bg, bg]);
  for (let y = box[1]; y < box[3]; y += 1) {
    for (let x = box[0]; x < box[2]; x += 1) {
      const i = (y * w + x) * 4;
      d[i] = fg;
      d[i + 1] = fg;
      d[i + 2] = fg;
    }
  }
  return d;
}

const px = (d, w, x, y) => d[(y * w + x) * 4];
const luma = (d, i) => 0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2];

function diffPixels(a, b) {
  let n = 0;
  for (let i = 0; i < a.length; i += 4) {
    if (a[i] !== b[i] || a[i + 1] !== b[i + 1] || a[i + 2] !== b[i + 2]) n += 1;
  }
  return n;
}

function distinctColors(d) {
  const set = new Set();
  for (let i = 0; i < d.length; i += 4) set.add((d[i] << 16) | (d[i + 1] << 8) | d[i + 2]);
  return set.size;
}

// 同一组参数只跑一遍：这组用例里有好几条读的是同一张结果
const cache = new Map();
function run(key, make, opts, w = W, h = H) {
  if (!cache.has(key)) {
    const img = make();
    const res = papercut(img, w, h, opts);
    cache.set(key, { img, res });
  }
  return cache.get(key);
}

const ISO = () => run("iso", () => island(), { ...DEFAULT, amount: 100, layers: 4, depth: 60, soft: 20, fiber: 0, light: 315 });
const ISO135 = () => run("iso135", () => island(), { ...DEFAULT, amount: 100, layers: 4, depth: 60, soft: 20, fiber: 0, light: 135 });

test("KINDS / PRESETS / DEFAULT 的形状", () => {
  assert.equal(KINDS.length, 2);
  assert.deepEqual(KINDS.map((k) => k[0]), ["color", "white"]);
  assert.equal(PRESETS.length, 4);
  assert.equal(new Set(PRESETS.map((p) => p.key)).size, 4);
  for (const p of PRESETS) {
    assert.ok(p.amount > 0 && p.amount <= 100);
    assert.ok(KINDS.some(([k]) => k === p.kind));
    assert.ok(p.layers >= MIN_LAYERS && p.layers <= MAX_LAYERS);
  }
  assert.equal(DEFAULT.amount, 0);
  assert.equal(DEFAULT.kind, "color");
});

test("默认是恒等：amount 0 时一个字节都不动", () => {
  const img = gradient();
  const before = Uint8ClampedArray.from(img);
  const r = papercut(img, W, H, DEFAULT);
  assert.equal(diffPixels(img, before), 0);
  assert.equal(r.touched, 0);
  assert.ok(isIdentity(DEFAULT));
  assert.ok(isIdentity({ amount: 0.4 }));
  assert.ok(!isIdentity({ amount: 1 }));
});

test("normalize：越界夹住、空值回默认", () => {
  const n = normalize({ amount: 999, kind: "nope", layers: 99, depth: -5, light: 999, soft: 300, fiber: -1, seed: "x" });
  assert.equal(n.amount, 100);
  assert.equal(n.kind, "color");
  assert.equal(n.layers, MAX_LAYERS);
  assert.equal(n.depth, 0);
  assert.equal(n.light, MAX_LIGHT);
  assert.equal(n.soft, 100);
  assert.equal(n.fiber, 0);
  assert.equal(n.seed, DEFAULT.seed);
  assert.deepEqual(normalize(undefined), DEFAULT);
  assert.equal(normalize({ layers: 1 }).layers, MIN_LAYERS);
  assert.equal(normalize({ light: -30 }).light, MIN_LIGHT);
});

test("normalize：种子绕回非负", () => {
  assert.equal(normalize({ seed: -1 }).seed, 99999);
  assert.equal(normalize({ seed: -100001 }).seed, 0);
  assert.ok(normalize({ seed: -7 }).seed >= 0);
});

test("presetOf：四档都给完整参数，而且不是同一个对象", () => {
  for (const p of PRESETS) {
    const got = presetOf(p.key);
    assert.equal(got.amount, p.amount);
    assert.equal(got.layers, p.layers);
    assert.equal(got.key, undefined);
    got.amount = 1;
    assert.notEqual(p.amount, 1);
  }
  assert.deepEqual(presetOf("nope"), {});
});

test("确定性：同一组参数跑两遍，像素完全一样", () => {
  const opts = { ...DEFAULT, amount: 100, layers: 5, depth: 50, fiber: 40, seed: 9 };
  const a = gradient();
  const b = gradient();
  papercut(a, W, H, opts);
  papercut(b, W, H, opts);
  assert.equal(diffPixels(a, b), 0);
});

test("每层是一张平色的纸：渐变进去，出来只剩几种颜色", () => {
  const { img, res } = run("grad5", () => gradient(), { ...DEFAULT, amount: 100, layers: 5, depth: 45, fiber: 0 });
  const n = distinctColors(img);
  assert.equal(res.sheets, 5);
  assert.ok(n > 1 && n <= 5 * 4, `5 层应该只有个位数的颜色，实际 ${n} 种`);
});

test("层数越多，纸越薄、色阶越细", () => {
  const a = run("grad3", () => gradient(), { ...DEFAULT, amount: 100, layers: 3, depth: 45, fiber: 0 });
  const b = run("grad8", () => gradient(), { ...DEFAULT, amount: 100, layers: 8, depth: 45, fiber: 0 });
  assert.equal(a.res.sheets, 3);
  assert.equal(b.res.sheets, 8);
  assert.ok(distinctColors(b.img) > distinctColors(a.img));
});

test("同层内部没有影子：一张纸不会投到自己身上", () => {
  const { img } = ISO();
  let darkened = 0;
  for (let y = 82; y < 158; y += 1) {
    for (let x = 122; x < 198; x += 1) {
      if (px(img, W, x, y) < 225) darkened += 1;
    }
  }
  assert.equal(darkened, 0, `亮纸内部有 ${darkened} 个像素被压暗了`);
});

test("影子只落在更低的那层上：暗底会被压暗，亮纸不会被压暗", () => {
  const { img } = ISO();
  let shadowPixels = 0;
  for (let y = 0; y < H; y += 1) {
    for (let x = 0; x < W; x += 1) {
      if (px(img, W, x, y) < 30) shadowPixels += 1;
    }
  }
  assert.ok(shadowPixels > 200, `影子里只有 ${shadowPixels} 个像素`);
});

test("影子跟着光走：光在左上，影子落在右和下", () => {
  const { img } = ISO();
  let right = 0;
  let left = 0;
  let below = 0;
  let above = 0;
  for (let y = 90; y < 150; y += 1) {
    if (px(img, W, 201, y) < 30) right += 1;
    if (px(img, W, 118, y) < 30) left += 1;
  }
  for (let x = 130; x < 190; x += 1) {
    if (px(img, W, x, 161) < 30) below += 1;
    if (px(img, W, x, 78) < 30) above += 1;
  }
  assert.ok(right > 40 && below > 40, `右侧 ${right} / 下侧 ${below} 应该有影子`);
  assert.equal(left, 0, "左侧不该有影子");
  assert.equal(above, 0, "上侧不该有影子");
});

test("换光向，影子翻到另一侧", () => {
  const { img } = ISO135();
  let right = 0;
  let left = 0;
  let below = 0;
  let above = 0;
  for (let y = 90; y < 150; y += 1) {
    if (px(img, W, 201, y) < 30) right += 1;
    if (px(img, W, 118, y) < 30) left += 1;
  }
  for (let x = 130; x < 190; x += 1) {
    if (px(img, W, x, 161) < 30) below += 1;
    if (px(img, W, x, 78) < 30) above += 1;
  }
  assert.ok(left > 40 && above > 40, `光在右下时影子应该在左上：左 ${left} / 上 ${above}`);
  assert.equal(right, 0);
  assert.equal(below, 0);
});

test("层越厚影子越长：影子像素跟着深度涨", () => {
  const a = run("d10", () => island(), { ...DEFAULT, amount: 100, layers: 4, depth: 10, soft: 20, fiber: 0 });
  const b = run("d100", () => island(), { ...DEFAULT, amount: 100, layers: 4, depth: 100, soft: 20, fiber: 0 });
  assert.ok(b.res.shadowed > a.res.shadowed * 2, `${a.res.shadowed} → ${b.res.shadowed}`);
  assert.ok(shadowLength(100, W, H) > shadowLength(10, W, H));
});

test("孤岛也投影：一块亮纸贴在大块暗纸上，四周背光侧有影子", () => {
  const { img, res } = run("islandSmall", () => island(160, 120, 40, 230, [60, 40, 100, 80]), { ...DEFAULT, amount: 100, layers: 3, depth: 70, soft: 20, fiber: 0, light: 315 }, 160, 120);
  let ring = 0;
  for (let y = 40; y < 80; y += 1) if (px(img, 160, 101, y) < 30) ring += 1;
  for (let x = 60; x < 100; x += 1) if (px(img, 160, x, 81) < 30) ring += 1;
  assert.ok(ring > 50, `孤岛的背光侧只找到 ${ring} 个影子像素`);
  assert.ok(res.shadowed > 0);
});

test("切口有厚度：迎光一侧比纸面亮，背光一侧比纸面暗", () => {
  const { img, res } = ISO();
  const sheet = px(img, W, 150, 120);
  let lit = 0;
  let dark = 0;
  for (let y = 82; y < 158; y += 1) if (px(img, W, 120, y) > sheet + 2) lit += 1;
  for (let y = 82; y < 158; y += 1) if (px(img, W, 199, y) < sheet - 2) dark += 1;
  assert.ok(lit > 40, `迎光切口只有 ${lit} 个亮像素`);
  assert.ok(dark > 40, `背光切口只有 ${dark} 个暗像素`);
  assert.ok(res.edges > 0);
});

test("白卡：整幅变成一张纸的白，颜色只剩明暗", () => {
  const d = flat(W, H, [180, 60, 40]);
  papercut(d, W, H, { ...DEFAULT, amount: 100, kind: "white", layers: 3, fiber: 0 });
  let colored = 0;
  for (let i = 0; i < W * H; i += 1) {
    const r = d[i * 4];
    const g = d[i * 4 + 1];
    const b = d[i * 4 + 2];
    if (Math.max(r, g, b) - Math.min(r, g, b) > 20) colored += 1;
  }
  assert.equal(colored, 0, `白卡上还有 ${colored} 个带颜色的像素`);
});

test("彩纸：每层保留自己那个色，红纸还是红的", () => {
  const d = flat(W, H, [190, 70, 50]);
  papercut(d, W, H, { ...DEFAULT, amount: 100, kind: "color", layers: 3, fiber: 0 });
  let red = 0;
  for (let i = 0; i < W * H; i += 1) if (d[i * 4] > d[i * 4 + 1] + 40) red += 1;
  assert.ok(red > W * H * 0.9, `红色只剩 ${red} 个像素`);
});

test("透明像素不动，alpha 原样保留", () => {
  const img = flat(W, H, [120, 120, 120]);
  for (let i = 0; i < W * H; i += 1) img[i * 4 + 3] = 0;
  const before = Uint8ClampedArray.from(img);
  const r = papercut(img, W, H, { ...DEFAULT, amount: 100 });
  assert.equal(diffPixels(img, before), 0);
  assert.equal(r.touched, 0);

  const half = gradient();
  for (let i = 0; i < W * H; i += 1) half[i * 4 + 3] = i % 2 ? 255 : 0;
  papercut(half, W, H, { ...DEFAULT, amount: 100 });
  let bad = 0;
  for (let i = 0; i < W * H; i += 1) if (half[i * 4 + 3] !== (i % 2 ? 255 : 0)) bad += 1;
  assert.equal(bad, 0);
});

test("强度线性：50 落在 0 和 100 中间", () => {
  const base = gradient();
  const mid = gradient();
  const full = gradient();
  const l0 = base.reduce((s, v, i) => (i % 4 === 3 ? s : s + v), 0);
  papercut(mid, W, H, { ...DEFAULT, amount: 50, layers: 5, fiber: 0 });
  papercut(full, W, H, { ...DEFAULT, amount: 100, layers: 5, fiber: 0 });
  const sum = (d) => {
    let s = 0;
    for (let i = 0; i < d.length; i += 4) s += d[i] + d[i + 1] + d[i + 2];
    return s;
  };
  const s0 = sum(base);
  const s5 = sum(mid);
  const s10 = sum(full);
  assert.ok(s10 !== s0);
  const want = s0 + (s10 - s0) * 0.5;
  assert.ok(Math.abs(s5 - want) < Math.abs(s10 - s0) * 0.08 + 1000, `50% 落在 ${s5}，期望约 ${want}（原 ${s0} / 满 ${s10}，基准亮度 ${l0}）`);
});

test("小图不崩：1×1 到 16×9 都能跑", () => {
  for (const [w, h] of [[1, 1], [2, 3], [8, 8], [16, 9]]) {
    const img = flat(w, h, [90, 90, 90]);
    const r = papercut(img, w, h, { ...DEFAULT, amount: 100, layers: 6 });
    assert.ok(r.touched >= 0);
    assert.ok(Number.isFinite(r.sheets));
  }
});

test("坏输入不崩，返回零", () => {
  const a = papercut(null, 10, 10, { amount: 100 });
  assert.equal(a.touched, 0);
  assert.equal(papercut(flat(10, 10), 0, 10, { amount: 100 }).touched, 0);
  assert.equal(papercut(new Uint8ClampedArray(10), 10, 10, { amount: 100 }).touched, 0);
});

test("返回值带上层数、影子像素、切口像素", () => {
  const r = ISO().res;
  assert.equal(r.sheets, 2, "暗底 + 亮纸，两层");
  assert.equal(run("grad5").res.sheets, 5);
  assert.ok(r.shadowed > 0);
  assert.ok(r.edges > 0);
  assert.ok(r.touched > 0);
});

test("shadowLength：跟短边走、跟深度走、有下限", () => {
  assert.ok(shadowLength(0, 1000, 800) >= 2);
  assert.ok(shadowLength(100, 1000, 800) > shadowLength(0, 1000, 800));
  assert.equal(shadowLength(50, 1000, 800), shadowLength(50, 800, 1000));
  assert.ok(shadowLength(50, 2000, 1600) > shadowLength(50, 1000, 800));
});

test("1200×900 两秒钟量级内跑完", () => {
  const w = 1200;
  const h = 900;
  const img = flat(w, h, [128, 128, 128]);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const i = (y * w + x) * 4;
      const v = Math.round(255 * (0.5 + 0.5 * Math.sin(x / 60) * Math.cos(y / 70)));
      img[i] = v;
      img[i + 1] = v * 0.8;
      img[i + 2] = v * 0.6;
    }
  }
  const t0 = Date.now();
  papercut(img, w, h, { ...DEFAULT, amount: 100, layers: 6, depth: 60, fiber: 40 });
  const ms = Date.now() - t0;
  assert.ok(ms < 2000, `跑了 ${ms} ms`);
});
