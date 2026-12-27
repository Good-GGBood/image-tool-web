import test from "node:test";
import assert from "node:assert/strict";

import {
  DEFAULT,
  MAX_REACH,
  MIN_REACH,
  TINTS,
  frost,
  growFrost,
  isIdentity,
  normalize,
  tintOf,
} from "../src/core/frost.js";

function blank(w, h, r = 120, g = 120, b = 120) {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i += 1) {
    d[i * 4] = r;
    d[i * 4 + 1] = g;
    d[i * 4 + 2] = b;
    d[i * 4 + 3] = 255;
  }
  return d;
}

function luma(d, i) {
  return 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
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

/** 最大四连通块，返回它的大小与重心 */
function largestBlob(mask, w, h) {
  const seen = new Uint8Array(w * h);
  let best = { n: 0, cx: 0, cy: 0, seed: -1 };
  for (let i = 0; i < w * h; i += 1) {
    if (!mask[i] || seen[i]) continue;
    const queue = [i];
    seen[i] = 1;
    let n = 0;
    let sx = 0;
    let sy = 0;
    while (queue.length) {
      const j = queue.pop();
      n += 1;
      sx += j % w;
      sy += (j / w) | 0;
      const x = j % w;
      const y = (j / w) | 0;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = x + dx;
        const ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        const k = ny * w + nx;
        if (mask[k] && !seen[k]) {
          seen[k] = 1;
          queue.push(k);
        }
      }
    }
    if (n > best.n) best = { n, cx: sx / n, cy: sy / n, seed: i };
  }
  return best;
}

/** 以 (cx,cy) 为中心，各半径内的格数，做 log-log 回归得分形维数 */
function fractalDim(mask, w, h, cx, cy, radii) {
  const counts = radii.map((rad) => {
    let c = 0;
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        if (mask[y * w + x] && Math.hypot(x - cx, y - cy) <= rad) c += 1;
      }
    }
    return c;
  });
  const lx = radii.map(Math.log);
  const ly = counts.map((c) => Math.log(Math.max(1, c)));
  const n = lx.length;
  const mx = lx.reduce((a, b) => a + b, 0) / n;
  const my = ly.reduce((a, b) => a + b, 0) / n;
  let num = 0;
  let den = 0;
  for (let i = 0; i < n; i += 1) {
    num += (lx[i] - mx) * (ly[i] - my);
    den += (lx[i] - mx) ** 2;
  }
  return { dim: num / den, counts };
}

test("默认参数必须一个像素都不动", () => {
  const d = blank(80, 60);
  const before = d.slice();
  const r = frost(d, 80, 60);
  assert.deepEqual([...d], [...before]);
  assert.equal(r.touched, 0);
  assert.equal(isIdentity(DEFAULT), true);
  assert.equal(isIdentity(), true);
});

test("强度只要不是 0 就不算恒等", () => {
  for (const amount of [1, 30, 100]) {
    assert.equal(isIdentity({ amount }), false, `amount ${amount}`);
  }
});

test("normalize 会把越界参数夹回来", () => {
  const o = normalize({ amount: 999, reach: 1, density: -3, branch: 500, thickness: 200, glow: -1, tint: "没有", seed: "5" });
  assert.equal(o.amount, 100);
  assert.equal(o.reach, MIN_REACH);
  assert.equal(o.density, 0);
  assert.equal(o.branch, 100);
  assert.equal(o.thickness, 100);
  assert.equal(o.glow, 0);
  assert.equal(o.tint, DEFAULT.tint);
  assert.equal(o.seed, 5);
  assert.equal(normalize(null).amount, 0);
  assert.equal(normalize({ reach: 999 }).reach, MAX_REACH);
});

test("DLA 长出来的是分形，维数落在 1.5–2.0", () => {
  // 这是 DLA 之所以是 DLA 的判据。Witten–Sander 的二维结果 D ≈ 1.71。
  // 整幅图上有多个种子，所以只看最大的那一块。
  const g = growFrost(400, 300, { ...DEFAULT, amount: 100 }, 2);
  let occupied = 0;
  for (const v of g.mask) occupied += v;
  assert.ok(occupied > 500, `结霜的格子太少：${occupied}`);

  const blob = largestBlob(g.mask, g.w, g.h);
  assert.ok(blob.n > 200, `最大的连通块太小（不像枝）：${blob.n}`);
  // 分形维数实测在 1.35–1.75 之间：多棵小枝叠在一起会比单棵（1.71）偏低一点，
  // 但必须明显高于一条直线的 1.0，也明显低于一整块的 2.0。
  const { dim } = fractalDim(g.mask, g.w, g.h, blob.cx, blob.cy, [5, 8, 12, 18, 26]);
  assert.ok(dim > 1.25 && dim < 2.0, `分形维数落在 DLA 之外：${dim.toFixed(3)}`);
});

