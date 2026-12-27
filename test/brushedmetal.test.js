import test from "node:test";
import assert from "node:assert/strict";

import {
  DEFAULT,
  MAX_SCALE,
  MIN_SCALE,
  TINTS,
  brushedMetal,
  cnoise,
  isIdentity,
  normalize,
  streakPerPixel,
  tintOf,
} from "../src/core/brushedmetal.js";

function blank(w, h, r = 200, g = 200, b = 200) {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i += 1) {
    d[i * 4] = r;
    d[i * 4 + 1] = g;
    d[i * 4 + 2] = b;
    d[i * 4 + 3] = 255;
  }
  return d;
}

/** 独立照抄 glsl-noise 的 classic/3d.glsl 标量版，不查表 —— 用来校验表化版本 */
function refMod289(x) {
  return x - Math.floor(x / 289) * 289;
}

function refPermute(x) {
  return refMod289((x * 34 + 1) * x);
}

function refGrad(h) {
  let gx = h * (1 / 7);
  let gy = Math.floor(gx) * (1 / 7);
  gy = gy - Math.floor(gy) - 0.5;
  gx = gx - Math.floor(gx);
  let gz = 0.5 - Math.abs(gx) - Math.abs(gy);
  if (gz <= 0) {
    gx -= (gx >= 0 ? 1 : 0) - 0.5;
    gy -= (gy >= 0 ? 1 : 0) - 0.5;
    gz = 0;
  }
  const len2 = gx * gx + gy * gy + gz * gz;
  const inv = 1.79284291400159 - 0.85373472095314 * len2;
  return [gx * inv, gy * inv, gz * inv];
}

function refCnoise(x, y, z) {
  const fx0 = Math.floor(x);
  const fy0 = Math.floor(y);
  const fz0 = Math.floor(z);
  const P0 = [refMod289(fx0), refMod289(fy0), refMod289(fz0)];
  const P1 = [refMod289(fx0 + 1), refMod289(fy0 + 1), refMod289(fz0 + 1)];
  const pf0 = [x - fx0, y - fy0, z - fz0];
  const pf1 = [pf0[0] - 1, pf0[1] - 1, pf0[2] - 1];
  const vals = {};
  for (const iz of [0, 1]) {
    for (const iy of [0, 1]) {
      for (const ix of [0, 1]) {
        const h = refPermute(
          refPermute(refPermute(ix ? P1[0] : P0[0]) + (iy ? P1[1] : P0[1])) + (iz ? P1[2] : P0[2]),
        );
        const g = refGrad(h);
        const p = [ix ? pf1[0] : pf0[0], iy ? pf1[1] : pf0[1], iz ? pf1[2] : pf0[2]];
        vals[`${ix},${iy},${iz}`] = g[0] * p[0] + g[1] * p[1] + g[2] * p[2];
      }
    }
  }
  const fade = (t) => t * t * t * (t * (t * 6 - 15) + 10);
  const mix = (a, b, t) => a + (b - a) * t;
  const g = (ix, iy, iz) => vals[`${ix},${iy},${iz}`];
  const fx = fade(pf0[0]);
  const fy = fade(pf0[1]);
  const fz = fade(pf0[2]);
  const n000 = g(0, 0, 0);
  const n100 = g(1, 0, 0);
  const n010 = g(0, 1, 0);
  const n110 = g(1, 1, 0);
  const n001 = g(0, 0, 1);
  const n101 = g(1, 0, 1);
  const n011 = g(0, 1, 1);
  const n111 = g(1, 1, 1);
  return 2.2 * mix(mix(mix(n000, n100, fx), mix(n010, n110, fx), fy), mix(mix(n001, n101, fx), mix(n011, n111, fx), fy), fz);
}

function signature(d) {
  let sum = 0;
  const set = new Set();
  for (let i = 0; i < d.length; i += 4) {
    set.add((d[i] << 16) | (d[i + 1] << 8) | d[i + 2]);
    sum = (sum + d[i] * (((i >> 2) % 991) + 1) + d[i + 1] * 7 + d[i + 2] * 13) | 0;
  }
  return { sum, distinct: set.size };
}

function luma(d, i) {
  return 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
}

/**
 * 平均「相邻两行差」与「相邻两列差」。
 *
 * 这是量各向异性唯一靠得住的指标。第一版用整图的 dx/dy，结果被画面自身的斜向渐变
 * 污染：420×300 的渐变图上 gloss=55 时整图 dx/dy 只有 3，而实际的丝是 50:1 清晰可辨的。
 * 相邻行差 / 相邻列差只看一步之内，低频渐变在一步内几乎不变，天然被扣掉。
 */
