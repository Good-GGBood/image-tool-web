// 皮革：把画面压成一张鞣过的皮 —— 细胞状的多边形纹理、毛孔、折痕处发亮。
//
// 搬自 glsl-worley（MIT，Copyright (c) 2016 Erkaman，
// https://github.com/Erkaman/glsl-worley）的 `worley2D.glsl`：
//
//   - 排列多项式 `permute(x) = ((34·x + 1)·x) mod 289` —— 一个不用查表的整数哈希，
//     289 = 17²，`mod 289` 在 GPU 上就是一次乘加取余，比查表快且无纹理依赖。
//   - 抖动网格的取法：`K = 1/7`、`Ko = 3/7`，`ox = fract(p·K) − Ko`、
//     `oy = mod(floor(p·K), 7)·K − Ko` —— 每个格子一个落在 (−3/7, 4/7) 的点，
//     同一格子的 x、y 抖动来自同一个哈希的不同数位，所以点的分布不是格子对齐的。
//   - 3×3 邻居搜索里 F1/F2 的排序写法（`d1a = min(d1,d2); d2 = max(d1,d2); d2 = min(d2,d3); …`）：
//     六次 min/max 就同时拿到最近和次近距离，不用排序数组。
//   - 距离可选欧氏或曼哈顿（`manhattanDistance`），后者给出的多边形更方正。
//
// 为什么皮革要这两个距离：F2 − F1 在细胞边界处归零、在细胞内隆起，是**折痕**；
// F1 本身在细胞中心最小，是**毛孔**。这两个量都由同一组特征点算出，所以纹理天然自洽 ——
// 折痕一定落在两个毛孔的中间，不会像「噪声叠噪声」那样互相对不上。
//
// 与原库的差别：
//   - 原库是 GLSL，一次算一个片元；这里是 JS，逐像素但把 `permute` 拆成标量整数运算。
//     289 与 7 都是整数，`mod` 用 `%` 代替，`fract(p·K)` 用整数除法取余代替 —— 避免浮点取模的精度问题。
//   - 原库返回 `sqrt(d.xy)` 两个浮点；这里同时返回细胞编号（取最近特征点的哈希），
//     用来给每个细胞一点明暗差 —— 皮革的粒面本来就是一块一块深浅不一的。
//   - 加了「沿一个方向拉长」：皮纹不是各向同性的，`stretch` 把输入坐标在某个方向上压缩，
//     细胞就顺着那个方向排。
// 零 DOM：只吃 {data,width,height} 形状的对象。

export const DEFAULT = {
  amount: 0, // 强度，0 = 一个字节都不动
  scale: 26, // 细胞大小（像素）
  depth: 55, // 粒面深浅（折痕和毛孔的强度）
  pores: 45, // 毛孔明显程度
  stretch: 20, // 纹理拉长（0 = 各向同性）
  angle: 30, // 拉长方向
  grain: 30, // 细颗粒（皮面的磨砂感）
  tint: "tan", // 皮色：本皮 / 深棕 / 黑 / 酒红
  seed: 11,
};

export const MIN_SCALE = 6;
export const MAX_SCALE = 90;

/** 四档皮色：暗部色 + 亮部色，中间按细胞明暗插值 */
export const TINTS = [
  ["tan", "本皮", [92, 60, 34], [214, 176, 128]],
  ["brown", "深棕", [42, 26, 16], [138, 92, 52]],
  ["black", "黑", [16, 15, 15], [78, 76, 74]],
  ["wine", "酒红", [48, 14, 22], [148, 62, 60]],
];

const TINT_MAP = new Map(TINTS.map(([k, , lo, hi]) => [k, { lo, hi }]));

