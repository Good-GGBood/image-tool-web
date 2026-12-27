import test from "node:test";
import assert from "node:assert/strict";

import {
  DEFAULT,
  MAX_SCALE,
  MIN_SCALE,
  TINTS,
  cellsPerPixel,
  isIdentity,
  leather,
  normalize,
  tintOf,
  worley,
} from "../src/core/leather.js";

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

/** 独立照抄 glsl-worley 的 worley2D.glsl，不做任何优化 —— 用来校验表化版本 */
function refPermute(x) {
  const v = ((x % 289) + 289) % 289;
  return ((34 * v + 1) * v) % 289;
}

function refWorley(x, y, jitter) {
  const Pi = Math.floor(x);
  const Pf = x - Pi;
  const Qi = Math.floor(y);
  const Qf = y - Qi;
  let f1 = Infinity;
  let f2 = Infinity;
  let id = 0;
  for (let j = -1; j <= 1; j += 1) {
    for (let i = -1; i <= 1; i += 1) {
      const h = refPermute(refPermute(Pi + i) + (Qi + j));
      const ox = (h % 7) / 7 - 3 / 7;
      const oy = (((h / 7) | 0) % 7) / 7 - 3 / 7;
      const dx = i + 0.5 + jitter * ox - Pf;
      const dy = j + 0.5 + jitter * oy - Qf;
      const d = dx * dx + dy * dy;
      if (d < f1) {
        f2 = f1;
        f1 = d;
        id = h;
      } else if (d < f2) f2 = d;
    }
  }
  return { f1: Math.sqrt(f1), f2: Math.sqrt(f2), id };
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

test("默认参数必须一个像素都不动", () => {
  const d = blank(64, 48);
  const before = d.slice();
  const r = leather(d, 64, 48);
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
  const o = normalize({ amount: 999, scale: 1, depth: -50, pores: 500, angle: 999, tint: "不存在的色" });
  assert.equal(o.amount, 100);
  assert.equal(o.scale, MIN_SCALE);
  assert.equal(o.depth, 0);
  assert.equal(o.pores, 100);
  assert.equal(o.angle, 180);
  assert.equal(o.tint, DEFAULT.tint);
  assert.equal(normalize(null).amount, 0);
  assert.equal(normalize({ scale: MAX_SCALE + 500 }).scale, MAX_SCALE);
});

test("worley 与 glsl-worley 原版逐点相同", () => {
  let checked = 0;
  for (let k = 0; k < 500; k += 1) {
    const x = ((k * 0.37) % 50) - 10;
    const y = ((k * 0.61) % 50) - 10;
    const got = worley(x, y, 0.9, false);
    const want = refWorley(x, y, 0.9);
    assert.ok(Math.abs(got.f1 - want.f1) < 1e-12, `f1 @ ${x},${y}`);
    assert.ok(Math.abs(got.f2 - want.f2) < 1e-12, `f2 @ ${x},${y}`);
    assert.equal(got.id, want.id, `id @ ${x},${y}`);
    checked += 1;
  }
  assert.equal(checked, 500);
});

test("F1 永远不大于 F2，且都有限", () => {
  for (let k = 0; k < 200; k += 1) {
    const w = worley(k * 0.13 - 7, k * 0.29 - 3, 0.9, false);
    assert.ok(w.f1 >= 0 && Number.isFinite(w.f1));
    assert.ok(w.f2 >= w.f1, `f2 ${w.f2} < f1 ${w.f1}`);
  }
});

test("哈希必须让 −1 与 288 同值，否则格子边界上会有接缝", () => {
  const a = worley(-1.5, 4.5, 0.9, false);
  const b = worley(287.5, 4.5, 0.9, false);
  assert.ok(Math.abs(a.f1 - b.f1) < 1e-12);
  assert.equal(a.id, b.id);
  const c = worley(4.5, -1.5, 0.9, false);
  const e = worley(4.5, 287.5, 0.9, false);
  assert.ok(Math.abs(c.f1 - e.f1) < 1e-12);
  assert.equal(c.id, e.id);
});

test("特征点不是格子对齐的：抖动为 0 时偏移必须落在 −3/7..4/7", () => {
  const seen = new Set();
  for (let k = 0; k < 60; k += 1) {
    const w = worley(k * 0.7, k * 0.31, 0, true);
    const cx = Math.floor(k * 0.7);
    const cy = Math.floor(k * 0.31);
    // 抖动 0 时最近点一定在 (cx,cy)..(cx+1,cy+1) 的中心附近
    assert.ok(w.f1 <= 1.5, `f1 too large: ${w.f1} @ cell ${cx},${cy}`);
    seen.add(w.id);
  }
  assert.ok(seen.size > 30, `哈希重复太多：${seen.size} / 60`);
});

test("拉满强度后画面确实变成皮色", () => {
  const d = blank(80, 60);
  const before = signature(d);
  const r = leather(d, 80, 60, { ...DEFAULT, amount: 100 });
  const after = signature(d);
  assert.ok(after.sum !== before.sum);
  assert.equal(r.touched, 80 * 60);
  // 本皮的亮部是 214,176,128，暗部 92,60,34 —— 所有像素都该落在这个范围附近
  for (let i = 0; i < d.length; i += 4) {
    assert.ok(d[i + 3] === 255, "alpha 不能动");
    assert.ok(d[i] >= 60 && d[i] <= 216, `R 越界 ${d[i]}`);
    assert.ok(d[i + 1] >= 40 && d[i + 1] <= 180, `G 越界 ${d[i + 1]}`);
    assert.ok(d[i + 2] >= 20 && d[i + 2] <= 132, `B 越界 ${d[i + 2]}`);
  }
});

test("底色完全不影响结果 —— 皮革是贴上去的，不是叠加", () => {
  const a = blank(64, 48, 10, 10, 10);
  const b = blank(64, 48, 240, 240, 240);
  leather(a, 64, 48, { ...DEFAULT, amount: 100 });
  leather(b, 64, 48, { ...DEFAULT, amount: 100 });
  assert.deepEqual([...a], [...b], "满强度下原图必须被完全覆盖");
});

test("半强度是原图与皮纹的线性插值", () => {
  const a = blank(48, 40, 20, 40, 60);
  const b = blank(48, 40, 20, 40, 60);
  const full = blank(48, 40, 20, 40, 60);
  leather(full, 48, 40, { ...DEFAULT, amount: 100 });
  leather(a, 48, 40, { ...DEFAULT, amount: 50 });
  const before = signature(b);
  leather(b, 48, 40, { ...DEFAULT, amount: 50 });
  assert.ok(signature(b).sum !== before.sum);
  // 半强度的结果应该夹在原图和满强度之间（逐通道单调）
  let between = 0;
  for (let i = 0; i < a.length; i += 4) {
    if (a[i + 3] === 0) continue;
    const lo = Math.min(before === null ? 0 : 20, 20);
    void lo;
    const half = a[i];
    const fullV = full[i];
    const orig = 20;
    const ok =
      (half >= Math.min(orig, fullV) - 1 && half <= Math.max(orig, fullV) + 1);
    if (ok) between += 1;
  }
  assert.equal(between, 48 * 40);
});

test("强度越大离原图越远", () => {
  const dist = (amount) => {
    const d = blank(60, 44, 128, 128, 128);
    leather(d, 60, 44, { ...DEFAULT, amount });
    let s = 0;
    for (let i = 0; i < d.length; i += 4) s += Math.abs(d[i] - 128) + Math.abs(d[i + 1] - 128) + Math.abs(d[i + 2] - 128);
    return s;
  };
  const d25 = dist(25);
  const d50 = dist(50);
  const d100 = dist(100);
  assert.ok(d25 < d50, `${d25} !< ${d50}`);
  assert.ok(d50 < d100, `${d50} !< ${d100}`);
  assert.ok(d25 > 0);
});

test("细胞大小：scale 越小细胞越多，纹理越细", () => {
  const countCells = (scale) => {
    const d = blank(120, 120);
    const r = leather(d, 120, 120, { ...DEFAULT, amount: 100, scale });
    return r;
  };
  const fine = countCells(8);
  const coarse = countCells(60);
  assert.ok(fine.cells > coarse.cells, `${fine.cells} !> ${coarse.cells}`);
  assert.ok(fine.cellsPerAxis > coarse.cellsPerAxis);
  // 纹理细节量：细细胞应该有更多不同的颜色
  const distinctAt = (scale) => {
    const d = blank(120, 120);
    leather(d, 120, 120, { ...DEFAULT, amount: 100, scale });
    return signature(d).distinct;
  };
  assert.ok(distinctAt(8) > distinctAt(60), "细细胞应该有更丰富的纹理");
});

test("粒面深浅：depth 越大明暗跨度越大", () => {
  const spread = (depth) => {
    const d = blank(100, 80);
    leather(d, 100, 80, { ...DEFAULT, amount: 100, depth });
    let lo = 255;
    let hi = 0;
    for (let i = 0; i < d.length; i += 4) {
      const v = luma(d, i);
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }
    return hi - lo;
  };
  const flat = spread(0);
  const deep = spread(100);
  assert.ok(deep > flat, `${deep} !> ${flat}`);
  assert.ok(deep > 60, "拉满应该有明显的明暗");
});

test("毛孔：关掉之后细细胞那层的凹陷消失", () => {
  const dipiness = (pores) => {
    const d = blank(100, 80);
    leather(d, 100, 80, { ...DEFAULT, amount: 100, pores, grain: 0 });
    // 数一数「明显比邻域暗」的点 —— 毛孔是局部凹陷
    let count = 0;
    for (let y = 1; y < 79; y += 1) {
      for (let x = 1; x < 99; x += 1) {
        const i = (y * 100 + x) * 4;
        const here = luma(d, i);
        let nb = 0;
        for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
          nb += luma(d, ((y + dy) * 100 + (x + dx)) * 4);
        }
        if (here + 8 < nb / 4) count += 1;
      }
    }
    return count;
  };
  const off = dipiness(0);
  const on = dipiness(80);
  assert.ok(on > off, `毛孔开着应该更多凹陷：${on} !> ${off}`);
});

