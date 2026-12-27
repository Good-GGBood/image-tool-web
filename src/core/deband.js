// 去色带：把渐变色块之间的"台阶"打散。
//
// 色带不是噪点，也不是模糊能治的东西：它是 8 位量化留下的台阶 —— 一整片像素同值，
// 再跳到下一个值，边界是一条笔直的等值线，眼睛对这种直线极其敏感。
//
// 治法只有两种，这里都做，但都只在"平坦区"动手：
// 1. 抖动：在平坦区加幅度约 1–8 级的灰噪声，让台阶边界碎成不规则的颗粒。
//    加满也没关系 —— 平坦区本来就没有细节可毁，人眼看到的是"没有台阶的渐变"。
// 2. 沿边平滑：沿梯度大的那条轴取两侧邻的平均，把台阶的直角磨成斜坡。
//    台阶的陡边在哪条轴上一目了然 —— 就跨着它摊。反过来沿平坦方向取平均等于没做。
//
// 两者都用 gate 收口：局部梯度越大 gate 越小，边缘上一点不动。这是它跟"降噪"的分界 ——
// 降噪要抹掉高频，去色带要躲开高频。

export const DEFAULT = { amount: 0, size: 1, smooth: 0, protect: 60, seed: 7 };

// 五档：protect 越小越敢动大台阶，「大台阶」那档等于把保护让开、只靠平滑去摊。
export const PRESETS = [
  { key: "off", label: "不动", amount: 0, size: 1, smooth: 0, protect: 60 },
  { key: "light", label: "轻度", amount: 45, size: 1, smooth: 30, protect: 70 },
  { key: "normal", label: "标准", amount: 75, size: 1, smooth: 55, protect: 55 },
  { key: "strong", label: "强力", amount: 100, size: 2, smooth: 80, protect: 35 },
  { key: "plateau", label: "大台阶", amount: 100, size: 1, smooth: 90, protect: 0 },
];

export function presetOf(key) {
  const p = PRESETS.find((x) => x.key === key);
  return p ? { ...DEFAULT, ...p } : { ...DEFAULT };
}

export const MAX_SIZE = 4;

// 满档时单个像素最多偏几级（0–255 里的绝对值）。8 级以内看不出噪点，只看出台阶没了。
const PEAK = 8;

// 平滑最重时，新像素占多大比例。到 1 就成了模糊，色带没了两侧也糊了。
const SMOOTH_MAX = 0.55;

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function num(v, fallback) {
  if (v === null || v === undefined || v === "") return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

/** 32 位整数哈希，返回 -1..1。用 Math.imul 保证 32 位乘法不丢精度。 */
function noise(x, y, seed) {
  let h = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed, 1442695041);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 2147483648 - 1;
}

/** 三角分布噪声：两个均匀分布相加再除二。均匀噪声的边到边跳变仍然看得出条带。 */
function tri(x, y, seed) {
  return (noise(x, y, seed) + noise(x + 7919, y - 104729, seed * 3 + 11)) / 2;
}

export function normalize(opts = {}) {
  const o = opts ?? {};
  return {
    amount: clamp(num(o.amount, DEFAULT.amount), 0, 100),
    size: clamp(num(o.size, DEFAULT.size), 1, MAX_SIZE),
    smooth: clamp(num(o.smooth, DEFAULT.smooth), 0, 100),
    protect: clamp(num(o.protect, DEFAULT.protect), 0, 100),
    seed: Math.abs(Math.round(num(o.seed, DEFAULT.seed))) % 100000,
  };
}

export function isIdentity(opts) {
  if (!opts) return true;
  const o = normalize(opts);
  return !(o.amount > 0.5 || o.smooth > 0.5);
}

/**
 * 去色带。
 * @param {Uint8ClampedArray} data RGBA
 * @returns {{touched:boolean, changed:number}} changed = 实际被改动的像素数
 */
