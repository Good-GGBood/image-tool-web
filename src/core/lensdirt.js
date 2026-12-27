// 镜头脏污（lens dirt）：镜头前有一层油膜、指纹、干涸的水渍，强光穿过它时被散成一片光雾。
//
// 与相邻几步的边界：
// - glow.js 是「亮部自己揉开」，全幅一视同仁，没有空间结构；
// - halation.js 是胶片乳剂层的散射，颜色固定在红橙，跟着高光走；
// - flare.js 是镜片之间的多次反射，有光圈形状和沿光轴排布的鬼影；
// - wetglass.js 是玻璃上的水珠**折射**，靠位移取样把画面扭曲；
// - deglare.js 是**去掉**画面里已有的反光眩光。
//
// 镜头脏污要的是：脏东西本身在画面上占一块固定形状，**只在亮处显形**
// （暗的地方看不见油膜），并且把光散到自己周围。
//
// 三条判据：
//   1. 掩码是程序算出来的形状，不跟画面内容走 —— 挪动机位脏点在同样的位置；
//   2. 可见度按亮度平方加权，纯黑的地方一点脏都看不见（真实油膜也是这样）；
//   3. 散射光先乘掩码再糊开，所以光雾是一团一团的，不是整幅蒙一层。

export const DEFAULT = { amount: 0, density: 45, size: 50, spread: 45, glow: 55, seed: 7 };

export const MAX_AMOUNT = 100;
export const MIN_SIZE = 10;
export const MAX_SIZE = 100;
export const MIN_SPREAD = 5;
export const MAX_SPREAD = 100;

/**
 * 掩码在多大的格子上算。整幅逐像素叠三层噪声太慢（1600×1200 要四千万次哈希），
 * 降采样到短边 200 格再双线性放大，看不出差别。
 */
export const GRID_SHORT = 200;

/** 油渍干涸后边缘那圈比中心厚，散射最强的也是这一圈。 */
const RING_GAIN = 0.6;

/** 可见度按亮度的几次方加权。1.4 是试出来的：2 次暗部干净得像没脏，1 次整个暗部一起发灰。 */
const VIS_POWER = 1.4;

/** 满档时一颗脏点最亮能推多少级。 */
const LIFT = 118;

/**
 * 散射光在满档时的峰值（级）。模糊会把峰值摊薄、半径越大越淡，所以先按实测峰值归一，
 * 再乘这个数 —— 这样 spread 只改「散多开」，不改「亮多少」。
 */
const SCAT_LEVEL = 46;

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const clampByte = (v) => (v < 0 ? 0 : v > 255 ? 255 : v);

function num(value, fallback) {
  if (value === null || value === undefined || value === "") return fallback;
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function smoothstep(t) {
  const x = clamp(t, 0, 1);
  return x * x * (3 - 2 * x);
}

/** 32 位整数哈希，返回 0..1。用 Math.imul 保证 32 位乘法不丢精度。 */
function hash2(x, y, seed) {
  let h = Math.imul(x + 0x9e37, 0x85eb) ^ Math.imul(y + 0x7f4a, 0xc2b2) ^ Math.imul(seed + 0x27d4, 0x1656);
  h ^= h >>> 15;
  h = Math.imul(h, 0x2545);
  h ^= h >>> 13;
  h = Math.imul(h, 0x27d4);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967295;
}

function valueNoise(x, y, seed) {
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const fx = x - x0;
  const fy = y - y0;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);
  const a = hash2(x0, y0, seed);
  const b = hash2(x0 + 1, y0, seed);
  const c = hash2(x0, y0 + 1, seed);
  const d = hash2(x0 + 1, y0 + 1, seed);
  const top = a + (b - a) * sx;
  const bot = c + (d - c) * sx;
  return top + (bot - top) * sy;
}

function fbm(x, y, seed, octaves = 3) {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let fx = x;
  let fy = y;
  for (let i = 0; i < octaves; i += 1) {
    sum += valueNoise(fx, fy, seed + i * 37) * amp;
    norm += amp;
    amp *= 0.5;
    fx *= 2;
    fy *= 2;
  }
  return sum / norm;
}

export function normalize(opts = {}) {
  const o = opts ?? {};
  return {
    amount: clamp(num(o.amount, DEFAULT.amount), 0, MAX_AMOUNT),
    density: clamp(num(o.density, DEFAULT.density), 0, 100),
    size: clamp(num(o.size, DEFAULT.size), MIN_SIZE, MAX_SIZE),
    spread: clamp(num(o.spread, DEFAULT.spread), MIN_SPREAD, MAX_SPREAD),
    glow: clamp(num(o.glow, DEFAULT.glow), 0, 100),
    seed: Math.abs(Math.round(num(o.seed, DEFAULT.seed))) % 100000,
  };
}

export function isIdentity(opts) {
  const o = normalize(opts);
  return o.amount <= 0.5;
}

