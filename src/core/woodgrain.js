/**
 * 木纹 —— 把画面压成一块木板：年轮当底子，画面当烙上去的深浅。
 *
 * 五条判据：
 *
 *   1. 年轮是同心环，不是噪声条纹。
 *      年轮是「一年一圈」的距离场：同一个半径上一定是同一圈，一圈围着一圈。
 *      直接铺一层横纹放大看是布纹 —— 它没有环心，也围不起来。
 *      做法：取到环心的距离当相位。环心放在画外：弦切面的板子上，年轮是一段段弧。
 *
 *   2. 一圈里早材宽、晚材窄，两段不是一半一半。
 *      春天长的木质疏松、颜色浅，占掉大半圈；夏末长的致密、颜色深，只占末尾一小段。
 *      平分的话每一圈都像斑马线，不像树。
 *
 *   3. 木纹有方向：导管（棕眼）沿年轮切线拉长，不是等方噪点。
 *      横切开的板子上，棕眼是一道道顺着纹理的短沟；等方噪点看着像砂纸。
 *
 *   4. 木头颜色是一段梯度，不是常数染色。
 *      早材浅、晚材深、棕眼再压一层；同一块板子上没有两处是一样的颜色。
 *
 *   5. 木面有起伏：按晚材的相位当高度场打明暗。
 *      只压颜色的话像贴了一张木纹纸，没有刨过的板子那种沟壑。
 *
 * 排序：跟锈蚀同一格 —— 它换的是表面材质，必须在所有调色之后、锐化之前。
 * 调色（曲线/色阶/白平衡）会把木头的暖黄拉回中性；锐化会把棕眼拉出一圈硬边，
 * 看着像塑料贴膜而不是木头。
 */

export const MIN_RING = 0;
export const MAX_RING = 100;
export const MIN_WARP = 0;
export const MAX_WARP = 100;
export const MIN_PORE = 0;
export const MAX_PORE = 100;
export const MIN_RELIEF = 0;
export const MAX_RELIEF = 100;

/** 四档木种：早材端、晚材端。中间按晚材程度插值。 */
export const KINDS = [
  ["oak", "橡木（暖黄）"],
  ["pine", "松木（浅白）"],
  ["walnut", "胡桃（深褐）"],
  ["ebony", "黑檀（近黑）"],
];

const PALETTE = {
  oak: { pale: [212, 172, 116], deep: [148, 100, 54] },
  pine: { pale: [231, 205, 152], deep: [182, 142, 82] },
  walnut: { pale: [138, 96, 60], deep: [72, 46, 28] },
  ebony: { pale: [62, 56, 50], deep: [22, 20, 19] },
};

export const PRESETS = [
  { key: "oakboard", label: "橡木板", amount: 70, kind: "oak", ring: 42, warp: 35, pore: 45, relief: 55, seed: 11 },
  { key: "pineline", label: "松木纹", amount: 60, kind: "pine", ring: 30, warp: 55, pore: 30, relief: 40, seed: 23 },
  { key: "walnut", label: "胡桃木", amount: 85, kind: "walnut", ring: 55, warp: 40, pore: 55, relief: 60, seed: 7 },
  { key: "ebony", label: "黑檀", amount: 90, kind: "ebony", ring: 62, warp: 30, pore: 40, relief: 50, seed: 31 },
];

export const DEFAULT = {
  amount: 0,
  kind: "oak",
  ring: 42,
  warp: 35,
  pore: 45,
  relief: 55,
  seed: 11,
};

/** 早材占一圈的多少（晚材从这之后才开始）。 */
const LATE_ON = 0.7;
/** 晚材结束的位置：接近 1 又不到 1，留一条极细的界。 */
const LATE_OFF = 0.985;
/** 晚材最深处的颜色权重：不拉满，留一点早材的底。 */
const LATE_TONE = 0.92;
/** 棕眼处颜色压深的比例。 */
const PORE_TONE = 0.55;
/** 明暗幅度。 */
const SHADE_GAIN = 0.42;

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
    ring: int(o.ring, DEFAULT.ring, MIN_RING, MAX_RING),
    warp: int(o.warp, DEFAULT.warp, MIN_WARP, MAX_WARP),
    pore: int(o.pore, DEFAULT.pore, MIN_PORE, MAX_PORE),
    relief: int(o.relief, DEFAULT.relief, MIN_RELIEF, MAX_RELIEF),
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

/** 一圈有多宽：按短边折算，保证大小图上「一圈占画面的比例」看起来一致。 */
export function periodOf(ring, width, height) {
  const t = (int(ring, DEFAULT.ring, MIN_RING, MAX_RING) - MIN_RING) / (MAX_RING - MIN_RING);
  const short = Math.max(1, Math.min(width, height));
  return Math.max(2, short * (0.03 + 0.25 * (1 - t)));
}

/** 环心：放在画外，环在画面里是一段段弧，像一块弦切的板子。 */
export function centerOf(seed, width, height) {
  const s = ((int(seed, DEFAULT.seed, -100000, 100000) % 100000) + 100000) % 100000;
  return {
    x: width * (0.15 + hash2(s, 17, 91) * 0.7),
    y: -height * (0.2 + hash2(s, 41, 13) * 0.55),
  };
}

