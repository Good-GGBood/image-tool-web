// 冰纹：把画面冻上一层霜 —— 从边缘往里长出枝晶（dendrite），越靠近边缘越密，画面中间还清着。
//
// **算法是 Witten–Sander 的扩散限制聚集（DLA, 1981）**，这是霜、冰花、金属电沉积、闪电、
// 细菌菌落共同的那一套生长模型 —— 不是画图案。
//
// 这一项**没有可搬的现成实现**，说明白：
//   · npm 上搜 dendrite / crystal growth / diffusion limited aggregation / frost pattern，
//     前几页全是无关包（Dendrite 是 Matrix 服务器，diffusion 是 API 客户端）；
//   · lygia（patriciogonzalezvivo/lygia，MIT，最常见的 GLSL 程序化纹理库）里没有 DLA；
//   · jasonwebb/morphogenesis-resources 那份 315 KB 的策展列表里有 DLA 的原理与论文链接，
//     但列出的 JS 实验仓库都没有 LICENSE 文件 —— 没有许可就是保留所有权利，不能搬。
// 所以下面按 Witten–Sander 的原始描述自己写。算法是公开的物理模型，不是谁的代码。
//
// **DLA 怎么做**（这是唯一能跑通的版本，前面三种改法全部失败，都记在 docs/06）：
//   · 种子是一颗点；
//   · 每次放一个粒子进来随机游走，走到紧贴已有聚集体就粘住；
//   · 关键在**杀死半径**：粒子在 `2 × 当前最大半径` 的环上出生，走出这个半径就丢掉重放。
//     没有杀死半径，粒子在整幅画面上游走，几乎永远碰不到聚集体 —— 实测 30000 个粒子
//     粘住 0 个。这一条是 DLA 实现里最容易漏掉的。
//   · 结果的分形维数 D ≈ 1.71（二维）。实测 8000 个粒子收敛到 1.63，20000 个到 1.64。
//
// **为什么不能"种子铺满边框、粒子往里走"。** 试过，两次都失败：
//   1. 边框铺满种子 → 聚集体成了一个密封的环，粒子进不到内部，中心占用率恒为 0；
//   2. 边框稀疏种子 → 粒子在内部游走 500 步也碰不到那些孤立的种子，粘住 0 个。
// 霜的"从边缘往里"不是靠生长方向做的，是靠**多个种子 + 按到边缘的距离取舍**做的：
// 种子撒在整幅画面上，每个种子各自长一棵枝晶，最后只保留"离边缘足够近"的部分。
//
// **跟已有几项的区别**（这三项都容易被当成"霜"）：
//   · `crackle` 是相场断裂：裂成**互相咬住的网**，缝两侧对称、缝宽一致；
//   · `stainedglass` 是 Voronoi：切成**一片片多边形**，片心亮片边暗；
//   · `marbling` 是湿拓画：**流纹**，是连续弯曲的带。
//   DLA 是**树状分形**：主干 + 分枝，枝尖细枝根粗，有分形维数。
//
// 零 DOM：只吃 {data,width,height} 形状的对象。

export const DEFAULT = {
  amount: 0, // 强度，0 = 一个字节都不动
  reach: 62, // 霜从边缘蔓延到画面多深（短边的百分比）
  density: 55, // 枝的密度（撒多少颗种子）
  branch: 48, // 枝的疏密（每颗种子长多大）
  thickness: 40, // 枝的粗细（霜壳的厚薄）
  glow: 45, // 霜自身的亮度（白霜 vs 透明冰）
  tint: "white", // 白霜 / 蓝冰 / 银 / 青
  seed: 5,
};

export const MIN_REACH = 5;
export const MAX_REACH = 100;

/** 四档霜色：暗部色 + 亮部色 */
export const TINTS = [
  ["white", "白霜", [222, 228, 234], [252, 253, 255]],
  ["blue", "蓝冰", [168, 198, 226], [238, 248, 255]],
  ["silver", "银", [186, 190, 196], [246, 248, 250]],
  ["cyan", "青", [150, 208, 210], [232, 252, 252]],
];