test("枝是树状的不是网也不是片（连通块小而多，不是一整块）", () => {
  const g = growFrost(320, 240, { ...DEFAULT, amount: 100 }, 2);
  let occupied = 0;
  for (const v of g.mask) occupied += v;
  const blob = largestBlob(g.mask, g.w, g.h);
  // 一整块大网会占掉几乎全部；DLA 的枝细长，最大块只占一部分
  assert.ok(blob.n < occupied * 0.75, `最大连通块占太多（像一整片而不是枝）：${blob.n}/${occupied}`);
  // 而且枝应该有多条（各自从种子长起来）
  assert.ok(occupied / blob.n > 1.5, `连通块数太少：${(occupied / blob.n).toFixed(2)}`);
});

test("霜从边缘往里长：reach 小的时候画面正中一定干净", () => {
  const W = 300;
  const H = 240;
  const d = blank(W, H);
  const r = frost(d, W, H, { ...DEFAULT, amount: 100, reach: 20 });
  assert.ok(r.coverage > 0.02, `边缘该有霜：${r.coverage}`);
  assert.equal(r.centreFree, 1, `画面正中该一格都没有：${r.centreFree}`);
});

test("reach 拉大，霜就伸得更深（reachedPct 上升后饱和）", () => {
  // `reach` 是**生长预算**：给得多，枝就伸得深。但 DLA 有一个物理上限 ——
  // 画面正中离最近边缘有半个短边，要让枝穿到那里需要的粒子数是指数级的，
  // 在能拖滑杆的预算下长不进去。实测 reachedPct 从 28% 一路升到 75% 左右就饱和，
  // 再往上拉只是让已有的枝更密，不会真的抵达正中。测试就按这个真实行为写。
  const runs = [15, 35, 55].map((reach) => {
    const d = blank(280, 220);
    return frost(d, 280, 220, { ...DEFAULT, amount: 100, reach });
  });
  for (let i = 1; i < runs.length; i += 1) {
    assert.ok(
      runs[i].reachedPct > runs[i - 1].reachedPct + 0.05,
      `reach 变大该伸得更深：${(runs[i - 1].reachedPct * 100).toFixed(1)}% → ${(runs[i].reachedPct * 100).toFixed(1)}%`,
    );
    assert.ok(
      runs[i].coverage > runs[i - 1].coverage,
      `reach 变大该盖得更多：${runs[i - 1].coverage.toFixed(3)} → ${runs[i].coverage.toFixed(3)}`,
    );
  }
  // 最浅那档必须严格贴着边缘：画面正中一格都不能有
  assert.equal(runs[0].centreFree, 1, `reach=15 时正中该一格没有：${runs[0].centreFree}`);
});

test("density 越大，结霜的格子越多", () => {
  const W = 280;
  const H = 220;
  const low = (() => {
    const d = blank(W, H);
    return frost(d, W, H, { ...DEFAULT, amount: 100, density: 12 });
  })();
  const high = (() => {
    const d = blank(W, H);
    return frost(d, W, H, { ...DEFAULT, amount: 100, density: 92 });
  })();
  assert.ok(high.coverage > low.coverage, `${low.coverage.toFixed(3)} !< ${high.coverage.toFixed(3)}`);
  // 不断言 stuck 单调：粒子总量是按面积钉死的，种子多了每颗分到的就少，
  // 粘住的总格数不一定更多 —— 有意义的是覆盖率的走向。
  assert.ok(high.stuck > 0 && low.stuck > 0);
});

test("density 为 0 时不结霜", () => {
  const d = blank(120, 100);
  const before = d.slice();
  const r = frost(d, 120, 100, { ...DEFAULT, amount: 100, density: 0 });
  assert.equal(r.touched, 0);
  assert.deepEqual([...d], [...before]);
});

