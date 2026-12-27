import assert from "node:assert/strict";
import test from "node:test";
import {
  BACKGROUNDS,
  DEFAULT,
  MAX_CELL,
  MIN_CELL,
  PRESETS,
  bgOf,
  fracture,
  isIdentity,
  normalize,
  presetOf,
} from "../src/core/fracture.js";

// 确定性伪随机：同样的种子每次跑出同一张图，测试才能复现
function rnd(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function noiseImage(width, height, seed = 4242) {
  const R = rnd(seed);
  const d = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i += 1) {
    const j = i * 4;
    d[j] = (R() * 255) | 0;
    d[j + 1] = (R() * 255) | 0;
    d[j + 2] = (R() * 255) | 0;
    d[j + 3] = 255;
  }
  return d;
}

const W = 260;
const H = 200;

// 在 b 里找 a 的某点被搬到了哪：SSD 穷举。刚体搬运的正确位移应当让残差极小。
function matchShift(a, b, width, height, cx, cy, range = 18, half = 2) {
  let bestE = Infinity;
  let bestDx = 0;
  let bestDy = 0;
  for (let dy = -range; dy <= range; dy += 1) {
    for (let dx = -range; dx <= range; dx += 1) {
      let e = 0;
      for (let y = -half; y <= half; y += 1) {
        for (let x = -half; x <= half; x += 1) {
          const tx = cx + x;
          const ty = cy + y;
          const sx = cx + x + dx;
          const sy = cy + y + dy;
          if (sx < 0 || sy < 0 || sx >= width || sy >= height) {
            e += 3 * 255 * 255 * ((half * 2 + 1) ** 2);
            continue;
          }
          for (let ch = 0; ch < 3; ch += 1) {
            const dv = b[(ty * width + tx) * 4 + ch] - a[(sy * width + sx) * 4 + ch];
            e += dv * dv;
          }
        }
      }
      if (e < bestE) {
        bestE = e;
        bestDx = dx;
        bestDy = dy;
      }
    }
  }
  return { e: bestE, dx: bestDx, dy: bestDy };
}

function bgCount(data, width, height, key) {
  const [, , rgb] = bgOf(key);
  if (!rgb) return 0;
  const [r, g, b] = rgb;
  let n = 0;
  for (let i = 0; i < width * height; i += 1) {
    const j = i * 4;
    if (data[j] === r && data[j + 1] === g && data[j + 2] === b) n += 1;
  }
  return n;
}

test("默认不动：amount 0 时 isIdentity 为真，且一个字节都不改", () => {
  assert.equal(DEFAULT.amount, 0);
  assert.equal(isIdentity(DEFAULT), true);
  assert.equal(isIdentity({ amount: 50 }), false);

  const src = noiseImage(W, H);
  const work = src.slice();
  const r = fracture(work, W, H, { ...DEFAULT, amount: 0 });
  assert.equal(r.touched, 0);
  assert.equal(r.pieces, 0);
  for (let i = 0; i < src.length; i += 1) {
    assert.equal(work[i], src[i], `第 ${i} 字节被改了`);
  }
});

test("零位移时输出与输入逐字节相同（半像素偏移的回归）", () => {
  // 这一条是给一个真实的坑钉钉子：
  // 双线性取样时若写成 `fx = ux - 0.5`，ux 与像素下标是同一套坐标，
  // 于是 ux === x 也被拆成 x−1 与 x 各半 —— 位移为 0 也在做模糊。
  // 当时实测 shift=0 还改了 155146 字节，整幅发软。
  const src = noiseImage(W, H);
  const work = src.slice();
  fracture(work, W, H, { ...DEFAULT, amount: 100, cell: 30, shift: 0, spin: 0, gap: 0, bevel: 0 });
  let diff = 0;
  for (let i = 0; i < src.length; i += 1) {
    if (work[i] !== src[i]) diff += 1;
  }
  assert.equal(diff, 0, `零位移仍有 ${diff} 字节被改动 —— 取样坐标算错了`);
});