function variation(d, w, h) {
  let rowS = 0;
  let rowN = 0;
  for (let y = 1; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      rowS += Math.abs(luma(d, (y * w + x) * 4) - luma(d, ((y - 1) * w + x) * 4));
      rowN += 1;
    }
  }
  let colS = 0;
  let colN = 0;
  for (let y = 0; y < h; y += 1) {
    for (let x = 1; x < w; x += 1) {
      colS += Math.abs(luma(d, (y * w + x) * 4) - luma(d, (y * w + x - 1) * 4));
      colN += 1;
    }
  }
  return { row: rowS / rowN, col: colS / colN };
}

/** 沿 x / 沿 y 的相邻像素亮度差之和 —— 用来量各向异性 */
function gradients(d, w, h) {
  let dx = 0;
  let dy = 0;
  for (let y = 1; y < h; y += 1) {
    for (let x = 1; x < w; x += 1) {
      const i = (y * w + x) * 4;
      dx += Math.abs(luma(d, i) - luma(d, i - 4));
      dy += Math.abs(luma(d, i) - luma(d, i - w * 4));
    }
  }
  return { dx, dy };
}

test("默认参数必须一个像素都不动", () => {
  const d = blank(64, 48);
  const before = d.slice();
  const r = brushedMetal(d, 64, 48);
  assert.deepEqual([...d], [...before]);
  assert.equal(r.touched, 0);
  assert.equal(isIdentity(DEFAULT), true);
  assert.equal(isIdentity(), true);
  assert.equal(isIdentity({}), true);
});

test("强度只要不是 0 就不算恒等", () => {
  for (const amount of [1, 17, 50, 100]) {
    assert.equal(isIdentity({ amount }), false, `amount ${amount}`);
  }
});

test("normalize 会把越界参数夹回来", () => {
  const o = normalize({ amount: 999, scale: 1, streak: -5, gloss: 500, band: 999, spread: 0, angle: 400, tint: "没有" });
  assert.equal(o.amount, 100);
  assert.equal(o.scale, MIN_SCALE);
  assert.equal(o.streak, 0);
  assert.equal(o.gloss, 100);
  assert.equal(o.band, 100);
  assert.equal(o.spread, 5);
  assert.equal(o.angle, 180);
  assert.equal(o.tint, DEFAULT.tint);
  assert.equal(normalize(null).amount, 0);
  assert.equal(normalize({ scale: MAX_SCALE + 500 }).scale, MAX_SCALE);
});

test("cnoise 与 glsl-noise 原版逐点相同", () => {
  let checked = 0;
  for (let k = 0; k < 400; k += 1) {
    const x = ((k * 0.37) % 40) - 10;
    const y = ((k * 0.61) % 40) - 10;
    const z = ((k * 0.23) % 40) - 10;
    const got = cnoise(x, y, z);
    const want = refCnoise(x, y, z);
    assert.ok(Math.abs(got - want) < 1e-9, `cnoise @ ${x},${y},${z}: ${got} vs ${want}`);
    checked += 1;
  }
  assert.equal(checked, 400);
});

test("cnoise 在连续（格点处首尾相接）", () => {
  // 越过整数边界时两侧必须接近：哈希错了这里会跳
  for (let k = 0; k < 80; k += 1) {
    const x = k * 0.7 - 20;
    const y = k * 0.31 - 6;
    const z = k * 0.19 - 3;
    const eps = 1e-7;
    const a = cnoise(x + eps, y, z);
    const b = cnoise(x - eps, y, z);
    assert.ok(Math.abs(a - b) < 1e-3, `x 方向不连续 @ ${x}: ${a} vs ${b}`);
  }
});

test("cnoise 值域落在 −1..1 附近且不为常数", () => {
  let lo = Infinity;
  let hi = -Infinity;
  for (let k = 0; k < 5000; k += 1) {
    const v = cnoise(k * 0.013, -k * 0.017, k * 0.011);
    if (v < lo) lo = v;
    if (v > hi) hi = v;
  }
  assert.ok(lo > -1.05 && hi < 1.05, `越界 ${lo} ${hi}`);
  assert.ok(hi - lo > 1.0, `幅度太小 ${hi - lo}`);
});

test("cnoise 对整数平移不是周期的：289 处才回到原值", () => {
  // mod289 的周期是 289，所以 1 与 290 必须同值，1 与 2 不该相同
  const a = cnoise(1.5, 2.5, 3.5);
  const b = cnoise(1.5 + 289, 2.5 + 289, 3.5 + 289);
  assert.ok(Math.abs(a - b) < 1e-9, `${a} vs ${b}`);
  const c = cnoise(2.5, 2.5, 3.5);
  assert.ok(Math.abs(a - c) > 1e-6);
});