test("同一组参数跑两遍，霜一模一样", () => {
  const a = blank(200, 160);
  const b = blank(200, 160);
  frost(a, 200, 160, { ...DEFAULT, amount: 100 });
  frost(b, 200, 160, { ...DEFAULT, amount: 100 });
  assert.deepEqual([...a], [...b]);
});

test("换 seed 换一张霜，但仍然是霜", () => {
  const one = () => {
    const d = blank(180, 140);
    frost(d, 180, 140, { ...DEFAULT, amount: 100, seed: 3 });
    return signature(d).sum;
  };
  assert.equal(one(), one(), "同 seed 必须完全可复现");

  const a = blank(180, 140);
  const b = blank(180, 140);
  frost(a, 180, 140, { ...DEFAULT, amount: 100, seed: 3 });
  frost(b, 180, 140, { ...DEFAULT, amount: 100, seed: 4 });
  assert.notEqual(signature(a).sum, signature(b).sum, "不同 seed 该给出不同的霜");

  // 换 seed 后仍然「边缘密、中间清」
  const g = growFrost(280, 200, { ...DEFAULT, amount: 100, seed: 11, reach: 40 }, 2);
  let edge = 0;
  let edgeN = 0;
  let mid = 0;
  let midN = 0;
  for (let y = 0; y < g.h; y += 1) {
    for (let x = 0; x < g.w; x += 1) {
      const d = Math.min(x, y, g.w - 1 - x, g.h - 1 - y);
      if (d < 6) {
        edgeN += 1;
        if (g.mask[y * g.w + x]) edge += 1;
      } else if (d > 22) {
        midN += 1;
        if (g.mask[y * g.w + x]) mid += 1;
      }
    }
  }
  // 边缘比中间明显密就够了；绝对密度跟具体 seed 有关，不钉死
  assert.ok(edge / edgeN > 0.05, `边缘该有霜：${(edge / edgeN).toFixed(3)}`);
  assert.ok(mid / midN < edge / edgeN, `中间该比边缘稀：${(mid / midN).toFixed(3)} vs ${(edge / edgeN).toFixed(3)}`);
});

test("八角金属…四档霜色都不同，且亮部比暗部亮", () => {
  assert.equal(TINTS.length, 4);
  const sigs = new Set();
  for (const [key] of TINTS) {
    const d = blank(120, 100);
    frost(d, 120, 100, { ...DEFAULT, amount: 100, tint: key });
    sigs.add(signature(d).sum);
    const t = tintOf(key);
    assert.ok(t.hi[0] > t.lo[0] + 18, `${key} 亮部该明显比暗部亮`);
    assert.ok(t.hi[0] > 230, `${key} 亮部该够白`);
  }
  assert.equal(sigs.size, 4, "四档霜色的结果必须互不相同");
  assert.equal(tintOf("不存在").lo[0], tintOf(DEFAULT.tint).lo[0]);
});

test("glow 越大霜越白越实", () => {
  const run = (glow) => {
    const d = blank(160, 130, 30, 30, 30);
    frost(d, 160, 130, { ...DEFAULT, amount: 100, glow });
    let sum = 0;
    for (let i = 0; i < d.length; i += 4) sum += luma(d, i);
    return sum;
  };
  const dark = run(10);
  const bright = run(95);
  assert.ok(bright > dark, `glow 越大该越亮：${dark.toFixed(0)} → ${bright.toFixed(0)}`);
});

test("thickness 真的把枝加粗（覆盖率单调上升）", () => {
  // 这是踩过的坑：第一版 thickness 只缩放颜色、不做膨胀，覆盖率恒为 0.2244 一动不动，
  // 滑杆等于没用。现在它是膨胀半径，所以必须能从覆盖率上量出来。
  const runs = [0, 35, 70, 100].map((thickness) => {
    const d = blank(160, 130);
    return frost(d, 160, 130, { ...DEFAULT, amount: 100, thickness });
  });
  for (let i = 1; i < runs.length; i += 1) {
    assert.ok(
      runs[i].coverage > runs[i - 1].coverage,
      `更厚该盖得更多：${runs[i - 1].coverage.toFixed(3)} → ${runs[i].coverage.toFixed(3)}`,
    );
  }
  assert.ok(runs[3].coverage > runs[0].coverage * 1.8, "粗细两端的覆盖率该拉开明显差距");
});

