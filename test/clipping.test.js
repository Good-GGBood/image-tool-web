// 裁切警告：掩膜分类、位置、阈值、斑马纹、救回。
//
// 这个模块最容易错的地方：
//   1. 阈值方向搞反 —— highTol 是「降低判定线」，不是「提高」
//   2. 掩膜索引跟像素索引错位（i vs i*4）—— 整张图会斜着错位一格
//   3. 全透明像素被算进去 —— 透明区的 RGB 常是 0，阴影比例会虚高
//   4. 斑马纹用 sqrt(n) 猜宽度 —— 非正方形图上条纹会歪

import test from "node:test";
import assert from "node:assert/strict";

import {
  DEFAULT,
  MAX_LEVEL,
  MIN_LEVEL,
  VIEWS,
  applyClipping,
  classify,
  hexToRgb,
  isIdentity,
  normalize,
  paint,
  rescue,
  scan,
  thresholds,
  verdict,
} from "../src/core/clipping.js";

/** 造一张纯色 RGBA 图。 */
function solid(w, h, [r, g, b, a = 255]) {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    d[i * 4] = r;
    d[i * 4 + 1] = g;
    d[i * 4 + 2] = b;
    d[i * 4 + 3] = a;
  }
  return d;
}

/** 造一张图：左半边白，右半边黑。 */
function half(w, h) {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const v = x < w / 2 ? 255 : 0;
      d[i] = d[i + 1] = d[i + 2] = v;
      d[i + 3] = 255;
    }
  }
  return d;
}

/* ---------------- 归一化 ---------------- */

test("normalize 把越界值夹回来", () => {
  const o = normalize({ high: 999, low: -50, strength: 500, zebraGap: 0, rescue: -10 });
  assert.equal(o.high, MAX_LEVEL);
  assert.equal(o.low, MIN_LEVEL);
  assert.equal(o.strength, 100);
  assert.equal(o.zebraGap, 2);
  assert.equal(o.rescue, 0);
});

test("normalize：高低交叉时换回来", () => {
  const o = normalize({ high: 20, low: 200 });
  assert.equal(o.high, 200);
  assert.equal(o.low, 20);
  assert.ok(o.high >= o.low);
});

test("normalize 认得出每一个 view", () => {
  for (const [k] of VIEWS) assert.equal(normalize({ view: k }).view, k);
  assert.equal(normalize({ view: "nope" }).view, DEFAULT.view);
});

test("normalize 对空值不炸", () => {
  for (const v of [null, undefined, {}, { high: null }, { high: "abc" }]) {
    const o = normalize(v);
    assert.ok(Number.isFinite(o.high) && Number.isFinite(o.low));
    assert.ok(o.high >= o.low);
  }
});

test("isIdentity：只在 rescue=0 时为真", () => {
  assert.equal(isIdentity({}), true);
  assert.equal(isIdentity({ rescue: 0 }), true);
  assert.equal(isIdentity({ rescue: 1 }), false);
  assert.equal(isIdentity({ strength: 100, zebra: true }), true, "只叠加不算改像素");
});

/* ---------------- 阈值方向 ---------------- */

test("highTol 降低判定线，lowTol 抬高判定线", () => {
  const a = thresholds({ high: 255, low: 0, highTol: 0, lowTol: 0 });
  assert.equal(a.high, 255);
  assert.equal(a.low, 0);
  const b = thresholds({ high: 255, low: 0, highTol: 4, lowTol: 6 });
  assert.equal(b.high, 251, "highTol 应该把线降下来");
  assert.equal(b.low, 6, "lowTol 应该把线抬上去");
});

test("highTol 大过头也不会越过 low", () => {
  const t = thresholds({ high: 20, low: 18, highTol: 32, lowTol: 32 });
  assert.ok(t.high >= 0);
  assert.ok(t.low <= MAX_LEVEL);
});

/* ---------------- 分类 ---------------- */

test("classify：纯白算高光，纯黑算阴影，中间灰不算", () => {
  const th = { high: 255, low: 0 };
  assert.equal(classify(255, 255, 255, th, false), 1);
  assert.equal(classify(0, 0, 0, th, false), 2);
  assert.equal(classify(128, 128, 128, th, false), 0);
});