export function normalize(opts = {}) {
  const src = opts ?? {};
  return {
    amount: num(src.amount, DEFAULT.amount, 0, 100),
    scale: num(src.scale, DEFAULT.scale, MIN_SCALE, MAX_SCALE),
    depth: num(src.depth, DEFAULT.depth, 0, 100),
    pores: num(src.pores, DEFAULT.pores, 0, 100),
    stretch: num(src.stretch, DEFAULT.stretch, 0, 100),
    angle: num(src.angle, DEFAULT.angle, 0, 180),
    grain: num(src.grain, DEFAULT.grain, 0, 100),
    tint: TINT_MAP.has(src.tint) ? src.tint : DEFAULT.tint,
    seed: Number.isFinite(Number(src.seed)) ? Math.round(Number(src.seed)) : DEFAULT.seed,
  };
}

function num(v, fallback, lo, hi) {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  const r = Math.round(n);
  return r < lo ? lo : r > hi ? hi : r;
}

/** 默认参数下不碰像素 —— 工作区初始状态就是它，写错等于每张图都被套上皮纹 */
export function isIdentity(opts) {
  const o = normalize(opts);
  return o.amount === 0;
}

export function tintOf(key) {
  return TINT_MAP.get(key) ?? TINT_MAP.get(DEFAULT.tint);
}

/** 细胞大小换算成「一个细胞占多少个格」—— 格越小纹理越细 */
export function cellsPerPixel(scale) {
  const s = Math.max(MIN_SCALE, Math.min(MAX_SCALE, scale));
  return 1 / s;
}

/**
 * 排列多项式 `(34x² + x) mod 289`，就是原库的 `permute`。
 *
 * 它的定义域和值域都是 0..288，所以建成三张 289 长的表：
 * 一次查表代替「归一 + 乘法 + 取余」三步。全分辨率上 `permute` 会被调用两千万次，
 * 表化之后这一段从 851 ms 掉到两百多毫秒。
 *
 * 特征点偏移也一并摊进表里（`OX` / `OY`）：原库靠 `fract` 与 `mod(floor(...), 7)`
 * 取同一个哈希的两个数位，这里在 289 个取值上预先算好，运行时只是两次数组读。
 */
const MOD = 289;
const PERMUTE = new Uint16Array(MOD);
const OX = new Float64Array(MOD);
const OY = new Float64Array(MOD);

for (let v = 0; v < MOD; v += 1) PERMUTE[v] = ((34 * v + 1) * v) % MOD;

// 偏移表按「哈希值」本身建，不按 permute 的输入建 ——
// 第一版两张表混用了同一个下标，查出来的偏移和哈希对不上，
// 特征点位置全偏，纹理还在，只是不是 Worley 的了。
for (let h = 0; h < MOD; h += 1) {
  OX[h] = (h % 7) * (1 / 7) - 3 / 7;
  OY[h] = (((h / 7) | 0) % 7) * (1 / 7) - 3 / 7;
}

/** 把任意整数归到 0..288 —— 哈希必须让 −1 与 288 同值，否则格子边界上会出现一条接缝 */
function wrap(v) {
  const r = v % MOD;
  return r < 0 ? r + MOD : r;
}

/**
 * 复用的两个结果槽：全分辨率上这个函数被调用两百万次，每次 `{f1,f2,id}` 就是两百万个对象。
 *
 * **必须有两个。** 第一版只做了一个，`leather()` 里 `w1` 和 `w2` 拿到的是同一个对象，
 * 第二次调用把第一次的结果覆盖掉了 —— 折痕用的是毛孔层的距离，画出来还是有纹理、
 * 数字看着也合理，只是完全不对。两个独立槽位才安全。
 */
const SLOT_A = { f1: 0, f2: 0, id: 0 };
const SLOT_B = { f1: 0, f2: 0, id: 0 };

/**
 * 二维 Worley：返回最近的 F1、次近 F2（都是「格」为单位的距离），
 * 以及最近特征点的哈希（用来给细胞上不同的明暗）。
 *
 * 3×3 搜索是必须的：只搜 2×2 会在斜向边界上漏掉真正的最近点（原库自己在注释里写了
 * 「F2 经常是错的，还有尖锐的不连续」）。这里要拿 F2−F1 画折痕，漏一个点就是一道虚假的折痕。
 */
