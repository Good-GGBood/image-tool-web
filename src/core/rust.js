/**
 * 锈蚀 —— 让金属表面「长锈」。
 *
 * 四条判据：
 *
 *   1. 锈从「结构边缘」起，不是均匀撒点。
 *      真实的锈先出现在划伤处、折边、焊缝、两块料搭接的缝里 —— 那些地方积得住水。
 *      扩散才从这些地方往外爬。均匀铺一层噪点看着像加了沙子，不像锈。
 *      做法：把亮度的梯度当「容易积水」的权重，去抬高同一处的锈量。
 *
 *   2. 斑块必须是多层噪声叠出来的，单一尺度像脏点。
 *      最大的斑块是「这一整片都锈了」，中间一层是「锈斑里还有锈得轻重的地方」，
 *      最细一层是「锈壳表面那点颗粒」。只用一层，放大看是均一的雾。
 *
 *   3. 锈色不是一个颜色，是一段梯度。
 *      刚起的锈是浅橙，厚了变深棕甚至发黑；铜锈反过来，是从铜绿深到浅。
 *      所以按「这一点的锈有多厚」在两端之间插值，不能一个常数染到底。
 *
 *   4. 锈有体积，所以要有明暗，不只是叠色。
 *      锈壳是往外的，中心厚、边缘薄 —— 只压颜色的话看着像贴了一层橙色贴纸。
 *      明暗按锈量的梯度算，和揉纸那边的做法同源，但这里的高度场是锈量本身。
 *
 * 排序：它改的是「表面材质」，必须在所有调色之后、锐化之前。
 * 调色（曲线/色阶/白平衡）不认得锈，会把橙红拉回中性；而锐化会把锈壳的
 * 颗粒边缘拉出一圈硬边，看着像塑料。
 */

export const MIN_SCALE = 4;
export const MAX_SCALE = 100;
export const MIN_EDGE = 0;
export const MAX_EDGE = 100;
export const MIN_CRUST = 0;
export const MAX_CRUST = 100;

/** 三档锈：浅端、深端。中间按锈量插值。 */
export const KINDS = [
  ["iron", "铁锈（橙红）"],
  ["copper", "铜绿（青绿）"],
  ["steel", "黑锈（冷灰）"],
];

const PALETTE = {
  iron: { pale: [186, 112, 58], deep: [78, 41, 26] },
  copper: { pale: [116, 176, 152], deep: [38, 84, 74] },
  steel: { pale: [116, 120, 130], deep: [34, 36, 42] },
};

export const PRESETS = [
  { key: "light", label: "轻锈斑", amount: 45, kind: "iron", scale: 62, edge: 70, crust: 45, seed: 11 },
  { key: "heavy", label: "重锈壳", amount: 100, kind: "iron", scale: 40, edge: 60, crust: 80, seed: 7 },
  { key: "verdigris", label: "铜绿", amount: 85, kind: "copper", scale: 48, edge: 65, crust: 55, seed: 23 },
  { key: "gunmetal", label: "黑锈", amount: 70, kind: "steel", scale: 54, edge: 75, crust: 62, seed: 31 },
];

/** 锈起得多快：低于这个量的地方一点都不上锈。 */
const ONSET = 0.34;
/** 边缘权重折算到锈量上的倍数。 */
const EDGE_GAIN = 0.9;
/** 锈壳明暗的幅度。 */
const CRUST_GAIN = 0.42;
/** 锈量梯度折算成「坡度」的参考值：除到这个数附近算满坡。 */
const SLOPE_REF = 2.2;
const CRUST_MIN = 0.62;
const CRUST_MAX = 1.42;