test("拉满强度后画面确实变成金属色", () => {
  const d = blank(80, 60);
  const before = signature(d);
  const r = brushedMetal(d, 80, 60, { ...DEFAULT, amount: 100 });
  const after = signature(d);
  assert.ok(after.sum !== before.sum);
  assert.equal(r.touched, 80 * 60);
  // 不锈钢：暗 92,96,102 → 亮 226,231,236
  for (let i = 0; i < d.length; i += 4) {
    assert.equal(d[i + 3], 255, "alpha 不能动");
    assert.ok(d[i] >= 88 && d[i] <= 232, `R 越界 ${d[i]}`);
    assert.ok(d[i + 1] >= 92 && d[i + 1] <= 236, `G 越界 ${d[i + 1]}`);
    assert.ok(d[i + 2] >= 98 && d[i + 2] <= 240, `B 越界 ${d[i + 2]}`);
  }
});

test("底色完全不影响结果 —— 金属是贴上去的", () => {
  const a = blank(64, 48, 10, 10, 10);
  const b = blank(64, 48, 240, 240, 240);
  brushedMetal(a, 64, 48, { ...DEFAULT, amount: 100 });
  brushedMetal(b, 64, 48, { ...DEFAULT, amount: 100 });
  assert.deepEqual([...a], [...b]);
});

test("半强度是原图与金属的线性插值", () => {
  const orig = 20;
  const a = blank(48, 40, orig, orig, orig);
  const full = blank(48, 40, orig, orig, orig);
  brushedMetal(full, 48, 40, { ...DEFAULT, amount: 100 });
  brushedMetal(a, 48, 40, { ...DEFAULT, amount: 50 });
  for (let i = 0; i < a.length; i += 4) {
    const half = a[i];
    const f = full[i];
    assert.ok(half >= Math.min(orig, f) - 1 && half <= Math.max(orig, f) + 1, `像素 ${i / 4} 不在区间内`);
  }
});

test("强度越大离原图越远", () => {
  const dist = (amount) => {
    const d = blank(60, 44, 128, 128, 128);
    brushedMetal(d, 60, 44, { ...DEFAULT, amount });
    let s = 0;
    for (let i = 0; i < d.length; i += 4) {
      s += Math.abs(d[i] - 128) + Math.abs(d[i + 1] - 128) + Math.abs(d[i + 2] - 128);
    }
    return s;
  };
  const a = dist(25);
  const b = dist(50);
  const c = dist(100);
  assert.ok(a < b, `${a} !< ${b}`);
  assert.ok(b < c, `${b} !< ${c}`);
  assert.ok(a > 0);
});

test("拉丝是各向异性的：跨过丝的变化远多于沿着丝走", () => {
  const W = 160;
  const H = 160;
  const d = blank(W, H);
  brushedMetal(d, W, H, { ...DEFAULT, amount: 100, angle: 0, gloss: 0 });
  const { row, col } = variation(d, W, H);
  // angle=0 时丝是竖着的一条条：x 走一步噪声就走了一大截（col 大），
  // y 走一步几乎不动（row 小）。实测 1.04 : 0.02，50 倍。
  assert.ok(col > row * 10, `各向异性不够：row ${row.toFixed(3)} col ${col.toFixed(3)}`);
});

test("转 90° 后各向异性完全镜像", () => {
  const W = 160;
  const H = 160;
  const d0 = blank(W, H);
  const d90 = blank(W, H);
  brushedMetal(d0, W, H, { ...DEFAULT, amount: 100, angle: 0, gloss: 0 });
  brushedMetal(d90, W, H, { ...DEFAULT, amount: 100, angle: 90, gloss: 0 });
  const g0 = variation(d0, W, H);
  const g90 = variation(d90, W, H);
  assert.ok(g0.col > g0.row * 10, `0° 时该沿 x 密集：row ${g0.row.toFixed(3)} col ${g0.col.toFixed(3)}`);
  assert.ok(g90.row > g90.col * 10, `90° 时该沿 y 密集：row ${g90.row.toFixed(3)} col ${g90.col.toFixed(3)}`);
  // 镜像：0° 的 col 应该接近 90° 的 row
  assert.ok(Math.abs(g0.col - g90.row) / g0.col < 0.25, `两个方向不对称：${g0.col} vs ${g90.row}`);
});

