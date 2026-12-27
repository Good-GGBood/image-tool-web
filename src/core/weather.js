/**
 * 天气：往照片里加一场雨、一场雪，或者一层雾。
 *
 * 三种天气都是"先造一张覆盖平面，再按平面把像素往白里推"，只是平面的来源不同：
 *   - 雨是一个个被拉长的点子，沿着倾斜方向排下来，越往下越淡；
 *   - 雪是一个个圆点，大小不一，边缘是软的；
 *   - 雾是低频噪声，用格点哈希加双线性插值造，近处淡远处浓。
 *
 * 为什么全部程序生成：真实雨雪素材叠上去要跟着图的分辨率缩放，而且很难保证同一张图
 * 每次得到一样的结果。这里全部由整数哈希给随机数，同一个 seed 永远得同一场雨。
 *
 * 覆盖平面用"取最大"而不是"相加"：相加会让重叠处迅速饱和成一片死白，
 * 取最大则重叠处仍然是那个点子的亮度，与真实雨雪的观感一致。
 */

export const MODES = [
  ["rain", "下雨"],
  ["snow", "下雪"],
  ["fog", "起雾"],
];

export const DEFAULT = { kind: "rain", strength: 0, density: 45, size: 50, angle: 12, seed: 7 };

export const MAX_ANGLE = 80;

const MAX_DROPS = 4000;
const FOG_CELL = 0.22; // 雾的格点间距，按短边百分比算

/** 整数哈希：同一个 (i, seed) 永远得同一个 0–1 之间的数。 */
function hash(i, seed) {
  let x = Math.imul(i ^ seed, 0x27d4eb2d);
  x ^= x >>> 15;
  x = Math.imul(x | 0, 0x85ebca6b);
  x ^= x >>> 13;
  return (x >>> 0) / 4294967296;
}

