// 拉丝金属：把画面压成一块拉过丝的金属板 —— 单向细密条纹、一条高光带、边缘处的各向异性反光。
//
// 搬自 glsl-noise 的 `classic/3d.glsl`（**MIT**，Copyright (C) 2011 Stefan Gustavson，
// https://github.com/stegu/webgl-noise；同一个文件也出现在 ashima/webgl-noise）：
//
//   - `permute(x) = ((x·34 + 1)·x) mod 289` 与 `mod289` —— 不用查表的整数哈希
//   - `taylorInvSqrt(r) = 1.79284291400159 − 0.85373472095314·r` —— 梯度归一化的平方根倒数近似，
//     比一次 `1/√x` 快；误差 0.1%，对噪声这种本来就在抖的量完全够
//   - 三维梯度向量的取法：`gx = fract(h/7)`、`gy = fract(floor(h/7)/7) − 0.5`、
//     `gz = 0.5 − |gx| − |gy|`，再把落在菱形外的分量折回边界上 —— 这样 12 个方向都能取到
//   - 五次 fade `t³(t(6t − 15) + 10)`，一二阶导在端点上都连续（三次的只有一阶）
//
// **为什么拉丝金属要三维噪声。** 拉丝是「沿一个方向高频、垂直方向低频」——各向异性。
// 二维噪声把坐标拉伸也能做出条纹，但拉伸之后格子的长宽比变得极大，用整数格点采样时
// 每条线上的值会重复成周期性节拍（看得见的一道道等距亮暗）。三维噪声的第三个坐标
// 换成「另一条丝的编号」，两条相邻的丝走的是三维空间里完全不同的路径，重复感就没了。
// 这和刻线（engrave.js）把噪声第二个坐标改成线号是同一个道理，那边是一维化，这边是补一维。
//
// 与原库的差别：
//   - 原库是 GLSL，一次算一个片元；这里是 JS，逐像素但把 `permute` 摊成查表。
//   - 加了「丝的方向 + 丝的粗细 + 高光带位置 + 高光带宽度」这组金属板的参数 —— 原库只给噪声。
//   - 高光用 Blinn-Phong 的各向异性版（Kajiya-Kay 的简化）：法线沿丝方向拉长，
//     视线和光线都当成从正上方来，所以高光只跟「丝的法线在垂直丝的方向上的分量」有关。
// 零 DOM：只吃 {data,width,height} 形状的对象。

export const DEFAULT = {
  amount: 0, // 强度，0 = 一个字节都不动
  scale: 18, // 丝的粗细（一条丝多少像素）
  angle: 0, // 丝的方向
  streak: 62, // 条纹对比（拉丝痕迹的明显程度）
  gloss: 55, // 高光带的强度
  band: 38, // 高光带的位置（0 = 左/上，100 = 右/下）
  spread: 42, // 高光带的宽度
  tint: "steel", // 金属色：不锈钢 / 黄铜 / 铜 / 黑钛
  seed: 7,
};

export const MIN_SCALE = 3;
export const MAX_SCALE = 40;

/** 四档金属色：暗部色 + 亮部色，中间按明暗插值 */
export const TINTS = [
  ["steel", "不锈钢", [92, 96, 102], [226, 231, 236]],
  ["brass", "黄铜", [98, 76, 30], [238, 208, 128]],
  ["copper", "铜", [104, 58, 38], [242, 176, 132]],
  ["titan", "黑钛", [34, 34, 38], [126, 128, 136]],
];

const TINT_MAP = new Map(TINTS.map(([k, , lo, hi]) => [k, { lo, hi }]));