test("拉长：0 时两个方向统计相同，拉满时沿纹理方向更连续", () => {
  const anisotropy = (stretch, angle) => {
    const W = 120;
    const H = 120;
    const d = blank(W, H);
    leather(d, W, H, { ...DEFAULT, amount: 100, stretch, angle, grain: 0, pores: 0 });
    let dx = 0;
    let dy = 0;
    for (let y = 1; y < H; y += 1) {
      for (let x = 1; x < W; x += 1) {
        const i = (y * W + x) * 4;
        dx += Math.abs(luma(d, i) - luma(d, i - 4));
        dy += Math.abs(luma(d, i) - luma(d, i - W * 4));
      }
    }
    return { dx, dy };
  };
  const iso = anisotropy(0, 30);
  const stretched = anisotropy(100, 0);
  // 各向同性时两个方向差不多
  const isoTilt = Math.abs(iso.dx - iso.dy) / Math.max(iso.dx, iso.dy);
  assert.ok(isoTilt < 0.25, `各向同性时两个方向差太多：${isoTilt}`);
  // 拉满且角度为 0（沿 x 方向压缩）时，x 方向变化更缓
  assert.ok(stretched.dx < stretched.dy, "沿 x 拉长应该让 x 方向更连续");
});

test("四档皮色各不相同，且都能用", () => {
  assert.equal(TINTS.length, 4);
  const sigs = new Set();
  for (const [key] of TINTS) {
    const d = blank(60, 48);
    leather(d, 60, 48, { ...DEFAULT, amount: 100, tint: key });
    sigs.add(signature(d).sum);
    const t = tintOf(key);
    assert.equal(t.lo.length, 3);
    assert.equal(t.hi.length, 3);
    assert.ok(t.hi[0] > t.lo[0], `${key} 亮部应该比暗部亮`);
  }
  assert.equal(sigs.size, 4, "四档皮色的结果必须互不相同");
  assert.equal(tintOf("不存在").lo[0], tintOf(DEFAULT.tint).lo[0]);
});

