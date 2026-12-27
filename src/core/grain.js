// 胶片颗粒：往画面上加一层确定性的灰噪点，暗部重、亮部轻。
//
// 三件事必须成立，否则这个工具就是个随机贴纸：
// 1. 噪声是算出来的，不是 Math.random() —— 预览、导出、撤销重做拿到的必须是同一张图。
// 2. 三个通道加同一个值（灰噪点）。彩色噪点在明亮区看起来像坏点，不像颗粒。
// 3. 按亮度加权：过曝的亮部在胶片上本来就没颗粒，暗部才有。

export const DEFAULT = { amount: 0, size: 1.5, shadow: 0.8, seed: 7 };

export const MAX_SIZE = 6;
export const MAX_AMOUNT = 100;

// 满档时单个像素最亮/最暗偏多少级（0-255 里的绝对值）
const PEAK = 58;

/**
 * 32 位整数哈希，返回 -1..1 之间的伪随机数。
 * 用 Math.imul 保证 32 位乘法不丢精度（普通 * 会突破 2^53）。
 */
function noise(x, y, seed) {
  let h = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed, 1442695041);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 2147483648 - 1;
}

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

export function normalize(opts = {}) {
  return {
    amount: clamp(Number(opts.amount) || 0, 0, MAX_AMOUNT),
    size: clamp(Number(opts.size) || 1, 1, MAX_SIZE),
    shadow: clamp(Number.isFinite(opts.shadow) ? opts.shadow : DEFAULT.shadow, 0, 1),
    seed: Math.abs(Math.round(Number(opts.seed) || 0)) % 100000,
  };
}

export function isIdentity(opts) {
  if (!opts) return true;
  return !(Number(opts.amount) > 0);
}

/**
 * 在格子上生成噪声，再双线性插值放大到图幅 —— 这就是"颗粒大小"：
 * size=1 是每像素一颗，size=3 是三像素一颗、中间过渡。
 * @param {Uint8ClampedArray} data
 */
export function applyGrain(data, width, height, opts = {}) {
  const { amount, size, shadow, seed } = normalize(opts);
  if (amount <= 0) return false;

  const amp = (amount / MAX_AMOUNT) * PEAK;
  // 格子按 size 稀疏排列：size=1 时格子与像素一一对应
  const cols = Math.ceil(width / size) + 1;
  const rows = Math.ceil(height / size) + 1;
  const grid = new Float32Array(cols * rows);
  for (let gy = 0; gy < rows; gy++) {
    for (let gx = 0; gx < cols; gx++) grid[gy * cols + gx] = noise(gx, gy, seed);
  }

  const inv = 1 / size;
  for (let y = 0; y < height; y++) {
    const fy = y * inv;
    const y0 = fy | 0;
    const ty = fy - y0;
    const rowA = y0 * cols;
    const rowB = (y0 + 1) * cols;
    for (let x = 0; x < width; x++) {
      const fx = x * inv;
      const x0 = fx | 0;
      const tx = fx - x0;
      // 双线性：四角加权
      const n =
        (grid[rowA + x0] * (1 - tx) + grid[rowA + x0 + 1] * tx) * (1 - ty) +
        (grid[rowB + x0] * (1 - tx) + grid[rowB + x0 + 1] * tx) * ty;

      const i = (y * width + x) * 4;
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      if (data[i + 3] === 0) continue;

      // 亮部轻、暗部重：过曝区本来就没有颗粒
      const luma = (r * 0.299 + g * 0.587 + b * 0.114) / 255;
      const delta = n * amp * (1 - shadow * luma);

      data[i] = r + delta;
      data[i + 1] = g + delta;
      data[i + 2] = b + delta;
    }
  }
  return true;
}

export const PRESETS = [
  { key: "none", label: "不加", amount: 0 },
  { key: "fine", label: "细颗粒", amount: 18, size: 1 },
  { key: "iso400", label: "400 度", amount: 32, size: 1.5 },
  { key: "iso1600", label: "1600 度", amount: 52, size: 2 },
  { key: "rough", label: "粗颗粒", amount: 70, size: 3.5 },
];