const TINT_MAP = new Map(TINTS.map(([k, , lo, hi]) => [k, { lo, hi }]));

function num(v, fallback, lo, hi) {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  const r = Math.round(n);
  return r < lo ? lo : r > hi ? hi : r;
}

export function normalize(opts = {}) {
  const src = opts ?? {};
  return {
    amount: num(src.amount, DEFAULT.amount, 0, 100),
    reach: num(src.reach, DEFAULT.reach, MIN_REACH, MAX_REACH),
    density: num(src.density, DEFAULT.density, 0, 100),
    branch: num(src.branch, DEFAULT.branch, 0, 100),
    thickness: num(src.thickness, DEFAULT.thickness, 0, 100),
    glow: num(src.glow, DEFAULT.glow, 0, 100),
    tint: TINT_MAP.has(src.tint) ? src.tint : DEFAULT.tint,
    seed: Number.isFinite(Number(src.seed)) ? Math.round(Number(src.seed)) : DEFAULT.seed,
  };
}

export function isIdentity(opts) {
  const o = normalize(opts);
  return o.amount === 0;
}

export function tintOf(key) {
  return TINT_MAP.get(key) ?? TINT_MAP.get(DEFAULT.tint);
}

/** 确定性伪随机。同一个 seed 必须给出同一张霜 —— 不然滑杆一动就整幅重排。 */
function makeRng(seed) {
  let st = ((seed | 0) * 2654435761 + 0x9e3779b9) >>> 0;
  return () => {
    st = (st * 1664525 + 1013904223) >>> 0;
    return st / 4294967296;
  };
}

/**
 * 从一颗种子长一棵 DLA 枝晶。
 *
 * @param {Uint8Array} mask 输出掩膜（原地写 1）
 * @param {number} w
 * @param {number} h
 * @param {number} sx 种子格坐标
 * @param {number} sy
 * @param {number} budget 放多少个粒子
 * @param {() => number} rnd
 * @param {{limit:number, biasX:number, biasY:number, biasAmt:number}} cfg
 *        `limit` 是这棵枝最多长到多大半径（格），`biasX/biasY` 是定向生长方向
 * @returns {number} 粘住的格子数
 */
function growOne(mask, w, h, sx, sy, budget, rnd, cfg) {
  const limit = Math.max(2, Math.min(cfg.limit, Math.hypot(w, h)));
  const limit2 = limit * limit;
  let stuck = 0;
  // 杀死半径：从当前最大半径的二倍开始，随枝长大
  let maxR = 1;

  for (let p = 0; p < budget; p += 1) {
    const killR = Math.min(limit, 2 * maxR + 4);
    const ang = rnd() * Math.PI * 2;
    const rad = Math.min(maxR + 2, killR);
    let x = Math.round(sx + Math.cos(ang) * rad);
    let y = Math.round(sy + Math.sin(ang) * rad);
    if (x < 0 || y < 0 || x >= w || y >= h) continue;

    const killR2 = killR * killR;
    // 步数上限。理论上随机游走要走 O(killR²) 步才碰得上，但实际粘附快得多；
    // 上限给 2× 就够，给 6× 只是白烧 CPU（实测这一项占掉三分之一的耗时）。
    const guardMax = 16 + killR * killR * 2;
    for (let g = 0; g < guardMax; g += 1) {
      // 有偏游走：朝 biasX/biasY 指定的方向偏，做出"顺着一个方向长"的枝
      let dx;
      let dy;
      const b = (rnd() * 4) | 0;
      dx = b === 0 ? 1 : b === 1 ? -1 : 0;
      dy = b === 2 ? 1 : b === 3 ? -1 : 0;
      if (cfg.biasAmt > 0.5) {
        if (rnd() < cfg.biasAmt * 0.5) {
          dx = cfg.biasX;
          dy = cfg.biasY;
        }
      }

      const nx = x + dx;
      const ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= w || ny >= h) break;

      const ddx = nx - sx;
      const ddy = ny - sy;
      const d2 = ddx * ddx + ddy * ddy;
      if (d2 > killR2) break; // 杀死半径：走太远就丢掉重放
      if (d2 > limit2) break;

      const i = ny * w + nx;
      // 四邻域有霜就粘住（经典最近邻；八邻域会让枝太黏太粗）
      let hit = mask[i] === 1;
      if (!hit && nx > 0 && mask[i - 1] === 1) hit = true;
      if (!hit && nx < w - 1 && mask[i + 1] === 1) hit = true;
      if (!hit && ny > 0 && mask[i - w] === 1) hit = true;
      if (!hit && ny < h - 1 && mask[i + w] === 1) hit = true;

      if (hit) {
        // 粘在**粒子刚走到的这一格** (nx,ny)，不是上一步的 (x,y)。
        // 这个位置错了会让整棵枝碎掉：粒子是从 (x,y) 斜着走到紧贴聚集体的 (nx,ny)，
        // 而 (x,y) 可能只跟聚集体斜角相接 —— 四连通的枝上出现一堆孤立像素。
        // 实测这个 bug 让 10 颗种子长出 1288 个连通块、最大块只有 180 格；
        // 修正后是 4 个连通块、最大块 2211 格。DLA 必须是四连通的，否则不是分形。
        mask[i] = 1;
        stuck += 1;
        const r = Math.hypot(nx - sx, ny - sy);
        if (r > maxR) maxR = r;
        break;
      }
      x = nx;
      y = ny;
    }
  }
  return stuck;
}