function num(v, fallback) {
  if (v === null || v === undefined || v === "") return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

export function normalize(opts) {
  const o = opts ?? {};
  const kind = MODES.some(([k]) => k === o.kind) ? o.kind : DEFAULT.kind;
  return {
    kind,
    strength: clamp(num(o.strength, DEFAULT.strength), 0, 100),
    density: clamp(num(o.density, DEFAULT.density), 0, 100),
    size: clamp(num(o.size, DEFAULT.size), 0, 100),
    angle: clamp(num(o.angle, DEFAULT.angle), -MAX_ANGLE, MAX_ANGLE),
    seed: Math.abs(Math.round(num(o.seed, DEFAULT.seed))) % 100000,
  };
}

export function isIdentity(opts) {
  return !(normalize(opts).strength > 0.5);
}

/** 在覆盖平面上盖一个软边圆点，取最大值而不是累加。 */
function stamp(plane, w, h, cx, cy, radius, peak) {
  const r = Math.max(0.5, radius);
  const x0 = Math.max(0, Math.floor(cx - r));
  const x1 = Math.min(w - 1, Math.ceil(cx + r));
  const y0 = Math.max(0, Math.floor(cy - r));
  const y1 = Math.min(h - 1, Math.ceil(cy + r));
  const inv = 1 / r;
  for (let y = y0; y <= y1; y++) {
    const dy = (y + 0.5 - cy) * inv;
    for (let x = x0; x <= x1; x++) {
      const dx = (x + 0.5 - cx) * inv;
      const d2 = dx * dx + dy * dy;
      if (d2 >= 1) continue;
      const a = (1 - d2) * peak;
      const i = y * w + x;
      if (a > plane[i]) plane[i] = a;
    }
  }
}

/** 雨：一串被拉长的点子，沿倾斜方向排开，越往下越淡。 */
function rainPlane(w, h, o) {
  const plane = new Float32Array(w * h);
  if (o.density <= 0) return plane;
  const unit = Math.min(w, h);
  const span = Math.max(4, unit * 0.05);
  const count = Math.min(MAX_DROPS, Math.round((o.density / 100) * ((w * h) / (span * span))));
  const drop = Math.max(1, unit * (0.0025 + 0.004 * (o.size / 100)));
  const len = Math.max(4, unit * (0.05 + 0.22 * (o.size / 100)));
  const slant = Math.tan((o.angle * Math.PI) / 180);
  for (let k = 0; k < count; k++) {
    const x0 = hash(k * 2, o.seed) * (w + len);
    const y0 = hash(k * 2 + 1, o.seed) * h;
    // 稠密时不要每条都画满：靠 seed 之后那位决定这条的亮度，稀疏处才显得有疏有密
    const bright = 0.45 + 0.55 * hash(k * 2 + 991, o.seed);
    const steps = Math.max(2, Math.round(len / Math.max(1, drop)));
    for (let s = 0; s < steps; s++) {
      const t = s / steps;
      const cx = x0 - t * len * slant;
      const cy = y0 + t * len;
      stamp(plane, w, h, cx, cy, drop, bright * (1 - t * 0.45));
    }
  }
  return plane;
}

/** 雪：一堆大小不一的圆点，越大越少。 */
function snowPlane(w, h, o) {
  const plane = new Float32Array(w * h);
  if (o.density <= 0) return plane;
  const unit = Math.min(w, h);
  const span = Math.max(5, unit * 0.07);
  const count = Math.min(MAX_DROPS, Math.round((o.density / 100) * ((w * h) / (span * span))));
  const base = unit * (0.003 + 0.012 * (o.size / 100));
  const slant = Math.tan((o.angle * Math.PI) / 180) * 0.6;
  for (let k = 0; k < count; k++) {
    const r = base * (0.5 + hash(k * 3 + 5, o.seed));
    const y0 = hash(k * 3, o.seed) * (h + 2 * base);
    const x0 = hash(k * 3 + 1, o.seed) * (w + 2 * base) + (y0 - h * 0.5) * slant;
    stamp(plane, w, h, x0, y0, r, 0.6 + 0.4 * hash(k * 3 + 2, o.seed));
  }
  return plane;
}

/** 雾：两层低频噪声，粗的那层给浓淡分布，细的那层让边界不那么规整。 */
function fogPlane(w, h, o) {
  const plane = new Float32Array(w * h);
  const unit = Math.min(w, h);
  const build = (cell, salt) => {
    const gx = Math.max(2, Math.round(w / cell) + 2);
    const gy = Math.max(2, Math.round(h / cell) + 2);
    const grid = new Float32Array(gx * gy);
    for (let j = 0; j < gy; j++) {
      for (let i = 0; i < gx; i++) grid[j * gx + i] = hash(j * gx + i + salt, o.seed);
    }
    return (x, y) => {
      const fx = clamp(x / cell, 0, gx - 1.001);
      const fy = clamp(y / cell, 0, gy - 1.001);
      const i0 = Math.floor(fx);
      const j0 = Math.floor(fy);
      const tx = fx - i0;
      const ty = fy - j0;
      const a = grid[j0 * gx + i0];
      const b = grid[j0 * gx + i0 + 1];
      const c = grid[(j0 + 1) * gx + i0];
      const d = grid[(j0 + 1) * gx + i0 + 1];
      return (a * (1 - tx) + b * tx) * (1 - ty) + (c * (1 - tx) + d * tx) * ty;
    };
  };
  const coarse = build(Math.max(8, unit * FOG_CELL * (1.4 - o.size / 160)), 17);
  const fine = build(Math.max(4, unit * FOG_CELL * 0.35), 613);
  const thick = 0.35 + 0.65 * (o.density / 100);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const n = coarse(x + 0.5, y + 0.5) * 0.65 + fine(x + 0.5, y + 0.5) * 0.35;
      plane[y * w + x] = clamp((0.25 + 0.75 * n) * thick, 0, 1);
    }
  }
  return plane;
}

/**
 * 往图上加天气。
 * @param {Uint8ClampedArray} data RGBA
 * @param {number} width
 * @param {number} height
 * @param {object} opts
 * @returns {{touched:boolean, marks:number}}
 */
export function weather(data, width, height, opts) {
  const o = normalize(opts);
  if (!(o.strength > 0.5) || width < 1 || height < 1 || data.length < width * height * 4) {
    return { touched: false, marks: 0 };
  }
  const plane = o.kind === "snow" ? snowPlane(width, height, o) : o.kind === "fog" ? fogPlane(width, height, o) : rainPlane(width, height, o);
  const k = o.strength / 100;
  // 雨是水膜上的高光，比雪暗一档：雪是白东西，雨只是把光反上来
  const gain = o.kind === "rain" ? 0.8 : 1;
  let marks = 0;
  for (let i = 0, p = 0; i < plane.length; i++, p += 4) {
    const a = plane[i];
    if (a <= 0.004) continue;
    if (a > 0.05) marks++;
    if (data[p + 3] === 0) continue;
    const f = a * k * gain;
    for (let c = 0; c < 3; c++) data[p + c] = data[p + c] + (255 - data[p + c]) * f;
  }
  return { touched: marks > 0, marks };
}