test("块内是刚体搬运：正确位移的残差远小于不位移", () => {
  const src = noiseImage(W, H);
  const work = src.slice();
  fracture(work, W, H, { ...DEFAULT, amount: 100, cell: 30, spin: 0, gap: 0, bevel: 0, shift: 40 });

  // noise 图是唯一能判「这块到底挪没挪对」的夹具：
  // 自然图像里相邻区域颜色相近，随便挪几像素都「看着差不多」，残差判不出来。
  const ratios = [];
  for (let cy = 45; cy < H - 45; cy += 13) {
    for (let cx = 45; cx < W - 45; cx += 13) {
      const m = matchShift(src, work, W, H, cx, cy);
      let zero = 0;
      for (let y = -2; y <= 2; y += 1) {
        for (let x = -2; x <= 2; x += 1) {
          for (let ch = 0; ch < 3; ch += 1) {
            const dv = work[((cy + y) * W + (cx + x)) * 4 + ch] - src[((cy + y) * W + (cx + x)) * 4 + ch];
            zero += dv * dv;
          }
        }
      }
      ratios.push(m.e / Math.max(1, zero));
    }
  }
  const worst = Math.max(...ratios);
  assert.ok(worst < 1, `最差采样点的正确位移残差是零位移的 ${(worst * 100).toFixed(1)}%，不像是刚体搬运`);
});

test("位移按块各异，且整体没有系统性偏移（哈希塌缩的回归）", () => {
  // 另一个真实的坑：hash3 里用 `h * 1274126177` 做 int32 乘法，
  // 结果超过 2^53 被 double 截掉低位，相邻格点哈希塌成少数几个值 ——
  // 实测 126 个采样点只有 3–4 个不同位移，看着像整幅只碎了 3 块。
  // 换成 Math.imul 之后是 40+ 个。
  const src = noiseImage(W, H);
  const work = src.slice();
  fracture(work, W, H, { ...DEFAULT, amount: 100, cell: 30, spin: 0, gap: 0, bevel: 0, shift: 40 });

  const shifts = [];
  for (let cy = 45; cy < H - 45; cy += 13) {
    for (let cx = 45; cx < W - 45; cx += 13) {
      const m = matchShift(src, work, W, H, cx, cy);
      shifts.push(m);
    }
  }
  const uniq = new Set(shifts.map((s) => `${s.dx},${s.dy}`));

  // 位移方向该是四面八方都有：唯一值太少说明哈希塌了
  assert.ok(uniq.size >= 20, `126 个采样点只有 ${uniq.size} 种位移，哈希可能塌缩了`);

  // 均值该接近 0：位移方向随机，不该整体朝一个方向推
  const mx = shifts.reduce((s, r) => s + r.dx, 0) / shifts.length;
  const my = shifts.reduce((s, r) => s + r.dy, 0) / shifts.length;
  assert.ok(Math.abs(mx) < 3, `位移水平均值 ${mx.toFixed(2)} 偏得太多，整幅被推向一侧`);
  assert.ok(Math.abs(my) < 3, `位移垂直均值 ${my.toFixed(2)} 偏得太多`);

  // 标准差要够大：全都挪一样远就不叫碎
  const sd = Math.sqrt(shifts.reduce((s, r) => s + (r.dx - mx) ** 2 + (r.dy - my) ** 2, 0) / shifts.length);
  assert.ok(sd > 5, `位移标准差只有 ${sd.toFixed(2)}，碎块之间区分度不够`);
});

test("碎块之间的缝里是底色，缝越宽底色越多", () => {
  const src = noiseImage(W, H);
  const counts = [];
  for (const gap of [0, 6, 20]) {
    const work = src.slice();
    fracture(work, W, H, { ...DEFAULT, amount: 100, cell: 30, gap, bevel: 0 });
    counts.push(bgCount(work, W, H, "paper"));
  }
  assert.ok(counts[0] > 0, "不留缝也该有一点底色（块被推开本身就会露底）");
  assert.ok(counts[1] > counts[0], `gap 6 的底色该比 gap 0 多：${counts[1]} vs ${counts[0]}`);
  assert.ok(counts[2] > counts[1], `gap 20 的底色该比 gap 6 多：${counts[2]} vs ${counts[1]}`);
  // 数量级合理：gap 20 / cell 30 露三成左右，不该是九成（那就成了碎到没了）
  assert.ok(counts[2] / (W * H) < 0.6, "底色占了六成以上，画面基本没了");
});