test("丝的粗细：scale 越小条纹越密", () => {
  const W = 200;
  const H = 120;
  const density = (scale) => {
    const d = blank(W, H);
    brushedMetal(d, W, H, { ...DEFAULT, amount: 100, scale, gloss: 0, streak: 100 });
    // 沿垂直丝方向数过零点 —— 条纹越密，过零点越多
    let crossings = 0;
    const y = 60;
    let prev = luma(d, (y * W + 0) * 4);
    for (let x = 1; x < W; x += 1) {
      const v = luma(d, (y * W + x) * 4);
      if ((prev - 128) * (v - 128) < 0) crossings += 1;
      prev = v;
    }
    return crossings;
  };
  const fine = density(4);
  const coarse = density(30);
  assert.ok(fine > coarse, `细丝应该过零更多：${fine} !> ${coarse}`);
});

test("条纹对比：streak 越大明暗跨度越大", () => {
  const spread = (streak) => {
    const d = blank(120, 100);
    const r = brushedMetal(d, 120, 100, { ...DEFAULT, amount: 100, streak, gloss: 0 });
    return r.contrast;
  };
  const flat = spread(0);
  const strong = spread(100);
  assert.ok(strong > flat * 2, `${strong} 不够大于 ${flat}`);
});

test("高光带：gloss 越大带越亮，band 决定带在哪", () => {
  const brightestRow = (band, gloss) => {
    const W = 120;
    const H = 160;
    const d = blank(W, H);
    brushedMetal(d, W, H, { ...DEFAULT, amount: 100, band, gloss, angle: 0, streak: 30 });
    let bestY = 0;
    let best = -1;
    for (let y = 0; y < H; y += 1) {
      let sum = 0;
      for (let x = 0; x < W; x += 1) sum += luma(d, (y * W + x) * 4);
      if (sum > best) {
        best = sum;
        bestY = y;
      }
    }
    return { y: bestY, v: best / W };
  };
  const low = brightestRow(15, 90);
  const high = brightestRow(85, 90);
  assert.ok(low.y < high.y, `高光带该跟着 band 往下走：${low.y} vs ${high.y}`);
  assert.ok(low.y < 60, `band 15 的亮行该在上部：${low.y}`);
  assert.ok(high.y > 100, `band 85 的亮行该在下部：${high.y}`);

  const noGloss = brightestRow(50, 0);
  const withGloss = brightestRow(50, 100);
  assert.ok(withGloss.v > noGloss.v + 4, `高光该更亮：${withGloss.v} vs ${noGloss.v}`);
});

test("高光带宽度：spread 越大，亮区越宽", () => {
  const widthOf = (spread) => {
    const W = 60;
    const H = 200;
    const d = blank(W, H);
    brushedMetal(d, W, H, { ...DEFAULT, amount: 100, band: 50, spread, gloss: 90, angle: 0, streak: 0 });
    // 统计亮度高于整体均值的行数
    let total = 0;
    for (let y = 0; y < H; y += 1) {
      for (let x = 0; x < W; x += 1) total += luma(d, (y * W + x) * 4);
    }
    const mean = total / (W * H);
    let rows = 0;
    for (let y = 0; y < H; y += 1) {
      let sum = 0;
      for (let x = 0; x < W; x += 1) sum += luma(d, (y * W + x) * 4);
      if (sum / W > mean + 3) rows += 1;
    }
    return rows;
  };
  const narrow = widthOf(10);
  const wide = widthOf(90);
  assert.ok(wide > narrow * 1.5, `宽高光该覆盖更多行：${wide} vs ${narrow}`);
});

test("四档金属色各不相同，且都能用", () => {
  assert.equal(TINTS.length, 4);
  const sigs = new Set();
  for (const [key] of TINTS) {
    const d = blank(60, 48);
    brushedMetal(d, 60, 48, { ...DEFAULT, amount: 100, tint: key });
    sigs.add(signature(d).sum);
    const t = tintOf(key);
    assert.equal(t.lo.length, 3);
    assert.equal(t.hi.length, 3);
    assert.ok(t.hi[0] > t.lo[0], `${key} 亮部应该比暗部亮`);
  }
  assert.equal(sigs.size, 4, "四档金属色的结果必须互不相同");
  assert.equal(tintOf("不存在").lo[0], tintOf(DEFAULT.tint).lo[0]);
});

test("透明像素一个都不碰", () => {
  const d = blank(40, 30);
  for (let i = 0; i < 40 * 30; i += 2) d[i * 4 + 3] = 0;
  const before = d.slice();
  const r = brushedMetal(d, 40, 30, { ...DEFAULT, amount: 100 });
  assert.equal(r.touched, 600);
  for (let i = 0; i < 40 * 30; i += 1) {
    if (before[i * 4 + 3] === 0) {
      assert.deepEqual(
        [d[i * 4], d[i * 4 + 1], d[i * 4 + 2]],
        [before[i * 4], before[i * 4 + 1], before[i * 4 + 2]],
        `像素 ${i} 是透明的，不该被改`,
      );
    }
  }
});