/**
 * 一圈里的晚材程度：相位 p ∈ [0,1)，0 是早材，1 是晚材最深处。
 * 早材宽（0 – 0.7），晚材窄（0.7 – 0.985），交界处起得快。
 */
export function profileOf(p) {
  const t = p < 0 ? 0 : p >= 1 ? 1 : p;
  const rise = smoothstep((t - LATE_ON) / 0.12);
  const fall = 1 - smoothstep((t - 0.93) / 0.055);
  return rise * fall;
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

// 晚材程度同时是高度场；棕眼单独一张，因为它只压颜色、不参与明暗的坡度。
let T = new Float32Array(0);
let P = new Float32Array(0);

function ensure(n) {
  if (T.length === n) return;
  T = new Float32Array(n);
  P = new Float32Array(n);
}

/**
 * 压木纹。
 * @returns {{touched:number, period:number, kind:string}}
 */
export function woodgrain(data, width, height, opts) {
  const o = normalize(opts);
  const out = { touched: 0, period: periodOf(o.ring, width, height), kind: o.kind };
  if (width <= 0 || height <= 0 || !data || data.length < width * height * 4) return out;
  if (isIdentity(o)) return out;

  const n = width * height;
  const period = out.period;
  const warpAmp = (0.05 + 0.5 * (o.warp / 100)) * period;
  const poreK = o.pore / 100;
  const reliefK = o.relief / 100;
  const k0 = o.amount / 100;
  const pal = PALETTE[o.kind];
  const [pr, pg, pb] = pal.pale;
  const [dr, dg, db] = pal.deep;
  const c = centerOf(o.seed, width, height);
  const seed = o.seed;
  // 横向压扁一点：纹理沿板子的长度方向拉长，年轮成了扁弧。
  const KX = 0.62;
  const noiseCell = Math.max(4, period * 2.2);
  const poreLen = Math.max(3, period * 0.9);
  const poreWid = Math.max(1, period * 0.18);

  ensure(n);

  // 第一遍：晚材相位 + 棕眼。两件事都得先算完，第二遍才谈得上按坡度打光。
  for (let y = 0, i = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1, i += 1) {
      const dx = (x - c.x) * KX;
      const dy = y - c.y;
      let d = Math.sqrt(dx * dx + dy * dy);
      // 年轮不是完美的圆：低频扰动让每圈有宽有窄、有起伏。
      if (warpAmp > 0) {
        d += (valueNoise(x / noiseCell, y / noiseCell, seed) - 0.5) * 2 * warpAmp;
      }
      const ph = d / period;
      T[i] = profileOf(ph - Math.floor(ph));

      if (poreK > 0) {
        // 沿纹理拉长：横向一格很宽、纵向一格很窄，噪声就成了细沟。
        const u = x / poreLen + (valueNoise(x / noiseCell, y / noiseCell, seed + 71) - 0.5) * 0.8;
        const v = y / poreWid;
        const nz = valueNoise(u, v, seed + 37);
        P[i] = nz > 0.82 ? (nz - 0.82) / 0.18 : 0;
      }
    }
  }

  // 第二遍：上色 + 打光。
  for (let y = 0, i = 0; y < height; y += 1) {
    const y0 = y > 0 ? y - 1 : 0;
    const y1 = y < height - 1 ? y + 1 : height - 1;
    for (let x = 0; x < width; x += 1, i += 1) {
      const j = i * 4;
      if (data[j + 3] === 0) continue;

      const x0 = x > 0 ? x - 1 : 0;
      const x1 = x < width - 1 ? x + 1 : width - 1;
      const pore = P[i] * poreK;

      // 晚材比早材硬、刨过之后略凹：按相位场的坡度打明暗，光从左上。
      const gx = (T[y * width + x1] - T[y * width + x0]) * 0.5;
      const gy = (T[y1 * width + x] - T[y0 * width + x]) * 0.5;
      const slope = clamp(-(gx * 0.75 + gy * 0.66) * 5.5, -1, 1);
      const shade = 1 + slope * SHADE_GAIN * reliefK - pore * 0.34;

      // 画面自己的明暗决定「烙」得多深：亮处木色亮、暗处木色沉。
      const lum = (0.299 * data[j] + 0.587 * data[j + 1] + 0.114 * data[j + 2]) / 255;
      const gain = (0.72 + 0.56 * lum) * shade;

      const t = clamp01(T[i] * LATE_TONE + pore * PORE_TONE);
      const r = clamp((pr + (dr - pr) * t) * gain, 0, 255);
      const g = clamp((pg + (dg - pg) * t) * gain, 0, 255);
      const b = clamp((pb + (db - pb) * t) * gain, 0, 255);

      data[j] = data[j] + (r - data[j]) * k0;
      data[j + 1] = data[j + 1] + (g - data[j + 1]) * k0;
      data[j + 2] = data[j + 2] + (b - data[j + 2]) * k0;
      out.touched += 1;
    }
  }

  return out;
}