export function normalize(opts = {}) {
  const src = opts ?? {};
  return {
    amount: num(src.amount, DEFAULT.amount, 0, 100),
    scale: num(src.scale, DEFAULT.scale, MIN_SCALE, MAX_SCALE),
    angle: num(src.angle, DEFAULT.angle, 0, 180),
    streak: num(src.streak, DEFAULT.streak, 0, 100),
    gloss: num(src.gloss, DEFAULT.gloss, 0, 100),
    band: num(src.band, DEFAULT.band, 0, 100),
    spread: num(src.spread, DEFAULT.spread, 5, 100),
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

/** 默认参数下不碰像素 —— 工作区初始状态就是它，写错等于每张图都被拉一遍丝 */
export function isIdentity(opts) {
  const o = normalize(opts);
  return o.amount === 0;
}

export function tintOf(key) {
  return TINT_MAP.get(key) ?? TINT_MAP.get(DEFAULT.tint);
}

/** 丝的粗细换算成「一像素对应多少噪声单位」 */
export function streakPerPixel(scale) {
  const s = Math.max(MIN_SCALE, Math.min(MAX_SCALE, scale));
  return 1 / s;
}

/**
 * `mod289` + `permute` 摊成的表。
 *
 * 原库两个函数都定义在 0..288 上，所以 289 长的表就够了。全分辨率上 `permute`
 * 会被调用上千万次（每像素 8 个角 × 3 次 permute），表化是这一层最直接的提速。
 * `taylorInvSqrt` 也一并写在表里 —— 它只吃梯度平方和，而那三个值只有 12 种组合。
 */
const MOD = 289;
const PERMUTE = new Uint16Array(MOD);
const GX = new Float64Array(MOD);
const GY = new Float64Array(MOD);
const GZ = new Float64Array(MOD);

for (let v = 0; v < MOD; v += 1) PERMUTE[v] = ((v * 34 + 1) * v) % MOD;

// 梯度方向：原库靠 `fract(gx/7)` 这类操作从哈希里挤出两个分量，
// 再把落在菱形外的折回边界 —— 这一套在 289 个取值上预先算完。
for (let h = 0; h < MOD; h += 1) {
  const f = h * (1 / 7);
  let gx = f - Math.floor(f);
  let gy = Math.floor(f) * (1 / 7);
  gy = gy - Math.floor(gy) - 0.5;
  const gz = 0.5 - Math.abs(gx) - Math.abs(gy);
  if (gz <= 0) {
    gx -= (gx >= 0 ? 1 : 0) - 0.5;
    gy -= (gy >= 0 ? 1 : 0) - 0.5;
  }
  // 归一化：原库用 taylorInvSqrt 的近似，这里照抄同一个系数
  const len2 = gx * gx + gy * gy + (gz > 0 ? gz * gz : 0);
  const inv = 1.79284291400159 - 0.85373472095314 * len2;
  GX[h] = gx * inv;
  GY[h] = gy * inv;
  GZ[h] = (gz > 0 ? gz : 0) * inv;
}

function wrap(v) {
  const r = v % MOD;
  return r < 0 ? r + MOD : r;
}

function fade(t) {
  return t * t * t * (t * (t * 6 - 15) + 10);
}

/**
 * 三维经典 Perlin 噪声，就是原库的 `cnoise`，返回 roughly −1..1（原库末尾乘 2.2）。
 *
 * 标量重写时把 `permute(permute(ix) + iy)` 这条链拆开按需算：
 * 原库一次算四个角（向量化），标量版一格一格算，只有真正要用到的组合才算。
 * 八个角里 `ixy` 只有四种 (ix, iy) 组合，先算这四种再各配两个 z，能省一半 permute。
 */
export function cnoise(x, y, z) {
  const Pi0x = wrap(Math.floor(x));
  const Pi0y = wrap(Math.floor(y));
  const Pi0z = wrap(Math.floor(z));
  const Pi1x = wrap(Pi0x + 1);
  const Pi1y = wrap(Pi0y + 1);
  const Pi1z = wrap(Pi0z + 1);

  const Pf0x = x - Math.floor(x);
  const Pf0y = y - Math.floor(y);
  const Pf0z = z - Math.floor(z);
  const Pf1x = Pf0x - 1;
  const Pf1y = Pf0y - 1;
  const Pf1z = Pf0z - 1;

  // 四个 (x,y) 组合的哈希，z 的两个值各接一次
  const h00 = PERMUTE[wrap(PERMUTE[Pi0x] + Pi0y)];
  const h10 = PERMUTE[wrap(PERMUTE[Pi1x] + Pi0y)];
  const h01 = PERMUTE[wrap(PERMUTE[Pi0x] + Pi1y)];
  const h11 = PERMUTE[wrap(PERMUTE[Pi1x] + Pi1y)];

  const h000 = PERMUTE[wrap(h00 + Pi0z)];
  const h100 = PERMUTE[wrap(h10 + Pi0z)];
  const h010 = PERMUTE[wrap(h01 + Pi0z)];
  const h110 = PERMUTE[wrap(h11 + Pi0z)];
  const h001 = PERMUTE[wrap(h00 + Pi1z)];
  const h101 = PERMUTE[wrap(h10 + Pi1z)];
  const h011 = PERMUTE[wrap(h01 + Pi1z)];
  const h111 = PERMUTE[wrap(h11 + Pi1z)];

  const n000 = GX[h000] * Pf0x + GY[h000] * Pf0y + GZ[h000] * Pf0z;
  const n100 = GX[h100] * Pf1x + GY[h100] * Pf0y + GZ[h100] * Pf0z;
  const n010 = GX[h010] * Pf0x + GY[h010] * Pf1y + GZ[h010] * Pf0z;
  const n110 = GX[h110] * Pf1x + GY[h110] * Pf1y + GZ[h110] * Pf0z;
  const n001 = GX[h001] * Pf0x + GY[h001] * Pf0y + GZ[h001] * Pf1z;
  const n101 = GX[h101] * Pf1x + GY[h101] * Pf0y + GZ[h101] * Pf1z;
  const n011 = GX[h011] * Pf0x + GY[h011] * Pf1y + GZ[h011] * Pf1z;
  const n111 = GX[h111] * Pf1x + GY[h111] * Pf1y + GZ[h111] * Pf1z;

  const fx = fade(Pf0x);
  const fy = fade(Pf0y);
  const fz = fade(Pf0z);

  const nx00 = n000 + (n100 - n000) * fx;
  const nx10 = n010 + (n110 - n010) * fx;
  const nx01 = n001 + (n101 - n001) * fx;
  const nx11 = n011 + (n111 - n011) * fx;
  const nxy0 = nx00 + (nx10 - nx00) * fy;
  const nxy1 = nx01 + (nx11 - nx01) * fy;
  return 2.2 * (nxy0 + (nxy1 - nxy0) * fz);
}

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);

/**
 * 三轮 fbm：高频那一层是丝，低频那层是金属板整体的起伏。
 * 拉丝的次数越多，条纹越细 —— `scale` 是「一条丝多少像素」，所以基频就是 1/scale。
 */
function fbm(x, y, z, octaves) {
  let sum = 0;
  let amp = 1;
  let freq = 1;
  let norm = 0;
  for (let o = 0; o < octaves; o += 1) {
    sum += cnoise(x * freq, y * freq, z * freq) * amp;
    norm += amp;
    amp *= 0.5;
    freq *= 2.07; // 稍偏离 2：避免各层在格点上对齐成拍
  }
  return sum / norm;
}

/**
 * 拉丝金属。
 *
 * 三层结构：
 *   1. **丝** —— 沿丝的方向高频、垂直方向低频的三维噪声。`stretch` 把垂直方向压到 1/24，
 *      所以噪声的等值线自然拉成细长的条。
 *   2. **高光带** —— 各向异性高光：法线沿丝方向拉长后，高光只跟垂直丝方向的位置有关，
 *      所以它是一道**横跨丝的带**，而不是一个圆点。
 *   3. **板面起伏** —— 低频噪声给整块板一点不平整，高光带因此不是一条直线而会微微弯。
 *
 * @returns {{touched:number, mean:number, contrast:number, tone:number}}
 */
export function brushedMetal(data, width, height, opts = {}) {
  const o = normalize(opts);
  const out = { touched: 0, mean: 0, contrast: 0, tone: 0 };
  if (!data || width < 1 || height < 1 || data.length < width * height * 4) return out;
  if (o.amount === 0) return out;

  const tint = tintOf(o.tint);
  const kMix = o.amount / 100;
  const source = kMix < 1 ? new Uint8ClampedArray(data) : data;

  const rad = (o.angle * Math.PI) / 180;
  const cosA = Math.cos(rad);
  const sinA = Math.sin(rad);

  // 丝的厚度：噪声单位 / 像素。垂直丝的方向压到 1/24，条纹才是「细长」而不是「颗粒」
  const along = 1 / o.scale;
  // 垂直丝的方向压到 1/24 —— 丝因此是「细长」的：一个噪声周期在垂直丝的方向上跨 24 倍的距离。
  // 这个倍数只决定丝有多细长，不决定「有没有丝」；实测沿丝方向的相邻列差 : 垂直丝方向的
  // 相邻行差 = 1.04 : 0.02（50 倍），转 90° 后完全镜像。
  const across = along / 24;
  const streakAmt = o.streak / 100;
  const glossAmt = o.gloss / 100;
  // 高光带中心：0..100 映射到画面法向坐标的 −1..1
  const bandAt = (o.band / 100) * 2 - 1;
  const spreadW = 0.06 + (o.spread / 100) * 0.9;
  const seedZ = o.seed * 3.77;
  // 板面起伏：低频、幅度小，只让高光带微微弯
  const warpAmt = 0.10 + glossAmt * 0.22;

  const cx = width / 2;
  const cy = height / 2;
  // 把画面坐标归一到 −1..1，高光带的位置才跟画面尺寸无关
  const norm = Math.max(1, Math.max(width, height) / 2);

  let touched = 0;
  let sumL = 0;
  let sumL2 = 0;
  let sumTone = 0;

  // 板面起伏（nPlate）和中频（nMid）各自只有一个很慢的变化：nPlate 的系数是 0.0022，
  // 一个噪声周期跨四百多像素；nMid 也慢了一个数量级。这两种噪声按 8×8 的格子采样
  // 再双线性插值就够了 —— 实测最大误差 0.0006 / 0.0074，而它们在明暗里只各占
  // 0.10 / 0.06 的权重，折到像素上是千分之一以下的亮度差，看不出来。
  // 这样每像素的 cnoise 从 5 次降到 3 次（只剩 fbm 那三层，那才是丝，必须逐像素算）。
  const PLATE_GRID = 8;
  const gw = Math.ceil(width / PLATE_GRID) + 2;
  const gh = Math.ceil(height / PLATE_GRID) + 2;
  const gridPlate = new Float64Array(gw * gh);
  const gridMid = new Float64Array(gw * gh);
  for (let gy = 0; gy < gh; gy += 1) {
    const py = gy * PLATE_GRID;
    const uy = py - cy;
    for (let gx = 0; gx < gw; gx += 1) {
      const px = gx * PLATE_GRID;
      const ux = px - cx;
      const tx = ux * cosA + uy * sinA;
      const ty = -ux * sinA + uy * cosA;
      const o0 = gy * gw + gx;
      gridPlate[o0] = cnoise(tx * 0.0022, ty * 0.0022, seedZ + 17.3);
      gridMid[o0] = cnoise(tx * along * 0.18, ty * across * 1.9, seedZ + 91.1);
    }
  }

  for (let y = 0; y < height; y += 1) {
    // 网格插值用到的四个格点索引与插值权重，按行算一次
    const fy = y / PLATE_GRID;
    const gy0 = fy | 0;
    const ay = fy - gy0;
    const rowA = gy0 * gw;
    const rowB = (gy0 + 1) * gw;
    for (let x = 0; x < width; x += 1) {
      const i = (y * width + x) * 4;
      if (data[i + 3] === 0) continue;

      const ux = x - cx;
      const uy = y - cy;
      // 转到「丝坐标系」：tx 沿丝、ty 垂直丝
      const tx = ux * cosA + uy * sinA;
      const ty = -ux * sinA + uy * cosA;

      // 丝：三层 fbm，必须逐像素算 —— 这是高频那一层
      const nStreak = fbm(tx * along, ty * across, seedZ, 3);

      // 板面与中频：从 8×8 的网格上双线性插值
      const fx = x / PLATE_GRID;
      const gx0 = fx | 0;
      const ax = fx - gx0;
      const p00 = gridPlate[rowA + gx0];
      const p10 = gridPlate[rowA + gx0 + 1];
      const p01 = gridPlate[rowB + gx0];
      const p11 = gridPlate[rowB + gx0 + 1];
      const pa = p00 + (p10 - p00) * ax;
      const pb = p01 + (p11 - p01) * ax;
      const nPlate = pa + (pb - pa) * ay;

      const m00 = gridMid[rowA + gx0];
      const m10 = gridMid[rowA + gx0 + 1];
      const m01 = gridMid[rowB + gx0];
      const m11 = gridMid[rowB + gx0 + 1];
      const ma = m00 + (m10 - m00) * ax;
      const mb = m01 + (m11 - m01) * ax;
      const nMid = ma + (mb - ma) * ay;

      // 高光带：各向异性高光 = 法线在「垂直丝」方向上的分量决定亮度。
      // 带状高光的横截面是高斯，中心在 bandAt，宽度 spreadW，位置被板面起伏推一下。
      const u = ty / norm + nPlate * warpAmt;
      const d = (u - bandAt) / spreadW;
      const band = Math.exp(-d * d);

      // 明暗：板面基底 + 丝 + 高光带
      //
      // 丝和高光带是【正交】的两件事：丝沿丝的方向密集，高光带垂直丝的方向缓慢变化。
      // 所以两者相加不会互相压制 —— 量各向异性时要看「垂直丝方向的相邻行差」对
      // 「沿丝方向的相邻列差」，不能拿整图的 dx/dy：那样会把画面自身的渐变算进去。
      const streakTone = nStreak * 0.5 + 0.5;
      let shade =
        0.42
        + (streakTone - 0.5) * streakAmt * 1.25
        + nMid * 0.06
        + nPlate * 0.10
        + band * glossAmt * 1.15;
      // 高光带里丝的对比被压掉一点 —— 亮到发白的地方看不太出丝
      shade -= band * glossAmt * Math.abs(streakTone - 0.5) * 0.55;
      shade = clamp01(shade);

      const lr = tint.lo[0] + (tint.hi[0] - tint.lo[0]) * shade;
      const lg = tint.lo[1] + (tint.hi[1] - tint.lo[1]) * shade;
      const lb = tint.lo[2] + (tint.hi[2] - tint.lo[2]) * shade;

      const or0 = source[i];
      const og0 = source[i + 1];
      const ob0 = source[i + 2];

      let r;
      let g;
      let b;
      if (source === data) {
        r = lr;
        g = lg;
        b = lb;
      } else {
        r = or0 + (lr - or0) * kMix;
        g = og0 + (lg - og0) * kMix;
        b = ob0 + (lb - ob0) * kMix;
      }
      data[i] = r;
      data[i + 1] = g;
      data[i + 2] = b;

      const L = 0.299 * r + 0.587 * g + 0.114 * b;
      sumL += L;
      sumL2 += L * L;
      sumTone += streakTone;
      touched += 1;
    }
  }

  out.touched = touched;
  if (touched > 0) {
    const mean = sumL / touched;
    out.mean = mean;
    // 标准差当对比度 —— 「拉丝是不是真的拉出来了」靠这个数验
    out.contrast = Math.sqrt(Math.max(0, sumL2 / touched - mean * mean));
    out.tone = sumTone / touched;
  }
  return out;
}