export const PRESETS = [
  { key: "none", label: "不脏", amount: 0, density: 45, size: 50, spread: 45, glow: 55, seed: 7 },
  { key: "oil", label: "油膜", amount: 62, density: 38, size: 62, spread: 55, glow: 62, seed: 7 },
  { key: "finger", label: "指纹", amount: 55, density: 30, size: 24, spread: 34, glow: 48, seed: 19 },
  { key: "rain", label: "雨后干印", amount: 70, density: 62, size: 34, spread: 40, glow: 58, seed: 41 },
  { key: "dirty", label: "很脏", amount: 88, density: 78, size: 70, spread: 78, glow: 76, seed: 23 },
];

export function presetOf(key) {
  const hit = PRESETS.find((p) => p.key === key);
  return hit ? { ...DEFAULT, ...hit } : { ...DEFAULT };
}

/** density 越高，切得越浅，脏东西铺得越满。0.63 是 fbm 的中位值，从这里往下切才有面积。 */
function cutOf(density) {
  return 0.63 - (density / 100) * 0.2;
}

/**
 * 在低分辨率格子上造污渍掩码，0..1。
 * 两层：低频大斑块（油膜）+ 高频细点（水渍干掉的白印），边缘都加厚一圈。
 */
export function dirtGrid(width, height, opts) {
  const o = normalize(opts);
  const short = Math.max(1, Math.min(width, height));
  // 只降采样，不放大：小图上把格子放大到 200 格纯属浪费，还让噪点被插值糊平。
  const scale = Math.min(1, GRID_SHORT / short);
  const gw = Math.max(2, Math.min(width, Math.round(width * scale)));
  const gh = Math.max(2, Math.min(height, Math.round(height * scale)));
  const out = new Float32Array(gw * gh);
  const cut = cutOf(o.density);
  const cell = Math.max(2.5, gw * 0.06 * (0.5 + (o.size / 100) * 1.5));
  const fine = Math.max(1.6, cell * 0.32);
  const seed = o.seed;

  for (let y = 0; y < gh; y += 1) {
    for (let x = 0; x < gw; x += 1) {
      const u = x / cell;
      const v = y / cell;
      const patch = fbm(u, v, seed + 11, 3);
      const blob = smoothstep((patch - cut) / 0.2);
      // 边缘那圈厚度：梯度大的地方用一圈鼓包叠上去
      const gx = fbm(u + 0.5, v, seed + 11, 3) - fbm(u - 0.5, v, seed + 11, 3);
      const gy = fbm(u, v + 0.5, seed + 11, 3) - fbm(u, v - 0.5, seed + 11, 3);
      const ring = clamp(Math.hypot(gx, gy) * 3.2, 0, 1) * blob;
      const dots = smoothstep((fbm(x / fine, y / fine, seed + 61, 2) - cut - 0.05) / 0.22);
      out[y * gw + x] = clamp(blob * (1 + ring * RING_GAIN) + dots * 0.45, 0, 1);
    }
  }
  return { data: out, gw, gh };
}

/** 双线性放大到全分辨率。 */
export function upsample(grid, gw, gh, width, height) {
  const out = new Float32Array(width * height);
  const sx = gw / Math.max(1, width);
  const sy = gh / Math.max(1, height);
  for (let y = 0; y < height; y += 1) {
    const fy = clamp(y * sy, 0, gh - 1);
    const y0 = Math.floor(fy);
    const y1 = Math.min(gh - 1, y0 + 1);
    const ty = fy - y0;
    const row0 = y0 * gw;
    const row1 = y1 * gw;
    for (let x = 0; x < width; x += 1) {
      const fx = clamp(x * sx, 0, gw - 1);
      const x0 = Math.floor(fx);
      const x1 = Math.min(gw - 1, x0 + 1);
      const tx = fx - x0;
      const a = grid[row0 + x0];
      const b = grid[row0 + x1];
      const c = grid[row1 + x0];
      const d = grid[row1 + x1];
      const top = a + (b - a) * tx;
      const bot = c + (d - c) * tx;
      out[y * width + x] = top + (bot - top) * ty;
    }
  }
  return out;
}

/** 可分离盒式模糊，滑动求和，边缘按最近像素延拓（补零会在边上留一圈暗）。 */
function blurLine(src, dst, count, stride, offset, radius) {
  const span = radius * 2 + 1;
  let sum = 0;
  for (let k = -radius; k <= radius; k += 1) {
    const at = k < 0 ? 0 : k > count - 1 ? count - 1 : k;
    sum += src[offset + at * stride];
  }
  for (let i = 0; i < count; i += 1) {
    dst[offset + i * stride] = sum / span;
    const outAt = i - radius < 0 ? 0 : i - radius;
    const inAt = i + radius + 1 > count - 1 ? count - 1 : i + radius + 1;
    sum += src[offset + inAt * stride] - src[offset + outAt * stride];
  }
}