export const DEFAULT = {
  amount: 0,
  kind: "iron",
  scale: 50,
  edge: 55,
  crust: 50,
  seed: 11,
};

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function clamp01(v) {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function smoothstep(v) {
  const t = clamp01(v);
  return t * t * (3 - 2 * t);
}

function int(v, fallback, lo, hi) {
  if (v === null || v === undefined || v === "") return fallback;
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return clamp(Math.round(n), lo, hi);
}

export function normalize(input) {
  const o = input ?? {};
  return {
    amount: int(o.amount, DEFAULT.amount, 0, 100),
    kind: PALETTE[o.kind] ? o.kind : DEFAULT.kind,
    scale: int(o.scale, DEFAULT.scale, MIN_SCALE, MAX_SCALE),
    edge: int(o.edge, DEFAULT.edge, MIN_EDGE, MAX_EDGE),
    crust: int(o.crust, DEFAULT.crust, MIN_CRUST, MAX_CRUST),
    seed: ((int(o.seed, DEFAULT.seed, -100000, 100000) % 100000) + 100000) % 100000,
  };
}

/** 取预设参数，找不到就回落空对象（不顺手把强度拉起来）。 */
export function presetOf(key) {
  const hit = PRESETS.find((p) => p.key === key);
  if (!hit) return {};
  const { key: _k, label: _l, ...rest } = hit;
  return { ...rest };
}

export function isIdentity(input) {
  const o = input ?? {};
  return Number(o.amount ?? 0) <= 0.5;
}

/** 斑块尺度：按短边折算，保证大小图上锈斑的「个数」看起来一致。 */
export function cellOf(scale, width, height) {
  const t = (int(scale, DEFAULT.scale, MIN_SCALE, MAX_SCALE) - MIN_SCALE) / (MAX_SCALE - MIN_SCALE);
  const short = Math.max(1, Math.min(width, height));
  return Math.max(3, (0.02 + t * 0.26) * short);
}

function hash2(x, y, seed) {
  let h = Math.imul(x | 0, 668265263) ^ Math.imul(y | 0, 374761393) ^ Math.imul(seed | 0, 1442695041);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function valueNoise(x, y, seed) {
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const fx = smoothstep(x - x0);
  const fy = smoothstep(y - y0);
  const a = hash2(x0, y0, seed);
  const b = hash2(x0 + 1, y0, seed);
  const c = hash2(x0, y0 + 1, seed);
  const d = hash2(x0 + 1, y0 + 1, seed);
  const top = a + (b - a) * fx;
  const bot = c + (d - c) * fx;
  return top + (bot - top) * fy;
}

let Y = new Float32Array(0);
let M = new Float32Array(0);

function ensure(n) {
  if (Y.length === n) return;
  Y = new Float32Array(n);
  M = new Float32Array(n);
}

/**
 * 上锈。
 * @returns {{touched:number, cell:number, kind:string}}
 */
export function rust(data, width, height, opts) {
  const o = normalize(opts);
  const out = { touched: 0, cell: cellOf(o.scale, width, height), kind: o.kind };
  if (width <= 0 || height <= 0 || !data || data.length < width * height * 4) return out;
  if (isIdentity(o)) return out;

  const n = width * height;
  const cell = out.cell;
  const fine = Math.max(1.5, cell / 3.2);
  const mid = Math.max(3, cell / 1.8);
  const seed = o.seed;
  const edgeK = (o.edge / 100) * EDGE_GAIN;
  const crustK = o.crust / 100;
  const k0 = o.amount / 100;
  const pal = PALETTE[o.kind];
  const [pr, pg, pb] = pal.pale;
  const [dr, dg, db] = pal.deep;

  ensure(n);

  // 一遍读亮度
  for (let i = 0, j = 0; i < n; i += 1, j += 4) {
    Y[i] = 0.299 * data[j] + 0.587 * data[j + 1] + 0.114 * data[j + 2];
  }

  // 锈量：三层噪声 + 边缘抬升
  for (let y = 0, i = 0; y < height; y += 1) {
    const y0 = y > 0 ? y - 1 : 0;
    const y1 = y < height - 1 ? y + 1 : height - 1;
    for (let x = 0; x < width; x += 1, i += 1) {
      const x0 = x > 0 ? x - 1 : 0;
      const x1 = x < width - 1 ? x + 1 : width - 1;
      // 梯度当「积得住水的地方」
      const gx = Math.abs(Y[y * width + x1] - Y[y * width + x0]);
      const gy = Math.abs(Y[y1 * width + x] - Y[y0 * width + x]);
      const grad = gx + gy;

      const big = valueNoise(x / cell, y / cell, seed);
      const med = valueNoise(x / mid, y / mid, seed + 53);
      const small = hash2(x, y, seed + 211);
      let m = big * 0.72 + med * 0.2 + small * 0.08;

      // 结构边缘先起锈：梯度超过参考值就往上抬
      if (edgeK > 0 && grad > 6) {
        const push = smoothstep((grad - 6) / 42) * edgeK;
        m += push * (0.35 + med * 0.65) * 0.3;
      }

      // 拉伸成「要么锈了、要么还没锈」，不要一层均匀的半透明
      M[i] = smoothstep((m - 0.34) / 0.5);
    }
  }

  // 写回
  for (let y = 0, i = 0; y < height; y += 1) {
    const y0 = y > 0 ? y - 1 : 0;
    const y1 = y < height - 1 ? y + 1 : height - 1;
    for (let x = 0; x < width; x += 1, i += 1) {
      const m = M[i];
      if (m <= ONSET) continue;
      const j = i * 4;
      if (data[j + 3] === 0) continue;

      const x0 = x > 0 ? x - 1 : 0;
      const x1 = x < width - 1 ? x + 1 : width - 1;

      // 锈厚：0 刚起、1 满锈。结构边缘积得住水，那里的锈更厚。
      const ygrad =
        Math.abs(Y[y * width + x1] - Y[y * width + x0]) +
        Math.abs(Y[y1 * width + x] - Y[y0 * width + x]);
      const boost = edgeK > 0 && ygrad > 6 ? smoothstep((ygrad - 6) / 42) * edgeK : 0;
      const t = clamp01((m - ONSET) / (1 - ONSET) + boost * 0.55);
      const k = smoothstep(t) * k0;
      if (k <= 0.004) continue;

      // 锈色按厚度插值
      let r = pr + (dr - pr) * t;
      let g = pg + (dg - pg) * t;
      let b = pb + (db - pb) * t;

      // 锈壳体积：按锈量的梯度打明暗
      const dx = (M[y * width + x1] - M[y * width + x0]) * 0.5 * cell;
      const dy = (M[y1 * width + x] - M[y0 * width + x]) * 0.5 * cell;
      const slope = clamp(-(dx * 0.8 + dy * 0.6) * SLOPE_REF, -1, 1);
      const shade = clamp(1 + slope * CRUST_GAIN * crustK, CRUST_MIN, CRUST_MAX);
      r *= shade;
      g *= shade;
      b *= shade;

      data[j] = data[j] + (clamp(r, 0, 255) - data[j]) * k;
      data[j + 1] = data[j + 1] + (clamp(g, 0, 255) - data[j + 1]) * k;
      data[j + 2] = data[j + 2] + (clamp(b, 0, 255) - data[j + 2]) * k;
      out.touched += 1;
    }
  }

  return out;
}