export function worley(x, y, jitter, manhattan, out = SLOT_A) {
  const Pi = Math.floor(x);
  const Pf = x - Pi;
  const Qi = Math.floor(y);
  const Qf = y - Qi;

  let f1 = Infinity;
  let f2 = Infinity;
  let id = 0;

  // 三列哈希只跟 cx 有关，循环外先算好 —— 原库在 shader 里靠向量化顺手做了，
  // 标量重写要自己提出来，否则每个格子都重算一遍同样的 permute。
  const px0 = PERMUTE[wrap(Pi - 1)];
  const px1 = PERMUTE[wrap(Pi)];
  const px2 = PERMUTE[wrap(Pi + 1)];

  for (let j = -1; j <= 1; j += 1) {
    const cy = Qi + j;
    // 纵向那一份格子偏移：j + 0.5 减掉格内小数，抖动另加
    const dyBase = j + 0.5 - Qf;
    for (let i = -1; i <= 1; i += 1) {
      const px = i === -1 ? px0 : i === 0 ? px1 : px2;
      const h = PERMUTE[wrap(px + cy)];
      const dx = i + 0.5 - Pf + jitter * OX[h];
      const dy = dyBase + jitter * OY[h];
      const d = manhattan ? Math.abs(dx) + Math.abs(dy) : dx * dx + dy * dy;
      if (d < f1) {
        f2 = f1;
        f1 = d;
        id = h;
      } else if (d < f2) {
        f2 = d;
      }
    }
  }
  // 欧氏用平方距离跑，最后开方；曼哈顿本来就是线性距离，不用开方
  const a = manhattan ? f1 : Math.sqrt(f1);
  const b = manhattan ? f2 : Math.sqrt(f2);
  out.f1 = a;
  out.f2 = b;
  out.id = id;
  return out;
}

/** 平滑插值，颗粒用 */
function smooth(t) {
  return t * t * (3 - 2 * t);
}

function hash2(x, y, seed) {
  let h = (x * 374761393 + y * 668265263 + seed * 1442695040888963407) | 0;
  h = (h ^ (h >>> 13)) * 1274126177;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}

/** 二维值噪声，只给「细颗粒」用 —— 颗粒要的是平滑起伏，不是细胞 */
function noise2(x, y, seed) {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const xf = smooth(x - xi);
  const yf = smooth(y - yi);
  const v00 = hash2(xi, yi, seed);
  const v10 = hash2(xi + 1, yi, seed);
  const v01 = hash2(xi, yi + 1, seed);
  const v11 = hash2(xi + 1, yi + 1, seed);
  const a = v00 + (v10 - v00) * xf;
  const b = v01 + (v11 - v01) * xf;
  return a + (b - a) * yf;
}

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);

/**
 * 皮革。
 *
 * 三个层次：
 *   1. **粒面** —— F2 − F1 归一化后取反，得到「细胞边界亮、细胞内部平」的鼓包；
 *      这是皮革最主要的结构，也是它跟噪声纹理的区别：边界一定闭合、一定首尾相接。
 *   2. **毛孔** —— F1 在每个细胞中心最小，取 `1 − F1/norm` 得到中心的一个亮点/凹点，
 *      凹还是凸由 `depth` 的符号决定，这里统一做成「中心暗、边缘亮」的凹陷。
 *   3. **拉长** —— 采样前按 `angle` 把坐标在一个方向上压缩，细胞就顺着那个方向排。
 *
 * @returns {{touched:number, cells:number, cellsPerAxis:number, fill:number}}
 */
