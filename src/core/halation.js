// 胶片光渗（halation）：胶片的乳剂层把强光散射开，再被片基背面反射回来，
// 于是在高光周围留一圈红橙色的光晕 —— 这是模拟片、"电影感"最明显的那个特征。
//
// 三条铁律：
//   ① 只从高光出发，不从整幅亮度出发：否则就是给画面蒙一层暖纱，不是光渗。
//   ② 加的是「被染了色的散射光」，按通道加权（红 1、绿 0.42、蓝 0.28）：红光穿得最远、
//      蓝光被乳剂吸收得最多，所以光晕偏红橙。加光量本身正比于高光强度，暗处光渗≈0，
//      所以暗部不会发紫 —— 这是加固定红色做不到的。
//   ③ 光渗有两层：紧贴高光的一圈亮环，加一层摊得很开的暗晕。只糊一个半径
//      看起来就是柔焦滤镜，看不出是胶片。

export const DEFAULT = { strength: 0, threshold: 72, radius: 34, tint: 60, halo: 45 };

export const MIN_RADIUS = 2;
export const MAX_RADIUS = 120;

/** 宽晕相对紧环的倍数：两层加起来才有一圈亮环 + 一片暗晕的结构 */
export const HALO_SPAN = 2.6;

/** 散射光的染色：红橙。乘在这个颜色上，红光穿得最远、蓝光被吸收得最多。 */
export const TINT_RGB = [1, 0.42, 0.28];

/** 阈值的软膝宽度（0–1）：硬切会让光渗边界跟着画面纹理跳 */
export const KNEE = 0.18;

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function num(value, fallback) {
  if (value === null || value === undefined || value === "") return fallback;
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

export function normalize(opts) {
  const o = opts ?? {};
  return {
    strength: clamp(num(o.strength, DEFAULT.strength), 0, 100),
    threshold: clamp(num(o.threshold, DEFAULT.threshold), 0, 100),
    radius: clamp(num(o.radius, DEFAULT.radius), MIN_RADIUS, MAX_RADIUS),
    tint: clamp(num(o.tint, DEFAULT.tint), 0, 100),
    halo: clamp(num(o.halo, DEFAULT.halo), 0, 100),
  };
}

export function isIdentity(opts) {
  return !(normalize(opts).strength > 0.5);
}

/** 半径按短边折算：同一组参数在大图小图上视觉一致 */
export function radiusOf(radius, width, height) {
  const short = Math.min(width, height);
  const r = Math.round((short * clamp(radius, MIN_RADIUS, MAX_RADIUS)) / 400);
  return Math.max(1, r);
}

/** 染色向量：tint=0 是中性白（等于普通柔光），tint=100 是纯红橙散射 */
export function tintOf(tint) {
  const t = clamp(num(tint, DEFAULT.tint), 0, 100) / 100;
  return TINT_RGB.map((c) => 1 + (c - 1) * t);
}

export function lumaOf(r, g, b) {
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
}

/**
 * 高光遮罩：只对「够亮」的地方给权重，亮过阈值的那一段按软膝爬满。
 * 返回亮度加权的量（0–1），高光越亮、越白，权重越大。
 */
export function highlightMask(data, w, h, threshold) {
  const n = w * h;
  const out = new Float32Array(n);
  const thr = clamp(num(threshold, DEFAULT.threshold), 0, 100) / 100;
  if (thr >= 1) return out;
  const span = Math.max(KNEE, 1 - thr);
  for (let i = 0; i < n; i++) {
    const p = i * 4;
    if (data[p + 3] === 0) continue;
    const l = lumaOf(data[p], data[p + 1], data[p + 2]);
    if (l <= thr) continue;
    // 软膝：越过阈值后一小段内线性爬满，再往上封顶
    const t = clamp((l - thr) / span, 0, 1);
    out[i] = t * t * (3 - 2 * t) * l;
  }
  return out;
}

let A = new Float32Array(0);
let B = new Float32Array(0);
let C = new Float32Array(0);
let TMP = new Float32Array(0);

function ensure(n) {
  if (A.length >= n) return;
  A = new Float32Array(n);
  B = new Float32Array(n);
  C = new Float32Array(n);
  TMP = new Float32Array(n);
}

function boxH(src, dst, w, h, r) {
  const span = r * 2 + 1;
  const inv = 1 / span;
  for (let y = 0; y < h; y++) {
    const row = y * w;
    let sum = 0;
    for (let i = -r; i <= r; i++) sum += src[row + clamp(i, 0, w - 1)];
    for (let x = 0; x < w; x++) {
      dst[row + x] = sum * inv;
      sum -= src[row + clamp(x - r, 0, w - 1)];
      sum += src[row + clamp(x + r + 1, 0, w - 1)];
    }
  }
}

function boxV(src, dst, w, h, r) {
  const span = r * 2 + 1;
  const inv = 1 / span;
  for (let x = 0; x < w; x++) {
    let sum = 0;
    for (let i = -r; i <= r; i++) sum += src[clamp(i, 0, h - 1) * w + x];
    for (let y = 0; y < h; y++) {
      dst[y * w + x] = sum * inv;
      sum -= src[clamp(y - r, 0, h - 1) * w + x];
      sum += src[clamp(y + r + 1, 0, h - 1) * w + x];
    }
  }
}

function blur(src, dst, w, h, r) {
  if (r < 1) {
    dst.set(src.subarray(0, w * h));
    return;
  }
  boxH(src, TMP, w, h, r);
  boxV(TMP, dst, w, h, r);
}

/**
 * @param {Uint8ClampedArray} data
 * @param {{strength?:number,threshold?:number,radius?:number,tint?:number,halo?:number}|null} opts
 * @returns {{touched:number, radius:number, reached:number}}
 */
export function halation(data, width, height, opts) {
  if (isIdentity(opts) || width < 1 || height < 1) {
    return { touched: 0, radius: 0, reached: 0 };
  }
  if (!data || data.length < width * height * 4) {
    return { touched: 0, radius: 0, reached: 0 };
  }
  const o = normalize(opts);
  const n = width * height;
  ensure(n);

  const mask = highlightMask(data, width, height, o.threshold);
  // 紧环：一个半径内的散射
  blur(mask, A, width, height, radiusOf(o.radius, width, height));
  // 宽晕：把紧环再摊开一次，得到贴得远、但很淡的那一片
  blur(A, B, width, height, Math.max(1, Math.round(radiusOf(o.radius, width, height) * HALO_SPAN)));

  const wide = o.halo / 100;
  const tight = 1 - wide;
  const k = o.strength / 100;
  const [tr, tg, tb] = tintOf(o.tint);
  // 固定增益：两层叠加后峰值约 0.32，乘这个系数让满强度大约加 0.55 的亮度
  const GAIN = 1.7;

  let touched = 0;
  let reached = 0;
  for (let i = 0; i < n; i++) {
    const p = i * 4;
    if (data[p + 3] === 0) continue;
    const g = (A[i] * tight + B[i] * wide) * k * GAIN * 255;
    if (g < 0.5) continue;
    const r0 = data[p];
    const g0 = data[p + 1];
    const b0 = data[p + 2];
    data[p] = r0 + g * tr;
    data[p + 1] = g0 + g * tg;
    data[p + 2] = b0 + g * tb;
    touched++;
    if (g >= 1.5) reached++;
  }

  return { touched, radius: radiusOf(o.radius, width, height), reached: reached / n };
}