test("classify：亮度按 299/587/114 加权，不是简单平均", () => {
  const th = { high: 250, low: 0 };
  // 纯绿亮度 149.6，纯蓝 28.9 —— 都不能算高光
  assert.equal(classify(0, 255, 0, th, false), 0);
  assert.equal(classify(0, 0, 255, th, false), 0);
  // 纯红亮度 76.2
  assert.equal(classify(255, 0, 0, th, false), 0);
});

test("classify：单通道模式抓得到「亮度没顶但某通道顶了」", () => {
  const th = { high: 255, low: 0 };
  // 亮红：R=255 但亮度只有 76
  assert.equal(classify(255, 40, 40, th, false), 0, "不开单通道模式时不算");
  assert.equal(classify(255, 40, 40, th, true), 3, "开了就该标出来");
  // 深蓝：B=0 但亮度 28.9
  assert.equal(classify(20, 20, 0, th, true), 4);
});

/* ---------------- 扫描 ---------------- */

test("scan：半黑半白的图，比例各一半", () => {
  const w = 10;
  const h = 10;
  const s = scan(half(w, h), w, h, { high: 255, low: 0 });
  assert.equal(s.total, 100);
  assert.equal(s.counts.high, 50);
  assert.equal(s.counts.low, 50);
  assert.ok(Math.abs(s.ratio.high - 0.5) < 1e-9);
  assert.ok(Math.abs(s.ratio.low - 0.5) < 1e-9);
});

test("scan：掩膜位置对得上像素位置（不能错位一格）", () => {
  const w = 8;
  const h = 4;
  const s = scan(half(w, h), w, h, { high: 255, low: 0 });
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (x < w / 2) assert.equal(s.mask[i], 1, `(${x},${y}) 应该是高光`);
      else assert.equal(s.mask[i], 2, `(${x},${y}) 应该是阴影`);
    }
  }
});

test("scan：全透明像素不算进统计，也不进掩膜", () => {
  const d = solid(4, 4, [0, 0, 0, 0]);
  const s = scan(d, 4, 4, { high: 255, low: 0 });
  assert.equal(s.total, 0, "全透明的图 total 应该是 0");
  assert.equal(s.counts.low, 0, "透明像素不该被算成阴影");
  assert.equal(s.ratio.low, 0, "分母为 0 时比例是 0，不是 NaN");
});

test("scan：半透明但可见的像素照样算", () => {
  const d = solid(2, 2, [255, 255, 255, 1]);
  const s = scan(d, 2, 2, { high: 255, low: 0 });
  assert.equal(s.total, 4);
  assert.equal(s.counts.high, 4);
});

test("scan：干净图的比例是 0，不是 NaN", () => {
  const s = scan(solid(4, 4, [128, 128, 128]), 4, 4, {});
  assert.equal(s.counts.high, 0);
  assert.equal(s.counts.low, 0);
  assert.equal(s.ratio.any, 0);
});

test("scan：尺寸给 0 时不崩", () => {
  for (const [w, h] of [[0, 0], [0, 5], [5, 0]]) {
    const s = scan(new Uint8ClampedArray(0), w, h, {});
    assert.equal(s.mask.length, 0);
    assert.equal(s.total, 0);
  }
});

test("scan：阈值调高后，原本算高光的像素不再是高光", () => {
  const d = solid(2, 2, [250, 250, 250]);
  assert.equal(scan(d, 2, 2, { high: 255, low: 0 }).counts.high, 0, "250 < 255 不算溢出");
  assert.equal(scan(d, 2, 2, { high: 250, low: 0 }).counts.high, 4);
});

/* ---------------- 叠加 ---------------- */

test("paint：不动传入的原始像素", () => {
  const d = half(4, 2);
  const before = Uint8ClampedArray.from(d);
  const s = scan(d, 4, 2, {});
  paint(d, s.mask, { strength: 100 }, { r: 255, g: 0, b: 0 }, { r: 0, g: 0, b: 255 }, undefined, 4);
  assert.deepEqual(Array.from(d), Array.from(before), "原图被改了");
});

test("paint：strength=100 时被标记的像素完全变成标记色", () => {
  const w = 4;
  const h = 2;
  const d = half(w, h);
  const s = scan(d, w, h, {});
  const hi = { r: 255, g: 0, b: 0 };
  const lo = { r: 0, g: 0, b: 255 };
  const { out } = paint(d, s.mask, { strength: 100 }, hi, lo, undefined, w);
  assert.equal(out[0], 255, "左上角应该变成红色");
  assert.equal(out[1], 0);
  assert.equal(out[2], 0);
  const right = (w - 1) * 4;
  assert.equal(out[right], 0, "右上角应该变成蓝色");
  assert.equal(out[right + 2], 255);
});