test("透空底：缝里是透明像素，不是黑色", () => {
  const src = noiseImage(W, H);
  const work = src.slice();
  fracture(work, W, H, { ...DEFAULT, amount: 100, cell: 30, gap: 20, bg: "none" });
  let transparent = 0;
  for (let i = 0; i < W * H; i += 1) {
    if (work[i * 4 + 3] === 0) transparent += 1;
  }
  assert.ok(transparent > 0, "bg=none 该出透明像素");
  // 透明处的 RGB 该是 0，不是留着底色的黑
  for (let i = 0; i < W * H; i += 1) {
    if (work[i * 4 + 3] === 0) {
      assert.equal(work[i * 4], 0);
      break;
    }
  }
});

test("画面真的被写进去了：不是一片底色（首次调用就失效的回归）", () => {
  // 这条钉的是一个真实现过的坑，而且它能让全部 14 条测试同时通过：
  // lattice() 排在 ensure() 之前，第一次调用时 GX 长度是 0，
  // TypedArray 越界赋值**静默失败**（不抛错也不写），于是所有格点都停在原点，
  // second === best → EDGE 恒 0 → 缝与断面失效；
  // 更早一轮（按像素遍历的版本）还会因为 BOX_* 没分配而一个像素都不写，
  // 整幅只剩底色，touched = 0。
  //
  // 所以这里不看参数、不看块数，只问一句「有几种颜色、有多少像素被写过」。
  const src = noiseImage(W, H);
  const work = src.slice();
  // 关键：这是本进程里**第一次**调用，缓冲全是空的 —— 正好复现那个顺序问题
  const r = fracture(work, W, H, { ...DEFAULT, amount: 100, cell: 18 });

  assert.ok(r.touched > W * H * 0.5, `只写了 ${r.touched} / ${W * H} 个像素，画面大部分没内容`);

  const uniq = new Set();
  for (let i = 0; i < W * H; i += 1) {
    const j = i * 4;
    uniq.add((work[j] << 16) | (work[j + 1] << 8) | work[j + 2]);
    if (uniq.size > 500) break;
  }
  assert.ok(uniq.size > 500, `整幅只有 ${uniq.size} 种颜色，只剩底色了`);

  // 底色不能占满：碎块盖回来之后应该只剩两三成
  const bg = bgCount(work, W, H, "paper");
  assert.ok(bg / (W * H) < 0.5, `底色占了 ${((bg / (W * H)) * 100).toFixed(0)}%，碎块没盖回来`);
  assert.ok(bg > 0, "一点底色都没有，缝没露出来");
});

test("cell 越小碎块越多，严格单调", () => {
  const src = noiseImage(W, H);
  const pieces = [];
  for (const cell of [6, 12, 24, 48]) {
    const work = src.slice();
    const r = fracture(work, W, H, { ...DEFAULT, amount: 100, cell });
    pieces.push(r.pieces);
  }
  for (let i = 1; i < pieces.length; i += 1) {
    assert.ok(pieces[i] < pieces[i - 1], `cell 变大碎块反而变多：${pieces[i - 1]} → ${pieces[i]}`);
  }
  assert.ok(pieces[0] > 300, `cell 6 只出 ${pieces[0]} 块，太少了`);
});

test("透明像素跳过：原图透明的地方不会被填成底色", () => {
  const src = new Uint8ClampedArray(W * H * 4); // 全透明
  const work = src.slice();
  const r = fracture(work, W, H, { ...DEFAULT, amount: 100, gap: 10 });
  assert.equal(r.pieces, 0, "全透明的图不该有任何碎块");
  assert.equal(r.touched, 0);
  for (let i = 0; i < work.length; i += 1) assert.equal(work[i], 0);
});