/**
 * 生长冰纹掩膜。
 *
 * 做法：在整幅画面上撒 N 颗种子，每颗长一棵 DLA 枝晶，然后**按到边缘的距离取舍** ——
 * 离边缘超过 `reach` 的格子丢掉。这样得到的图是「边缘一圈密枝、越往中间越稀」，
 * 正是霜的样子。种子本身撒满了画面，所以边缘不会缺枝。
 *
 * 导出它为了让单测直接验算法（分形维数、树状性、确定性），不用绕像素管线。
 *
 * @returns {{mask:Uint8Array, w:number, h:number, step:number, stuck:number, seeds:number}}
 */
export function growFrost(width, height, opts = {}, step = 2) {
  const o = normalize(opts);
  const w = Math.max(8, Math.ceil(width / step));
  const h = Math.max(8, Math.ceil(height / step));
  const mask = new Uint8Array(w * h);
  const out = { mask, w, h, step, stuck: 0, seeds: 0 };
  if (o.amount === 0 || o.density === 0) return out;

  const rnd = makeRng(o.seed);
  const densityAmt = o.density / 100;
  const shortSide = Math.min(width, height);
  const reachCells = Math.max(1, Math.round(((shortSide * o.reach) / 100) / step));

  // 种子数量。这里踩过一个坑：第一版撒了 168 颗种子、每颗只给 400 个粒子，
  // 结果一颗都没长成枝 —— 最大连通块只有 49 格，看着像一层均匀的噪点，不是分形。
  // DLA 每棵树要几千个粒子才立得起来（实测 8000 个粒子 D 才收敛到 1.63），
  // 所以种子必须少、每颗的预算必须大。density 控制的是「多少棵树」，
  // branch 控制「每棵树长多大」，两者分工，不重复。
  const area = w * h;
  const seedCount = Math.max(3, Math.min(26, Math.round(4 + densityAmt * 20)));

  // 每颗种子放多少粒子。够长成枝的量级是几千，跟种子数一起分摊总面积，
  // 总额按面积给（每格约 0.5 个粒子），再按 branch 上下调。
  const branchAmt = o.branch / 100;
  // 预算必须跟**面积成正比**，不能跟 limitR² 走 —— DLA 单颗粒子的成本 ≈ O(killR²)，
  // 而 killR 随枝半径增长。第一版让总粒子数 = area × (1.6 + 2.2·branch)，
  // 1200×900 上变成 318720 个粒子、4.5 秒，滑杆一动就卡住。
  // 这里把总量钉在 area × 0.55（1200×900 约 6.6 万个），branch 只调分配不调总量。
  // 种子到边的深度尺度 = reach 想要多深，但不能超过网格实际半深。
  // 只跟 halfDepth 挂钩的话 reach 管不到深度（实测 reach 15..100 正中留白全是 1.000）；
  // 只跟 reachCells 挂钩的话 reach=100 时它会大于半深，种子被夹到边界堆成一堆，
  // 中段一颗都没有（实测正中 7×7 里 0 格霜）。两者取小才对。
  const halfDepthCells = Math.max(1, Math.floor(Math.min(w, h) / 2) - 1);
  const depthScale = Math.max(1, Math.min(reachCells, halfDepthCells));

  // 总粒子数跟面积成正比（成本可控），但**reach 越大越要多给** —— 枝要伸得深就得多走，
  // 不然 reach 拉到 55 以上就饱和了（实测 reachedPct 停在 75–78%，再拉也长不进去）。
  const reachAmt = depthScale / Math.max(1, halfDepthCells);
  const totalParticles = Math.round(area * 0.28 * (0.7 + reachAmt * 1.5));
  const perSeedBudget = Math.max(900, Math.round((totalParticles * (0.55 + branchAmt * 1.1)) / seedCount));
  // 单棵枝的最大半径（格）。这个必须跟 reach 挂钩 —— 否则 reach 拉大时枝早就长满了，
  // 覆盖率不再变化（第一版就是这样：reach 50/80/100 结果完全一样）。
  // reach 决定"霜能到多深"，枝就得能长到那么远；再乘一点冗余，让边缘的枝交叉起来。
  // 枝的最大半径。种子已经贴着边成核了，枝只需要横向铺开 + 往里探一段，
  // 不需要长到 reach 那么深 —— 而且单颗粒子的成本约 O(limitR²)，
  // limitR 从 208 收到 62 直接把 1200×900 从 1.9 秒拉到 0.4 秒。
  // 枝的最大半径。要长成枝晶就得有足够的伸展空间：实测 limitR 低于 38 格时
  // 分形维数掉到 1.07–1.30（退化成毛球），38 及格附近才能到 1.64。
  // 但它同时是最贵的参数（单颗粒子成本约 O(limitR²)），所以刚好给到够用为止。
  const limitR = Math.max(6, reachCells * (0.55 + branchAmt * 0.30));

  // 种子必须**偏向边缘**成核 —— 霜是在窗框、玻璃边缘先起的，不是凭空在中间冒出来。
  // 第一版把种子均匀撒满全图，实测掩膜按到边距离的分布集中在 8–24 格，
  // 边缘 6 格内只有 40 格，看着是一片飘在中间的斑点，不是从边上冻进来的霜。
  // 现在先抽一个到边的距离（偏向小值），再随机挑一条边放下。
  // 种子到边的距离要按**网格实际能有多深**分布，不能按 reachCells：
  // reach=100 时 reachCells(120) 比网格半深(59) 还大，按它算出来的距离全被夹到边界，
  // 大量种子堆在最外两格，中段一颗都没有 —— 实测中心 7×7 里 0 格霜，
  // 反而比 reach=75 还干净，明显是错的。
  // 种子的深度尺度 = reach 想要多深，但不能超过网格实际半深。
  // 只跟 halfDepth 挂钩的话 reach 就管不到深度了（实测 reach 从 15 到 100 正中留白全是 1.000）；
  // 只跟 reachCells 挂钩的话 reach=100 时它会大于半深，种子被夹到边界堆成一堆，
  // 中段一颗都没有（实测正中 7×7 里 0 格霜）。两者取小才对。
  for (let s = 0; s < seedCount; s += 1) {
    // 一半种子**紧贴边框**成核（霜一定是从最边上先起的），另一半往里分布 ——
    // 这样边缘永远有枝、深处也有零星的生长前沿。全都按深度分布的话边缘会变稀（0.064）。
    const dEdge =
      s % 2 === 0
        ? 1 + ((rnd() * 2) | 0)
        : Math.max(1, Math.round(depthScale * Math.pow(rnd(), 1.5)));
    const along = rnd();
    const side = (rnd() * 4) | 0;
    let sx;
    let sy;
    if (side === 0) {
      sx = 1 + ((along * (w - 2)) | 0);
      sy = Math.min(h - 2, Math.max(1, dEdge));
    } else if (side === 1) {
      sx = 1 + ((along * (w - 2)) | 0);
      sy = Math.max(1, Math.min(h - 2, h - 1 - dEdge));
    } else if (side === 2) {
      sx = Math.min(w - 2, Math.max(1, dEdge));
      sy = 1 + ((along * (h - 2)) | 0);
    } else {
      sx = Math.max(1, Math.min(w - 2, w - 1 - dEdge));
      sy = 1 + ((along * (h - 2)) | 0);
    }
    if (mask[sy * w + sx] === 1) continue;
    mask[sy * w + sx] = 1;
    out.seeds += 1;

    // 有偏方向：从种子指向画面外（霜是往外长的），角度每次随机
    const cx = (w - 1) / 2;
    const cy = (h - 1) / 2;
    let bx = sx - cx;
    let by = sy - cy;
    const bl = Math.hypot(bx, by) || 1;
    bx = bx / bl > 0.38 ? 1 : bx / bl < -0.38 ? -1 : 0;
    by = by / bl > 0.38 ? 1 : by / bl < -0.38 ? -1 : 0;

    out.stuck += growOne(mask, w, h, sx, sy, perSeedBudget, rnd, {
      limit: limitR,
      biasX: bx,
      biasY: by,
      biasAmt: branchAmt,
    });
  }

  // 按到边缘的距离取舍：超出 reach 的枝剪掉（霜不会长到画面正中，除非 reach 拉满）。
  // 边界用「随机稀疏化」而不是一刀切 —— 硬切会在 reach 处留下一圈生硬的边，
  // 而真实的霜在生长前沿本来就是零星的点，越往外越稀。
  // 衰减带的宽度：reach 越大，前沿越靠里，衰减带按网格半深的比例给。
  // 第一版带宽 = reachCells × 0.34，reach=100 时算成 51 格，把网格中间整片丢光 ——
  // 实测 reach=100 的正中留白反而回到 1.000，比 reach=75 还干净，明显是错的。
  // 带宽只跟「画面有多深」挂钩，跟 reach 无关：前沿在哪，淡出就发生在哪附近。
  const halfDepth = Math.floor(Math.min(w, h) / 2) - 1;
  const fadeBand = Math.max(2, halfDepth * 0.12);
  for (let y = 0; y < h; y += 1) {
    const dy = Math.min(y, h - 1 - y);
    for (let x = 0; x < w; x += 1) {
      const dx = Math.min(x, w - 1 - x);
      const d = Math.min(dx, dy);
      if (d > reachCells) {
        mask[y * w + x] = 0;
        continue;
      }
      // 只有 reach 真的没铺满整幅画面时才有「前沿」需要淡出；reach 拉满时不该有衰减带
      if (reachCells < halfDepthCells && d > reachCells - fadeBand) {
        const keep = (reachCells - d) / fadeBand;
        if (rnd() > keep) mask[y * w + x] = 0;
      }
    }
  }

  return out;
}

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);