test("paint：strength=0 时一个像素都不变", () => {
  const d = half(4, 2);
  const s = scan(d, 4, 2, {});
  const { out } = paint(d, s.mask, { strength: 0 }, { r: 255, g: 0, b: 0 }, { r: 0, g: 0, b: 255 }, undefined, 4);
  assert.deepEqual(Array.from(out), Array.from(d));
});

test("paint：斑马纹只盖一半左右的像素", () => {
  const w = 16;
  const h = 16;
  const d = solid(w, h, [255, 255, 255]);
  const s = scan(d, w, h, {});
  const { out, marked } = paint(d, s.mask, { strength: 100, zebra: true, zebraGap: 8 }, { r: 255, g: 0, b: 0 }, { r: 0, g: 0, b: 255 }, undefined, w);
  assert.equal(marked, w * h, "被标记的像素数不该因为斑马纹而变少");
  let red = 0;
  for (let i = 0; i < w * h; i++) if (out[i * 4] === 255 && out[i * 4 + 1] === 0) red += 1;
  const share = red / (w * h);
  assert.ok(share > 0.3 && share < 0.7, `斑马纹覆盖率 ${share}，应该接近一半`);
});

test("paint：斑马纹在非正方形图上不歪（宽度要传真实值）", () => {
  const w = 40;
  const h = 6;
  const d = solid(w, h, [255, 255, 255]);
  const s = scan(d, w, h, {});
  const { out } = paint(d, s.mask, { strength: 100, zebra: true, zebraGap: 6 }, { r: 255, g: 0, b: 0 }, { r: 0, g: 0, b: 255 }, undefined, w);
  // 条纹按 (x+y) 切，所以同一「对角线」上的像素必须同色。
  // 如果宽度用了 sqrt(n)（=15），x 就会按 15 而不是 40 取模，对角线上的颜色会错乱。
  const red = (x, y) => {
    const i = (y * w + x) * 4;
    return out[i] === 255 && out[i + 1] === 0;
  };
  for (let d = 0; d < Math.min(w, h); d++) {
    const first = red(d, 0);
    for (let y = 0; y <= d; y++) {
      const x = d - y;
      if (x >= w) continue;
      assert.equal(red(x, y), first, `对角 d=${d} 上 (${x},${y}) 的颜色跟 (${d},0) 不一致，说明宽度用错了`);
    }
  }
});

/* ---------------- 救回 ---------------- */

test("rescue：rescue=0 时一个像素都不改", () => {
  const d = half(4, 2);
  const s = scan(d, 4, 2, {});
  const { out, changed } = rescue(d, s.mask, { rescue: 0 });
  assert.equal(changed, 0);
  assert.deepEqual(Array.from(out), Array.from(d));
});

test("rescue：高光被往 235 拉，不再死白", () => {
  const d = solid(2, 2, [255, 255, 255]);
  const s = scan(d, 2, 2, {});
  const { out } = rescue(d, s.mask, { rescue: 100 });
  assert.equal(out[0], 235, "100% 救回应该正好落到 235");
  assert.equal(out[3], 255, "alpha 不该被动");
});

test("rescue：阴影被往 20 提，不再死黑", () => {
  const d = solid(2, 2, [0, 0, 0]);
  const s = scan(d, 2, 2, {});
  const { out } = rescue(d, s.mask, { rescue: 100 });
  assert.equal(out[0], 20);
});

test("rescue：半量救回落在中间", () => {
  const d = solid(1, 1, [255, 255, 255]);
  const s = scan(d, 1, 1, {});
  const { out } = rescue(d, s.mask, { rescue: 50 });
  assert.equal(out[0], Math.round(255 - (255 - 235) * 0.5));
});

test("rescue：不碰没被标记的像素", () => {
  const d = solid(2, 2, [128, 128, 128]);
  const s = scan(d, 2, 2, {});
  const { out, changed } = rescue(d, s.mask, { rescue: 100 });
  assert.equal(changed, 0);
  assert.equal(out[0], 128);
});

/* ---------------- 一次做完 ---------------- */