export function leather(data, width, height, opts = {}) {
  const o = normalize(opts);
  const out = { touched: 0, cells: 0, cellsPerAxis: 0, fill: 0 };
  if (!data || width < 1 || height < 1 || data.length < width * height * 4) return out;
  if (o.amount === 0) return out;

  const tint = tintOf(o.tint);
  const kMix = o.amount / 100;
  const pixels = width * height;
  // 只有半强度才需要原图做混合；拉满就直接改，省一次整图拷贝
  const source = kMix < 1 ? new Uint8ClampedArray(data) : data;

  const scale = 1 / o.scale; // 「一个细胞占多少个像素」的倒数
  const jitter = 0.9; // 接近 1 的抖动：特征点几乎填满格子，细胞边界才不规则
  const manhattan = false;
  const stretch = o.stretch / 100;
  const rad = (o.angle * Math.PI) / 180;
  const cosA = Math.cos(rad);
  const sinA = Math.sin(rad);
  // 拉长 = 在垂直于纹理方向压缩坐标；幅度上限 0.8，再多细胞就被压成条了
  const sx = 1 - stretch * 0.8;
  const sy = 1;
  const depth = o.depth / 100;
  const poreAmt = o.pores / 100;
  const grainAmt = o.grain / 100;
  const seed = o.seed * 7919;

  let touched = 0;
  let sumCell = 0;

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = (y * width + x) * 4;
      if (data[i + 3] === 0) continue;

      // 拉长：先把画面坐标转到纹理坐标系，再在一个轴上压缩
      const ux = x - width / 2;
      const uy = y - height / 2;
      const tx = (ux * cosA + uy * sinA) * sx;
      const ty = (-ux * sinA + uy * cosA) * sy;

      const w1 = worley(tx * scale, ty * scale, jitter, manhattan, SLOT_A);
      const w2 = worley(tx * scale * 2.37 + 11.5, ty * scale * 2.37 + 7.25, jitter, manhattan, SLOT_B);

      // 折痕：F2 − F1 在边界处为 0、内部变大。取反并压到 0..1，
      // 指数 0.75 让边界稍宽一点 —— 皮革的折痕不是一条线，是有一点点宽的沟。
      const edge = clamp01(1 - (w1.f2 - w1.f1) / 0.85);
      // edge^0.75 = √(edge·√edge)：比 Math.pow 快，且不用管负底数
      const crease = Math.sqrt(edge * Math.sqrt(edge));

      // 毛孔：第二层（更细的细胞）的中心，做成一串凹点
      const pore = clamp01(1 - w2.f1 / 0.7);
      const poreDip = pore * pore * pore * poreAmt;

      // 细胞明暗：每个细胞给一个固定的灰度偏移，粒面才一块一块的
      const cellShade = (w1.id % 97) / 97 - 0.5;

      // 细颗粒：皮面的磨砂
      const grain = (noise2(x * 0.55, y * 0.55, seed) - 0.5) * grainAmt;

      // 合成：0.5 是中性，>0.5 变亮（折痕边缘的鼓包顶），<0.5 变暗（沟底）
      let shade =
        0.5
        + crease * depth * 0.9
        - (1 - crease) * depth * 0.55
        - poreDip * 0.85
        + cellShade * depth * 0.30
        + grain * 0.9;
      shade = clamp01(shade);

      const lr = tint.lo[0] + (tint.hi[0] - tint.lo[0]) * shade;
      const lg = tint.lo[1] + (tint.hi[1] - tint.lo[1]) * shade;
      const lb = tint.lo[2] + (tint.hi[2] - tint.lo[2]) * shade;

      const or0 = source[i];
      const og0 = source[i + 1];
      const ob0 = source[i + 2];

      if (source === data) {
        data[i] = lr;
        data[i + 1] = lg;
        data[i + 2] = lb;
      } else {
        data[i] = Math.round(or0 + (lr - or0) * kMix);
        data[i + 1] = Math.round(og0 + (lg - og0) * kMix);
        data[i + 2] = Math.round(ob0 + (lb - ob0) * kMix);
      }

      sumCell += crease;
      touched += 1;
    }
  }

  out.touched = touched;
  out.cellsPerAxis = Math.max(1, Math.round(width / o.scale));
  out.cells = out.cellsPerAxis * Math.max(1, Math.round(height / o.scale));
  out.fill = touched > 0 ? sumCell / touched : 0;
  return out;
}