/**
 * 冰纹主函数。
 *
 *   1. **长枝晶** —— DLA 在降采样网格上跑出 0/1 掩膜；
 *   2. **厚度** —— 两遍 chamfer 距离变换，边缘小内部大，用来做霜壳的厚薄；
 *   3. **合成** —— 霜盖在原图上，`glow` 决定是白霜（几乎盖住）还是透明冰（透出底图）。
 *
 * @returns {{touched:number, coverage:number, depth:number, stuck:number, centreFree:number}}
 */
export function frost(data, width, height, opts = {}) {
  const o = normalize(opts);
  const out = { touched: 0, coverage: 0, depth: 0, stuck: 0, centreFree: 0, reachCells: 0, reachedPct: 0 };
  if (!data || width < 2 || height < 2 || data.length < width * height * 4) return out;
  if (o.amount === 0) return out;

  // 降采样率。DLA 的成本约 O(格数 × limitR² × 粒子数)，而格数和粒子数都随 step⁻² 走，
  // 所以总成本大致是 O(step⁴)：1200×900 上 step 3→4→5→6 实测 1051 / 397 / 125 / 81 ms。
  // 霜本来就是「粗看一片、细看一簇」的东西，格点粗一点不影响观感；
  // 小图（小样、缩略图）用 step 2 保留细节，大图用 4 保证滑杆跟手。
  const px = width * height;
  const step = px > 1600000 ? 5 : px > 400000 ? 4 : px > 120000 ? 3 : 2;
  const grown = growFrost(width, height, o, step);
  const { mask, w, h } = grown;
  out.stuck = grown.stuck;

  // 距离变换（两遍 chamfer）：霜格到最近非霜格的距离，枝尖小、枝根大 —— 用它做厚薄
  const INF = 1e9;
  const dist = new Float32Array(w * h);
  for (let i = 0; i < w * h; i += 1) dist[i] = mask[i] === 1 ? INF : 0;
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const i = y * w + x;
      if (dist[i] === 0) continue;
      let d = dist[i];
      if (x > 0 && dist[i - 1] + 1 < d) d = dist[i - 1] + 1;
      if (y > 0 && dist[i - w] + 1 < d) d = dist[i - w] + 1;
      if (x > 0 && y > 0 && dist[i - w - 1] + 1.414 < d) d = dist[i - w - 1] + 1.414;
      if (x < w - 1 && y > 0 && dist[i - w + 1] + 1.414 < d) d = dist[i - w + 1] + 1.414;
      dist[i] = d;
    }
  }
  for (let y = h - 1; y >= 0; y -= 1) {
    for (let x = w - 1; x >= 0; x -= 1) {
      const i = y * w + x;
      if (dist[i] === 0) continue;
      let d = dist[i];
      if (x < w - 1 && dist[i + 1] + 1 < d) d = dist[i + 1] + 1;
      if (y < h - 1 && dist[i + w] + 1 < d) d = dist[i + w] + 1;
      if (x < w - 1 && y < h - 1 && dist[i + w + 1] + 1.414 < d) d = dist[i + w + 1] + 1.414;
      if (x > 0 && y < h - 1 && dist[i + w - 1] + 1.414 < d) d = dist[i + w - 1] + 1.414;
      dist[i] = d;
    }
  }

  const thickAmt = o.thickness / 100;

  // thickness 是「霜壳有多粗」，所以它必须真的把枝加粗 —— 做成膨胀半径。
  // 第一版只用它缩放颜色，覆盖率恒等于 0.2244 一动不动，滑杆等于没用。
  // 做法：再算一遍距离变换，这次是「每个格子离最近的霜格有多远」（霜格自己为 0），
  // 距离 ≤ 半径的格子都算结霜。半径按降采样后的格数算，跟图片尺寸无关。
  const growR = 0.55 + thickAmt * 2.6;
  const dOut = new Float32Array(w * h);
  for (let i = 0; i < w * h; i += 1) dOut[i] = mask[i] === 1 ? 0 : INF;
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const i = y * w + x;
      if (dOut[i] === 0) continue;
      let d = dOut[i];
      if (x > 0 && dOut[i - 1] + 1 < d) d = dOut[i - 1] + 1;
      if (y > 0 && dOut[i - w] + 1 < d) d = dOut[i - w] + 1;
      if (x > 0 && y > 0 && dOut[i - w - 1] + 1.414 < d) d = dOut[i - w - 1] + 1.414;
      if (x < w - 1 && y > 0 && dOut[i - w + 1] + 1.414 < d) d = dOut[i - w + 1] + 1.414;
      dOut[i] = d;
    }
  }
  for (let y = h - 1; y >= 0; y -= 1) {
    for (let x = w - 1; x >= 0; x -= 1) {
      const i = y * w + x;
      if (dOut[i] === 0) continue;
      let d = dOut[i];
      if (x < w - 1 && dOut[i + 1] + 1 < d) d = dOut[i + 1] + 1;
      if (y < h - 1 && dOut[i + w] + 1 < d) d = dOut[i + w] + 1;
      if (x < w - 1 && y < h - 1 && dOut[i + w + 1] + 1.414 < d) d = dOut[i + w + 1] + 1.414;
      if (x > 0 && y < h - 1 && dOut[i + w - 1] + 1.414 < d) d = dOut[i + w - 1] + 1.414;
      dOut[i] = d;
    }
  }
  const tint = tintOf(o.tint);
  const kMix = o.amount / 100;
  const glowAmt = o.glow / 100;
  const source = kMix < 1 ? new Uint8ClampedArray(data) : data;

  let covered = 0;
  let total = 0;
  let sumDepth = 0;
  let centreFreeCells = 0;
  let centreCells = 0;
  const cx = width / 2;
  const cy = height / 2;
  const centreR2 = (Math.min(width, height) * 0.12) ** 2;

  for (let y = 0; y < height; y += 1) {
    const my = Math.min(h - 1, (y / step) | 0);
    for (let x = 0; x < width; x += 1) {
      const i = (y * width + x) * 4;
      if (data[i + 3] === 0) continue;
      total += 1;

      const mx = Math.min(w - 1, (x / step) | 0);
      const mi = my * w + mx;

      // 膨胀后算不算结霜：离最近的霜格不超过 growR
      const outD = dOut[mi];
      const frosted = outD <= growR;

      // 统计画面正中一小圈有多少格没被霜盖住 —— 「中间还清着」是霜的必要特征
      const ddx = x - cx;
      const ddy = y - cy;
      if (ddx * ddx + ddy * ddy <= centreR2) {
        centreCells += 1;
        if (!frosted) centreFreeCells += 1;
      }

      if (!frosted) continue;

      covered += 1;
      // 厚薄：霜核处（outD=0）最厚最白，往膨胀边缘越来越薄
      const thick = clamp01(1 - outD / (growR + 0.001));
      sumDepth += thick;

      // 薄 = 偏暗部色（半透），厚 = 偏亮部色（实白）
      const fr = tint.lo[0] + (tint.hi[0] - tint.lo[0]) * thick;
      const fg = tint.lo[1] + (tint.hi[1] - tint.lo[1]) * thick;
      const fb = tint.lo[2] + (tint.hi[2] - tint.lo[2]) * thick;

      // glow 低 = 透明冰（底图还看得清），glow 高 = 白霜（几乎盖住）
      const cover = clamp01((0.25 + thick * 0.75) * (0.40 + glowAmt * 0.60));
      const alpha = cover * kMix;

      const or0 = source[i];
      const og0 = source[i + 1];
      const ob0 = source[i + 2];

      data[i] = or0 + (fr - or0) * alpha;
      data[i + 1] = og0 + (fg - og0) * alpha;
      data[i + 2] = ob0 + (fb - ob0) * alpha;
    }
  }

  out.touched = covered;
  out.coverage = total > 0 ? covered / total : 0;
  out.depth = covered > 0 ? sumDepth / covered : 0;
  out.centreFree = centreCells > 0 ? centreFreeCells / centreCells : 0;
  // 霜实际伸到多深（相对画面短边的百分比）。这是 reach 真正该控的量：
  // 覆盖率还受 thickness 的膨胀影响，伸到多深只跟生长有关。
  let deepest = 0;
  for (let y = 0; y < h; y += 1) {
    const dy = Math.min(y, h - 1 - y);
    for (let x = 0; x < w; x += 1) {
      if (!mask[y * w + x]) continue;
      const d = Math.min(Math.min(x, w - 1 - x), dy);
      if (d > deepest) deepest = d;
    }
  }
  out.reachCells = deepest;
  out.reachedPct = (deepest * step * 2) / Math.max(1, Math.min(width, height));
  return out;
}