test("applyClipping：扫描 + 叠加一次给出，原图不变", () => {
  const w = 6;
  const h = 4;
  const d = half(w, h);
  const before = Uint8ClampedArray.from(d);
  const r = applyClipping(d, w, h, { strength: 100, rescue: 0 }, {
    high: { r: 255, g: 0, b: 0 },
    low: { r: 0, g: 0, b: 255 },
  });
  assert.deepEqual(Array.from(d), Array.from(before), "原图被改了");
  assert.equal(r.counts.high, 12);
  assert.equal(r.counts.low, 12);
  assert.equal(r.data[0], 255, "左上角应该被标成红色");
});

test("applyClipping：救回之后才叠加，标记色不会被救回冲淡", () => {
  const d = solid(1, 1, [255, 255, 255]);
  const r = applyClipping(d, 1, 1, { strength: 100, rescue: 100 }, {
    high: { r: 255, g: 0, b: 0 },
    low: { r: 0, g: 0, b: 255 },
  });
  assert.equal(r.rescued, 1);
  assert.equal(r.data[0], 255, "最终应该是指示色，不是救回后的 235");
  assert.equal(r.data[1], 0);
});

/* ---------------- 颜色与结论 ---------------- */

test("hexToRgb 认三位和六位，非法给红", () => {
  assert.deepEqual(hexToRgb("#ff0000"), { r: 255, g: 0, b: 0 });
  assert.deepEqual(hexToRgb("#f00"), { r: 255, g: 0, b: 0 });
  assert.deepEqual(hexToRgb("00c2ff"), { r: 0, g: 194, b: 255 });
  assert.deepEqual(hexToRgb("zzz"), { r: 255, g: 0, b: 0 });
  assert.deepEqual(hexToRgb(null), { r: 255, g: 0, b: 0 });
});

test("verdict：干净图说层次完整", () => {
  const s = scan(solid(4, 4, [128, 128, 128]), 4, 4, {});
  assert.match(verdict(s), /没有裁切/);
});

test("verdict：高光偏多时说会丢细节", () => {
  const d = solid(10, 10, [255, 255, 255]);
  const s = scan(d, 10, 10, {});
  assert.match(verdict(s), /高光偏多/);
});

test("verdict：阴影偏多时说暗部会糊", () => {
  const d = solid(10, 10, [0, 0, 0]);
  const s = scan(d, 10, 10, {});
  assert.match(verdict(s), /阴影偏多/);
});

test("verdict：少量裁切只报数字，不下结论", () => {
  const w = 100;
  const h = 100;
  const d = solid(w, h, [128, 128, 128]);
  // 只在左上角点 1 个纯白
  d[0] = d[1] = d[2] = 255;
  const s = scan(d, w, h, {});
  assert.equal(s.counts.high, 1);
  const v = verdict(s);
  assert.match(v, /高光/);
  assert.ok(!v.includes("偏多"), "1% 不到不该说偏多");
});

test("verdict：空图明确说空", () => {
  const s = scan(new Uint8ClampedArray(0), 0, 0, {});
  assert.match(verdict(s), /空的/);
});

/* ---------------- 跟既有代码对表 ---------------- */

test("直方图只统计不定位 —— 这就是裁切警告存在的理由", async () => {
  const fs = await import("node:fs");
  const hist = fs.readFileSync(new URL("../src/core/histogram.js", import.meta.url), "utf8");
  assert.ok(!hist.includes("mask"), "histogram 现在出掩膜了，两者的分工说明要重写");
  const self = fs.readFileSync(new URL("../src/core/clipping.js", import.meta.url), "utf8");
  assert.ok(self.includes("mask"), "裁切警告必须出掩膜（位置）");
});

test("亮度权重跟 histogram.js 保持一致", async () => {
  const fs = await import("node:fs");
  const hist = fs.readFileSync(new URL("../src/core/histogram.js", import.meta.url), "utf8");
  const m = hist.match(/([RGB]) \* ([\d.]+) \+ ([RGB]) \* ([\d.]+) \+ ([RGB]) \* ([\d.]+)/);
  assert.ok(m, "没在 histogram.js 里找到亮度权重公式");
  // histogram.js 用小数形式写：0.299 / 0.587 / 0.114
  assert.equal(Number(m[2]), 0.299);
  assert.equal(Number(m[4]), 0.587);
  assert.equal(Number(m[6]), 0.114);
});