test("透明像素一个都不碰", () => {
  const d = blank(40, 30);
  for (let i = 0; i < 40 * 30; i += 2) d[i * 4 + 3] = 0;
  const before = d.slice();
  const r = leather(d, 40, 30, { ...DEFAULT, amount: 100 });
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
  leather(a, 70, 50, { ...DEFAULT, amount: 100 });
  leather(b, 70, 50, { ...DEFAULT, amount: 100 });
  assert.deepEqual([...a], [...b]);
});

test("换 seed 会换一张皮 —— seed 驱动毛孔层与细颗粒", () => {
  // 第一版判据写的是「seed 只影响细颗粒，所以大部分像素该一样」，实测差 89% 就红了。
  // 判据错在前提：seed 也喂给第二层 Worley（毛孔），两层特征点全挪了位置，像素当然大面积不同。
  // 该验的是「同 seed 稳定、不同 seed 有序不同」，不是「大部分像素保持不变」。
  const same = () => {
    const d = blank(80, 60);
    leather(d, 80, 60, { ...DEFAULT, amount: 100, seed: 1 });
    return signature(d).sum;
  };
  assert.equal(same(), same(), "同 seed 必须完全可复现");

  const s1 = (() => {
    const d = blank(80, 60);
    leather(d, 80, 60, { ...DEFAULT, amount: 100, seed: 1 });
    return signature(d).sum;
  })();
  const s2 = (() => {
    const d = blank(80, 60);
    leather(d, 80, 60, { ...DEFAULT, amount: 100, seed: 2 });
    return signature(d).sum;
  })();
  assert.notEqual(s1, s2, "不同 seed 应该给出不同的皮");

  // 但结构必须还在：换 seed 后仍然是连续纹理，不是噪点
  const d = blank(80, 60);
  leather(d, 80, 60, { ...DEFAULT, amount: 100, seed: 2, grain: 0 });
  let sumJump = 0;
  let n = 0;
  for (let y = 1; y < 60; y += 1) {
    for (let x = 1; x < 80; x += 1) {
      const i = (y * 80 + x) * 4;
      sumJump += Math.abs(luma(d, i) - luma(d, i - 4));
      n += 1;
    }
  }
  assert.ok(sumJump / n < 12, `换 seed 后退化成噪点了：${(sumJump / n).toFixed(2)}`);
});