test("确定性：同参数跑两遍逐字节相同", () => {
  const a = noiseImage(W, H);
  const b = noiseImage(W, H);
  const r1 = fracture(a, W, H, { ...DEFAULT, amount: 70, cell: 22 });
  const r2 = fracture(b, W, H, { ...DEFAULT, amount: 70, cell: 22 });
  assert.equal(r1.pieces, r2.pieces);
  assert.equal(r1.gapPx, r2.gapPx);
  for (let i = 0; i < a.length; i += 1) assert.equal(a[i], b[i], `第 ${i} 字节不一致`);
});

test("换种子换布局", () => {
  const a = noiseImage(W, H);
  const b = noiseImage(W, H);
  fracture(a, W, H, { ...DEFAULT, amount: 100, seed: 1 });
  fracture(b, W, H, { ...DEFAULT, amount: 100, seed: 999 });
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) if (a[i] !== b[i]) diff += 1;
  assert.ok(diff > a.length * 0.2, "换种子应该明显改变画面");
});

test("normalize 夹住越界值，非法枚举回落默认", () => {
  const n = normalize({ cell: 999, gap: -10, shift: 500, spin: -5, bevel: 900, bg: "彩虹", amount: 200 });
  assert.equal(n.cell, MAX_CELL);
  assert.equal(n.gap, 0);
  assert.equal(n.shift, 100);
  assert.equal(n.spin, 0);
  assert.equal(n.bevel, 100);
  assert.equal(n.bg, DEFAULT.bg);
  assert.equal(n.amount, 100);
  assert.equal(normalize({ cell: 1 }).cell, MIN_CELL);
  assert.equal(normalize(null).cell, DEFAULT.cell);
});

test("预设齐全：参数都在合法范围内，且 none 是恒等", () => {
  assert.ok(PRESETS.length >= 5);
  for (const p of PRESETS) {
    const n = normalize(p);
    assert.ok(n.amount >= 0 && n.amount <= 100, `${p.key} 的 amount 越界`);
    assert.ok(n.cell >= MIN_CELL && n.cell <= MAX_CELL, `${p.key} 的 cell 越界`);
    assert.ok(BACKGROUNDS.some(([k]) => k === n.bg), `${p.key} 的 bg 不认识`);
  }
  assert.equal(isIdentity(presetOf("none")), true, "「不做」预设必须是恒等");
  // 其余预设都该真的动画面
  for (const p of PRESETS) {
    if (p.key === "none") continue;
    assert.equal(isIdentity(p), false, `${p.key} 该有效果`);
  }
  assert.equal(presetOf("不存在").key, PRESETS[0].key, "未知预设回落到第一档");
});

test("退化输入不炸", () => {
  assert.equal(fracture(null, W, H, DEFAULT).touched, 0);
  assert.equal(fracture(new Uint8ClampedArray(0), 0, 0, DEFAULT).touched, 0);
  assert.equal(fracture(new Uint8ClampedArray(10), W, H, DEFAULT).touched, 0);
  const tiny = new Uint8ClampedArray(4);
  tiny[3] = 255;
  const r = fracture(tiny, 1, 1, { ...DEFAULT, amount: 100 });
  assert.ok(r.touched >= 0, "1×1 的图像不该抛异常");
  // 参数全给垃圾值也得出结果
  const work = noiseImage(40, 40);
  const r2 = fracture(work, 40, 40, { amount: "x", cell: null, gap: {}, bg: 7 });
  assert.ok(r2.touched >= 0);
});

test("性能：1200×900 在 3 秒内", () => {
  const big = new Uint8ClampedArray(1200 * 900 * 4);
  for (let i = 0; i < big.length; i += 4) {
    big[i] = 200;
    big[i + 1] = 120;
    big[i + 2] = 60;
    big[i + 3] = 255;
  }
  const t0 = Date.now();
  const r = fracture(big, 1200, 900, { ...DEFAULT, amount: 100, cell: 14 });
  const ms = Date.now() - t0;
  assert.ok(r.pieces > 100);
  assert.ok(ms < 3000, `1200×900 花了 ${ms}ms`);
});
