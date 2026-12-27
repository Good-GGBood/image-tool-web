// 抖动与减色：把连续色调压到少数几级时，直接用最近邻量化会出色带。
// 抖动不改平均亮度，只把"这一格该是多少"的误差摊到邻域，眼睛看到的是更细腻的层次。
// 零 DOM：只吃 ImageData 形状的对象。

export const DEFAULT = {
  mode: "none", // 默认不许动像素
  levels: 256, // 每通道几级：256 是"原色"，压到 2 就是 1-bit
  strength: 1, // 0–1，抖动偏移量按比例缩
};

export const MODES = [
  { key: "none", label: "不抖" },
  { key: "bayer4", label: "网点 4×4" },
  { key: "bayer8", label: "网点 8×8" },
  { key: "floyd", label: "误差扩散" },
  { key: "atkinson", label: "Atkinson" },
];

export const LEVELS = [
  [2, "2 级"],
  [4, "4 级"],
  [8, "8 级"],
  [16, "16 级"],
  [256, "原色"],
];

/** 有序抖动的矩阵都是 2 的幂，缓存一下别每帧重算 */
const BAYER_CACHE = new Map();

/**
 * Bayer 矩阵的递归构造：M(2n) = [[4M, 4M+2], [4M+3, 4M+1]]。
 * 这个递归保证了阈值在网格上是"均匀撒开"的 —— 直接手写 8×8 常数表也行，但没法扩到 16。
 * @returns {Float64Array} 长度 size*size，值域 0–1（已归一化成阈值）
 */
export function bayerMatrix(size) {
  const n = Math.max(2, Math.round(size));
  if (BAYER_CACHE.has(n)) return BAYER_CACHE.get(n);
  let m = [[0, 2], [3, 1]];
  while (m.length < n) {
    const k = m.length;
    const next = Array.from({ length: k * 2 }, () => new Array(k * 2).fill(0));
    for (let y = 0; y < k; y++) {
      for (let x = 0; x < k; x++) {
        const v = m[y][x] * 4;
        next[y][x] = v;
        next[y][x + k] = v + 2;
        next[y + k][x] = v + 3;
        next[y + k][x + k] = v + 1;
      }
    }
    m = next;
  }
  // 归一化到 (0,1)：+0.5 是为了让阈值落在格子中央而不是边角
  const total = n * n;
  const out = new Float64Array(total);
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) out[y * n + x] = (m[y][x] + 0.5) / total;
  }
  BAYER_CACHE.set(n, out);
  return out;
}

/** 误差扩散的核：dx, dy, 权重（权重之和 < 1 时余量被丢掉，Atkinson 就是这样提高对比的） */
const KERNELS = {
  floyd: [
    [1, 0, 7 / 16],
    [-1, 1, 3 / 16],
    [0, 1, 5 / 16],
    [1, 1, 1 / 16],
  ],
  atkinson: [
    [1, 0, 1 / 8],
    [2, 0, 1 / 8],
    [-1, 1, 1 / 8],
    [0, 1, 1 / 8],
    [1, 1, 1 / 8],
    [0, 2, 1 / 8],
  ],
};

/** 每通道的量化步长；levels=2 时步长 255，正好是二值 */
function stepOf(levels) {
  const n = Math.max(2, Math.min(256, Math.round(levels) || 4));
  return { n, step: 255 / (n - 1) };
}

/** 最近邻量化（对齐到 step 网格） */
const quant = (v, step) => Math.round(v / step) * step;

/**
 * 有序抖动：给每个像素加一个跟位置有关的偏移再量化。
 * 偏移幅度是"一整格步长"的 ±半格，所以平均下来不改变亮度。
 */
function ordered(data, width, height, step, strength, size) {
  const m = bayerMatrix(size);
  const n = Math.sqrt(m.length);
  for (let y = 0; y < height; y++) {
    const row = Math.floor(y % n) * n;
    for (let x = 0; x < width; x++) {
      const bias = (m[row + Math.floor(x % n)] - 0.5) * step * strength;
      const i = (y * width + x) * 4;
      for (let c = 0; c < 3; c++) data[i + c] = quant(data[i + c] + bias, step);
    }
  }
}

/**
 * 误差扩散：算完一个像素就把它的量化误差分给还没算的邻居。
 * 原地写在 Uint8ClampedArray 上（超出 0–255 会被自动夹住），不另开 float 缓冲 ——
 * 600 万像素的图 float 缓冲要 96MB，为一点精度不值得。
 */
function diffuse(data, width, height, step, strength, kernel) {
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      for (let c = 0; c < 3; c++) {
        const old = data[i + c];
        const q = quant(old, step);
        data[i + c] = q;
        const err = (old - q) * strength;
        if (!err) continue;
        for (const [dx, dy, w] of kernel) {
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || nx >= width || ny >= height) continue;
          data[(ny * width + nx) * 4 + c] += err * w;
        }
      }
    }
  }
}

/**
 * 减色 + 抖动。
 * @param {Uint8ClampedArray} data RGBA，原地修改
 * @returns {boolean} 是否真的改了像素（mode=none 且 levels=256 时返回 false）
 */
export function applyDither(data, width, height, opts = {}) {
  const o = { ...DEFAULT, ...opts };
  const mode = MODES.some((m) => m.key === o.mode) ? o.mode : "none";
  const { n, step } = stepOf(o.levels);
  const strength = Math.min(1, Math.max(0, Number(o.strength) || 0));
  if (mode === "none" && n >= 256) return false;
  if (!width || !height || data.length < width * height * 4) return false;

  if (mode === "none") {
    // 只减色不抖动：色带会很明显，但这也是用户明确选的一档
    for (let i = 0; i < data.length; i += 4) {
      data[i] = quant(data[i], step);
      data[i + 1] = quant(data[i + 1], step);
      data[i + 2] = quant(data[i + 2], step);
    }
    return true;
  }
  // 强度只缩抖动偏移量：强度 0 时 bias/err 都是 0，自然退化成"只减色不抖"
  if (mode === "bayer4") ordered(data, width, height, step, strength, 4);
  else if (mode === "bayer8") ordered(data, width, height, step, strength, 8);
  else diffuse(data, width, height, step, strength, KERNELS[mode] ?? KERNELS.floyd);
  return true;
}

/** 抖动后的理论色数：每通道 n 级，三个通道独立 → n³ */
export function paletteSize(levels) {
  const { n } = stepOf(levels);
  return n * n * n;
}