function blur(src, dst, width, height, radius) {
  const r = Math.max(0, Math.round(radius));
  if (r < 1) {
    dst.set(src);
    return;
  }
  for (let y = 0; y < height; y += 1) blurLine(src, dst, width, 1, y * width, r);
  for (let x = 0; x < width; x += 1) blurLine(dst, src, height, width, x, r);
  dst.set(src);
}

/**
 * 高光区间：按这张图自己的亮度分布取两个分位（40% 与 88%）。
 * 不用单一门槛 —— 硬切会让「刚好卡在门槛上的那片亮区」整片没有散射，
 * 而稍微亮一点的地方突然一大片，接缝一眼看得出来。两头之间做平滑过渡。
 */
export function highlightRange(luma, count) {
  if (count <= 0) return { lo: 90, hi: 200 };
  const hist = new Uint32Array(256);
  for (let i = 0; i < count; i += 1) hist[Math.min(255, Math.max(0, Math.round(luma[i])))] += 1;
  const pick = (ratio) => {
    const target = count * ratio;
    let cum = 0;
    for (let v = 0; v < 256; v += 1) {
      cum += hist[v];
      if (cum >= target) return v;
    }
    return 255;
  };
  const lo = Math.max(30, pick(0.4));
  const hi = Math.max(lo + 24, pick(0.88));
  return { lo, hi };
}

let Y = new Float32Array(0);
let MASK = new Float32Array(0);
let HIGH = new Float32Array(0);
let SCAT = new Float32Array(0);
let TMP = new Float32Array(0);

function ensure(n) {
  if (Y.length === n) return;
  Y = new Float32Array(n);
  MASK = new Float32Array(n);
  HIGH = new Float32Array(n);
  SCAT = new Float32Array(n);
  TMP = new Float32Array(n);
}

/**
 * @returns {{touched:number, coverage:number, scatter:number, threshold:number}}
 */
export function lensDirt(data, width, height, opts = {}) {
  const o = normalize(opts);
  const w = Math.floor(width);
  const h = Math.floor(height);
  const none = { touched: 0, coverage: 0, scatter: 0, threshold: 0, range: { lo: 0, hi: 0 } };
  if (!data || w < 1 || h < 1 || data.length < w * h * 4) return none;
  const k0 = o.amount / 100;
  if (k0 <= 0.005) return none;

  const n = w * h;
  const short = Math.min(w, h);
  ensure(n);

  const grid = dirtGrid(w, h, o);
  const raw = upsample(grid.data, grid.gw, grid.gh, w, h);
  MASK.set(raw);
  blur(MASK, TMP, w, h, 2);

  let coverage = 0;
  for (let i = 0; i < n; i += 1) if (MASK[i] > 0.02) coverage += 1;

  for (let i = 0, j = 0; i < n; i += 1, j += 4) {
    Y[i] = 0.299 * data[j] + 0.587 * data[j + 1] + 0.114 * data[j + 2];
  }

  const range = highlightRange(Y, n);
  const span = Math.max(1, range.hi - range.lo);
  for (let i = 0; i < n; i += 1) {
    const t = (Y[i] - range.lo) / span;
    const hiW = t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t);
    HIGH[i] = hiW * (0.3 + 0.7 * MASK[i]);
  }
  const r = Math.max(2, Math.round(short * (0.008 + (o.spread / 100) * 0.1)));
  blur(HIGH, SCAT, w, h, r);

  // 模糊把峰值摊薄，半径越大越淡；按实测峰值归一，spread 就只改散多开、不改亮多少。
  let peak = 0;
  for (let i = 0; i < n; i += 1) if (SCAT[i] > peak) peak = SCAT[i];
  const glowK = peak > 1e-5 ? ((o.glow / 100) * SCAT_LEVEL) / peak : 0;
  let touched = 0;
  let scatSum = 0;
  for (let i = 0, j = 0; i < n; i += 1, j += 4) {
    if (data[j + 3] === 0) continue;
    const l = Y[i];
    const vis = Math.pow(l / 255, VIS_POWER);
    const k = MASK[i] * vis * k0;
    const sc = SCAT[i] * glowK;
    if (k < 0.0015 && sc < 0.6) continue;
    const add = k * LIFT + sc;
    const veil = k * 0.16;
    data[j] = clampByte(data[j] * (1 - veil) + 128 * veil + add * 1.03);
    data[j + 1] = clampByte(data[j + 1] * (1 - veil) + 128 * veil + add * 0.97);
    data[j + 2] = clampByte(data[j + 2] * (1 - veil) + 128 * veil + add * 0.9);
    touched += 1;
    scatSum += sc;
  }

  return {
    touched,
    coverage: coverage / n,
    scatter: touched > 0 ? scatSum / touched : 0,
    threshold: range.hi,
    range,
  };
}