export function deband(data, width, height, opts) {
  if (isIdentity(opts) || width < 2 || height < 2 || data.length < width * height * 4) {
    return { touched: false, changed: 0 };
  }

  const o = normalize(opts);
  // 平滑要读"原来"的邻域，不能读刚被自己改过的，否则台阶会一路抹成斜坡。
  const src = new Uint8ClampedArray(data);

  const cell = Math.max(1, Math.round(o.size));
  const ampMax = (o.amount / 100) * PEAK;
  const kMax = (o.smooth / 100) * SMOOTH_MAX;
  // protect 越高，允许动手的梯度上限越低：100 → 只有几乎完全平坦的地方才动。
  const limit = 3 + (1 - o.protect / 100) * 24;
  const seed = o.seed;

  // 亮度先算成一份平面：3×3 邻域要读九次，逐像素现算等于每次三乘两加。
  const n = width * height;
  const lum = new Float32Array(n);
  for (let i = 0, p = 0; i < n; i++, p += 4) {
    lum[i] = src[p] * 0.299 + src[p + 1] * 0.587 + src[p + 2] * 0.114;
  }

  let changed = 0;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      const p = i * 4;
      if (src[p + 3] === 0) continue;

      // 邻域亮度极差 —— 这才是"台阶"的判据：
      // 极差 0 是纯平色块（没有台阶可治，动了反而是添加噪点）；
      // 极差 1–2 正是量化台阶（一档一档地跳）；
      // 极差很大是真实边缘，一点都不能碰。三种情况靠一个区间就分开了。
      let lo = lum[i];
      let hi = lum[i];
      for (let dy = -1; dy <= 1; dy++) {
        const yy = y + dy;
        if (yy < 0 || yy >= height) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx;
          if (xx < 0 || xx >= width) continue;
          const v = lum[yy * width + xx];
          if (v < lo) lo = v;
          else if (v > hi) hi = v;
        }
      }
      const range = hi - lo;
      if (range < 1 || range > limit) continue;

      // 离台阶越远越轻：极差刚好在门槛上时 gate 为 0，避免在边缘内侧留下一圈。
      const gate = clamp(1 - (range - 1) / (limit - 1), 0, 1);
      if (gate <= 0) continue;

      const pl = x > 0 ? lum[i - 1] : lum[i];
      const pr = x < width - 1 ? lum[i + 1] : lum[i];
      const pu = y > 0 ? lum[i - width] : lum[i];
      const pd = y < height - 1 ? lum[i + width] : lum[i];
      const gx = Math.abs(pr - pl);
      const gy = Math.abs(pd - pu);

      let dr = 0;
      let dg = 0;
      let db = 0;

      // 沿梯度大的那条轴取邻平均：台阶的陡边是横向的，就跨着横向摊开。
      if (kMax > 0) {
        const target = gx >= gy ? (pl + pr) / 2 : (pu + pd) / 2;
        const d = (target - lum[i]) * kMax * gate;
        dr += d;
        dg += d;
        db += d;
      }

      // 抖动：三通道加同一个值（灰噪点），彩色噪声在渐变上看着像坏点。
      if (ampMax > 0) {
        const d = tri(Math.floor(x / cell), Math.floor(y / cell), seed) * ampMax * gate;
        dr += d;
        dg += d;
        db += d;
      }

      const r = clamp(Math.round(src[p] + dr), 0, 255);
      const g = clamp(Math.round(src[p + 1] + dg), 0, 255);
      const b = clamp(Math.round(src[p + 2] + db), 0, 255);
      if (r === src[p] && g === src[p + 1] && b === src[p + 2]) continue;
      changed++;
      data[p] = r;
      data[p + 1] = g;
      data[p + 2] = b;
    }
  }

  return { touched: changed > 0, changed };
}

/**
 * 量一条水平线上的台阶：返回相邻像素完全相同的比例。
 * 0 = 每个像素都在变（噪点图），1 = 整条同值（纯色）。
 * 渐变色带这个值接近 1（一整片同值），去完色带应该明显掉下来。
 */
export function flatRatio(data, width, height) {
  let same = 0;
  let total = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width - 1; x++) {
      const p = (y * width + x) * 4;
      total++;
      if (data[p] === data[p + 4] && data[p + 1] === data[p + 5] && data[p + 2] === data[p + 6]) same++;
    }
  }
  return total ? same / total : 0;
}