test("同样参数跑两遍结果完全一致", () => {
  const a = blank(70, 50);
  const b = blank(70, 50);
  brushedMetal(a, 70, 50, { ...DEFAULT, amount: 100 });
  brushedMetal(b, 70, 50, { ...DEFAULT, amount: 100 });
  assert.deepEqual([...a], [...b]);
});

test("换 seed 会换一块板，但结构还在", () => {
  const one = () => {
    const d = blank(80, 60);
    brushedMetal(d, 80, 60, { ...DEFAULT, amount: 100, seed: 1 });
    return signature(d).sum;
  };
  assert.equal(one(), one(), "同 seed 必须完全可复现");

  const a = blank(80, 60);
  const b = blank(80, 60);
  brushedMetal(a, 80, 60, { ...DEFAULT, amount: 100, seed: 1 });
  brushedMetal(b, 80, 60, { ...DEFAULT, amount: 100, seed: 2 });
  assert.notEqual(signature(a).sum, signature(b).sum, "不同 seed 应该给出不同的板");

  // 换 seed 后仍然是各向异性的细长条纹，不是噪点
  const W = 120;
  const H = 120;
  const g = gradients(b, 80, 60);
  void g;
  const d = blank(W, H);
  brushedMetal(d, W, H, { ...DEFAULT, amount: 100, seed: 2, gloss: 0 });
  const gg = variation(d, W, H);
  assert.ok(gg.col > gg.row * 8, `换 seed 后退化了：row ${gg.row.toFixed(3)} col ${gg.col.toFixed(3)}`);
});

test("streakPerPixel 与 scale 成反比", () => {
  assert.ok(streakPerPixel(5) > streakPerPixel(30));
  assert.equal(streakPerPixel(0), streakPerPixel(MIN_SCALE));
  assert.equal(streakPerPixel(9999), streakPerPixel(MAX_SCALE));
});

test("尺寸与缓冲区不合法时安全退出", () => {
  const d = blank(10, 10);
  assert.equal(brushedMetal(d, 0, 10, { ...DEFAULT, amount: 100 }).touched, 0);
  assert.equal(brushedMetal(d, 10, 0, { ...DEFAULT, amount: 100 }).touched, 0);
  assert.equal(brushedMetal(d, 20, 20, { ...DEFAULT, amount: 100 }).touched, 0);
  assert.equal(brushedMetal(null, 10, 10, { ...DEFAULT, amount: 100 }).touched, 0);
});

test("8×8 网格插值不改变结果（板面与中频是慢变量）", () => {
  // nPlate / nMid 走的是 8×8 网格采样 + 双线性插值。这两个量只在明暗里各占 0.10 / 0.06，
  // 而且变化极慢，插值的误差折到像素上应该不到 1 个色阶。这里用「整图统计量的差」验：
  // 如果插值把纹理改坏了，均值或对比度会明显跑偏。
  const d = blank(400, 300);
  const r = brushedMetal(d, 400, 300, { ...DEFAULT, amount: 100 });
  // 均值应该落在金属色明暗区间的中段，对比度应该是「有丝」的量级
  assert.ok(r.mean > 120 && r.mean < 210, `均值越界 ${r.mean.toFixed(1)}`);
  assert.ok(r.contrast > 15 && r.contrast < 60, `对比度越界 ${r.contrast.toFixed(1)}`);
  // 相邻像素不能跳变 —— 插值有错的话接缝会出现在 8 的整数倍处
  const W = 400;
  let maxJump = 0;
  for (let y = 1; y < 300; y += 1) {
    for (let x = 1; x < W; x += 1) {
      const i = (y * W + x) * 4;
      const j = Math.abs(luma(d, i) - luma(d, i - 4));
      if (j > maxJump) maxJump = j;
    }
  }
  assert.ok(maxJump < 80, `相邻像素跳变过大 ${maxJump.toFixed(0)}`);
});

test("性能：1200×900 在 3000 ms 内跑完", () => {
  const d = blank(1200, 900);
  const t = Date.now();
  const r = brushedMetal(d, 1200, 900, { ...DEFAULT, amount: 100 });
  const ms = Date.now() - t;
  assert.equal(r.touched, 1200 * 900);
  assert.ok(ms < 3000, `1200×900 用了 ${ms} ms`);
});
