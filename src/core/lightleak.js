// 漏光：像胶片背盖没扣严，光从某一边斜着渗进来，边缘先亮、越往里越淡。

export const DEFAULT = {
  amount: 0,
  angle: 45,
  spread: 45,
  warmth: 0.62,
  seed: 7,
};

export const MAX_AMOUNT = 100;
export const MIN_SPREAD = 8;
export const MAX_SPREAD = 100;
// 光源离画面中心多远（按半画幅计）。0.62 是试出来的：再远，衰减尾巴铺满整幅，加了看不出；
// 再近，光心就落进画面，成了一块浮在中间的圆斑，不像从缝里漏进来的。
const SOURCE_DIST = 0.62;

export const PRESETS = [
  { key: "none", label: "不漏", amount: 0, angle: 45, spread: 45, warmth: 0.62, seed: 7 },
  { key: "corner", label: "角上一道", amount: 58, angle: 42, spread: 34, warmth: 0.58, seed: 7 },
  { key: "edge", label: "侧边漏光", amount: 46, angle: 0, spread: 62, warmth: 0.72, seed: 11 },
  { key: "burn", label: "过曝一片", amount: 78, angle: 130, spread: 74, warmth: 0.35, seed: 3 },
  { key: "thin", label: "细缝", amount: 66, angle: 200, spread: 16, warmth: 0.2, seed: 19 },
];

function num(v, fallback) {
  if (v === null || v === undefined || v === "") return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

/** 角度：光从画面哪一侧漏进来。0° 右、90° 下、180° 左、270° 上。 */
export function normalize(opts) {
  const o = opts ?? {};
  const raw = Math.round(num(o.angle, DEFAULT.angle));
  const angle = (((raw % 360) + 360) % 360) % 360;
  return {
    amount: clamp(Math.round(num(o.amount, DEFAULT.amount)), 0, MAX_AMOUNT),
    angle: angle >= 360 ? 0 : angle,
    spread: clamp(Math.round(num(o.spread, DEFAULT.spread)), MIN_SPREAD, MAX_SPREAD),
    warmth: clamp(Math.round(num(o.warmth, DEFAULT.warmth) * 100) / 100, 0, 1),
    seed: clamp(Math.round(num(o.seed, DEFAULT.seed)), 0, 999),
  };
}

export function isIdentity(opts) {
  return normalize(opts).amount < 0.5;
}

export function presetOf(key) {
  const p = PRESETS.find((x) => x.key === key);
  return p ? { ...p } : null;
}

/** 漏进来的都是白炽的钨丝光或夕阳：暖到偏白之间连续过渡，不换色系。 */
export function tintOf(warmth) {
  const w = clamp(warmth, 0, 1);
  return [255, Math.round(196 + 58 * w), Math.round(126 + 122 * w)];
}

function hash2(x, y, seed) {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(seed + 1, 2246822519);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}

function smooth(t) {
  return t * t * (3 - 2 * t);
}

function valueNoise(x, y, seed) {
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const fx = smooth(x - x0);
  const fy = smooth(y - y0);
  const a = hash2(x0, y0, seed);
  const b = hash2(x0 + 1, y0, seed);
  const c = hash2(x0, y0 + 1, seed);
  const d = hash2(x0 + 1, y0 + 1, seed);
  const top = a + (b - a) * fx;
  const bot = c + (d - c) * fx;
  return top + (bot - top) * fy;
}

/**
 * 按画幅算好一套常量，避免逐像素重复三角函数与 normalize。
 * 光源放在画面外不远处（0.62）：放太远的话整个画面都在衰减尾巴上，加了等于没加。
 */
function plan(o, width, height) {
  const rad = (o.angle * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const aspect = width / Math.max(1, height);
  // 方向单位向量按画幅折算成"占画面宽高的比例"，长图上斜着画才真的是 45 度
  const ux = cos / aspect;
  const uy = sin;
  const len = Math.hypot(ux, uy) || 1;
  return {
    o,
    aspect,
    dirX: ux / len,
    dirY: uy / len,
    reach: SOURCE_DIST + (o.spread / MAX_SPREAD) * 0.92,
  };
}

function leakNorm(nx, ny, p) {
  const { o, aspect, dirX, dirY, reach } = p;
  const dx = nx - 0.5;
  const dy = ny - 0.5;
  const dist = Math.hypot(dx - dirX * SOURCE_DIST, dy - dirY * SOURCE_DIST);
  const t = 1 - clamp(dist / reach, 0, 1);
  if (t <= 0) return 0;
  // 沿光的方向押一条细长条纹，模拟光从缝里挤进来被片盒边缘切出的形状
  const along = (dx * dirX + dy * dirY) * aspect;
  const across = -dx * dirY + dy * dirX;
  const streak = valueNoise(across * 3.2, along * 1.1 + o.seed, o.seed);
  // 三次方让核心亮得干脆、外圈淡得干净；乘条纹，边缘才不是一块规整的圆
  return Math.pow(t, 2.2) * (0.55 + 0.9 * streak);
}

/**
 * 某个归一化位置（0–1）上的漏光强度。
 * @param {number} x @param {number} y
 * @param {object} opts
 * @param {number} aspect 画幅宽高比，让衰减在长图上不是一个被拉长的椭圆
 */
export function leakAt(x, y, opts, aspect = 1) {
  const o = normalize(opts);
  if (o.amount <= 0) return 0;
  const rad = (o.angle * Math.PI) / 180;
  const ux = Math.cos(rad) / aspect;
  const uy = Math.sin(rad);
  const len = Math.hypot(ux, uy) || 1;
  return leakNorm(x, y, {
    o,
    aspect,
    dirX: ux / len,
    dirY: uy / len,
    reach: SOURCE_DIST + (o.spread / MAX_SPREAD) * 0.92,
  });
}

/** 滤色混合：只变亮，不压暗任何东西 —— 漏光是额外进镜头的光。 */
export function screenMix(channel, light, k) {
  const a = channel / 255;
  const b = (light / 255) * k;
  return Math.round((1 - (1 - a) * (1 - b)) * 255);
}

/**
 * @param {Uint8ClampedArray} data
 * @param {number} width @param {number} height
 * @param {object} opts
 * @returns {{touched:boolean, peak:number}}
 */
export function lightLeak(data, width, height, opts) {
  const o = normalize(opts);
  if (o.amount < 0.5) return { touched: false, peak: 0 };
  // 空画布没有像素可改，别报「改过了」——上层据此决定要不要重绘
  if (width < 1 || height < 1) return { touched: false, peak: 0 };
  const k = o.amount / MAX_AMOUNT;
  const [tr, tg, tb] = tintOf(o.warmth);
  const p = plan(o, width, height);
  let peak = 0;
  for (let y = 0; y < height; y++) {
    const ny = (y + 0.5) / height;
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      if (data[i + 3] === 0) continue;
      const w = leakNorm((x + 0.5) / width, ny, p);
      if (w <= 0.002) continue;
      if (w > peak) peak = w;
      const a = w * k;
      data[i] = screenMix(data[i], tr, a);
      data[i + 1] = screenMix(data[i + 1], tg, a);
      data[i + 2] = screenMix(data[i + 2], tb, a);
    }
  }
  return { touched: true, peak };
}