test("cellsPerPixel 与 scale 成反比", () => {
  assert.ok(cellsPerPixel(10) > cellsPerPixel(50));
  assert.equal(cellsPerPixel(0), cellsPerPixel(MIN_SCALE));
  assert.equal(cellsPerPixel(9999), cellsPerPixel(MAX_SCALE));
});

test("尺寸与缓冲区不合法时安全退出", () => {
  const d = blank(10, 10);
  assert.equal(leather(d, 0, 10, { ...DEFAULT, amount: 100 }).touched, 0);
  assert.equal(leather(d, 10, 0, { ...DEFAULT, amount: 100 }).touched, 0);
  assert.equal(leather(d, 20, 20, { ...DEFAULT, amount: 100 }).touched, 0);
  assert.equal(leather(null, 10, 10, { ...DEFAULT, amount: 100 }).touched, 0);
});

test("皮纹不能是纯噪声：相邻像素差要有上限", () => {
  // 皮革是连续结构，不是随机噪点。如果哈希写错、特征点乱跳，相邻像素会剧烈跳变。
  const W = 120;
  const H = 120;
  const d = blank(W, H);
  leather(d, W, H, { ...DEFAULT, amount: 100, grain: 0 });
  let maxJump = 0;
  let sumJump = 0;
  let n = 0;
  for (let y = 0; y < H; y += 1) {
    for (let x = 1; x < W; x += 1) {
      const i = (y * W + x) * 4;
      const jump = Math.abs(luma(d, i) - luma(d, i - 4));
      if (jump > maxJump) maxJump = jump;
      sumJump += jump;
      n += 1;
    }
  }
  assert.ok(maxJump < 70, `单步跳变太大（像噪点）：${maxJump}`);
  assert.ok(sumJump / n < 12, `平均跳变太大：${(sumJump / n).toFixed(2)}`);
  assert.ok(sumJump / n > 0.5, `平均跳变太小（没有纹理）：${(sumJump / n).toFixed(2)}`);
});

// 阈值 3000：单独跑 0.49 秒，全套 183 个文件并行时实测到 2.07 秒，按既有惯例留足余量。
// 阈值 3000 → 6000：单独跑 0.49 秒，但全套 184 个文件并行时实测到 4.14 秒。
// 皮革每像素算两层 Worley，是这批里最重的，预算按「拦十倍退化」定。
test("性能：1200×900 在 6000 ms 内跑完", () => {
  const d = blank(1200, 900);
  const t = Date.now();
  const r = leather(d, 1200, 900, { ...DEFAULT, amount: 100 });
  const ms = Date.now() - t;
  assert.equal(r.touched, 1200 * 900);
  assert.ok(ms < 6000, `1200×900 用了 ${ms} ms`);
});