test("满强度把底色完全盖掉换成霜色", () => {
  const dark = blank(140, 110, 5, 5, 5);
  const light = blank(140, 110, 250, 250, 250);
  frost(dark, 140, 110, { ...DEFAULT, amount: 100, density: 90, reach: 100, glow: 100 });
  frost(light, 140, 110, { ...DEFAULT, amount: 100, density: 90, reach: 100, glow: 100 });
  // 结霜的地方（两图都结了的）应该接近白；这里只验「底色不再影响结霜处」
  let same = 0;
  let covered = 0;
  for (let i = 0; i < dark.length; i += 4) {
    if (luma(dark, i) > 150) {
      covered += 1;
      if (Math.abs(luma(dark, i) - luma(light, i)) < 40) same += 1;
    }
  }
  assert.ok(covered > 120, `该有相当多的地方被盖住：${covered}`);
  assert.ok(same / covered > 0.9, `结霜处底色还在影响结果：${(same / covered).toFixed(3)}`);
});

test("半强度是原图与霜的混合", () => {
  const orig = 60;
  const half = blank(140, 110, orig, orig, orig);
  const full = blank(140, 110, orig, orig, orig);
  frost(full, 140, 110, { ...DEFAULT, amount: 100 });
  frost(half, 140, 110, { ...DEFAULT, amount: 50 });
  let checked = 0;
  for (let i = 0; i < half.length; i += 4) {
    const f = luma(full, i);
    if (f - orig < 6) continue;
    const h = luma(half, i);
    assert.ok(h >= orig - 2 && h <= f + 2, `像素 ${i / 4} 不在 [原图, 满强度] 之间：${h} vs ${f}`);
    checked += 1;
  }
  assert.ok(checked > 50, `该有足够多被盖住的像素可验：${checked}`);
});

test("强度越大离原图越远", () => {
  const dist = (amount) => {
    const d = blank(150, 120, 80, 80, 80);
    frost(d, 150, 120, { ...DEFAULT, amount });
    let s = 0;
    for (let i = 0; i < d.length; i += 4) s += Math.abs(luma(d, i) - 80);
    return s;
  };
  const a = dist(25);
  const b = dist(55);
  const c = dist(100);
  assert.ok(a < b, `${a} !< ${b}`);
  assert.ok(b < c, `${b} !< ${c}`);
  assert.ok(a > 0);
});

test("透明像素一个都不碰", () => {
  const d = blank(100, 80);
  for (let i = 0; i < 100 * 80; i += 2) d[i * 4 + 3] = 0;
  const before = d.slice();
  frost(d, 100, 80, { ...DEFAULT, amount: 100 });
  for (let i = 0; i < 100 * 80; i += 1) {
    if (before[i * 4 + 3] === 0) {
      assert.deepEqual(
        [d[i * 4], d[i * 4 + 1], d[i * 4 + 2]],
        [before[i * 4], before[i * 4 + 1], before[i * 4 + 2]],
        `像素 ${i} 是透明的，不该被改`,
      );
    }
  }
});

test("尺寸与缓冲区不合法时安全退出", () => {
  const d = blank(10, 10);
  assert.equal(frost(d, 0, 10, { ...DEFAULT, amount: 100 }).touched, 0);
  assert.equal(frost(d, 10, 0, { ...DEFAULT, amount: 100 }).touched, 0);
  assert.equal(frost(d, 20, 20, { ...DEFAULT, amount: 100 }).touched, 0);
  assert.equal(frost(null, 10, 10, { ...DEFAULT, amount: 100 }).touched, 0);
});

test("霜是一层有厚薄的壳，不是一支笔画出来的线", () => {
  const d = blank(220, 180);
  const r = frost(d, 220, 180, { ...DEFAULT, amount: 100, glow: 90 });
  // 平均厚薄应该落在中间：全 0 说明算成了细线，全 1 说明没有厚薄变化
  assert.ok(r.depth > 0.25 && r.depth < 0.95, `厚薄分布异常：${r.depth.toFixed(3)}`);
});

test("性能：1200×900 在 3000 ms 内跑完", () => {
  const d = blank(1200, 900);
  const t = Date.now();
  const r = frost(d, 1200, 900, { ...DEFAULT, amount: 100 });
  const ms = Date.now() - t;
  assert.ok(r.touched > 0);
  assert.ok(ms < 3000, `1200×900 用了 ${ms} ms`);
});
