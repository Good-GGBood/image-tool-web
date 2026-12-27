// 大理石纹（湿拓画）：把画面的颜色搅成一层层流纹，纹与纹之间压一道深色石脉。
//
// 跟已有的几个「重画一遍」不是一回事：
//   油画是 Kuwahara —— 结构不动，只把每一块抹平成一笔颜料；
//   水彩是颜色顺水走、边上积一圈深色，但位置还是原来的位置；
//   蜡笔是蜡挂在纸齿上，形状也在原地；
//   这里换的是「像素从哪儿来」：整幅被两个噪声场各推一下，颜色被拉成一条条流纹，
//   原来的房子还认得出轮廓，但已经像搅拌过的大理石。
//
// 四条必须成立：
// 1. 横向和纵向必须是两个独立的噪声场。只用一个场（或者用一个场的正负）推，
//    整幅只是整体平移，出来是一层错位的重影，看不出漩涡。
// 2. 噪声场在粗网格上算、采样时双线性插值。逐像素算四层 fbm 是白烧时间 ——
//    这张场本来就是低频的，粗网格（几十个像素一格）插出来肉眼看不出差别。
// 3. 石脉是「相邻两个像素落在不同色带」的那条缝，不是噪声超过某个阈值的地方。
//    按阈值取会把整片深色区域都当成脉，那是蒙了一层灰，不是石头。
// 4. 颜色取自原图（保住色相，只换亮度档位），不是另配一套大理石色 ——
//    另配一套就成了「贴一张大理石图上去」，跟这张照片没关系了。
//
// 零 DOM 依赖，纯数组运算。

export const DEFAULT = { amount: 0, scale: 50, swirl: 45, bands: 6, vein: 55, seed: 13 };

export const MIN_BANDS = 3;
export const MAX_BANDS = 16;
export const MIN_SCALE = 0;
export const MAX_SCALE = 100;
export const MIN_SWIRL = 0;
export const MAX_SWIRL = 100;
export const MIN_VEIN = 0;
export const MAX_VEIN = 100;

export const PRESETS = [
  { key: "none", label: "不做", amount: 0, scale: 50, swirl: 45, bands: 6, vein: 55, seed: 13 },
  { key: "paper", label: "轻拓", amount: 62, scale: 34, swirl: 30, bands: 5, vein: 34, seed: 5 },
  { key: "stone", label: "石纹", amount: 100, scale: 56, swirl: 58, bands: 7, vein: 62, seed: 13 },
  { key: "ink", label: "浓墨", amount: 100, scale: 42, swirl: 72, bands: 4, vein: 78, seed: 29 },
  { key: "flow", label: "流水", amount: 92, scale: 72, swirl: 90, bands: 9, vein: 30, seed: 41 },
];

/** 网格格宽占短边的比例：scale 0 是最细（约 1.2%），100 是最粗（约 8.7%）。 */
const CELL_MIN = 0.012;
const CELL_MAX = 0.087;

/** 石脉最多往深色推多少级。 */
const VEIN_DEPTH = 96;

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

function num(value, fallback) {
  if (value === null || value === undefined || value === "") return fallback;
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

export function normalize(opts = {}) {
  return {
    amount: clamp(num(opts.amount, DEFAULT.amount), 0, 100),
    scale: clamp(num(opts.scale, DEFAULT.scale), MIN_SCALE, MAX_SCALE),
    swirl: clamp(num(opts.swirl, DEFAULT.swirl), MIN_SWIRL, MAX_SWIRL),
    bands: Math.round(clamp(num(opts.bands, DEFAULT.bands), MIN_BANDS, MAX_BANDS)),
    vein: clamp(num(opts.vein, DEFAULT.vein), MIN_VEIN, MAX_VEIN),
    seed: ((Math.round(num(opts.seed, DEFAULT.seed)) % 100000) + 100000) % 100000,
  };
}

export function isIdentity(opts) {
  return normalize(opts).amount <= 0.5;
}

export function presetOf(key) {
  const hit = PRESETS.find((p) => p.key === key);
  return hit ? { ...hit } : { ...DEFAULT };
}

/* ---------------- 噪声 ---------------- */

function hash2(x, y, seed) {
  let h = Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263) + Math.imul(seed | 0, 1442695041);
  h = (h ^ (h >>> 13)) | 0;
  h = Math.imul(h, 1274126177);
  h = (h ^ (h >>> 16)) >>> 0;
  return h / 4294967295;
}

const fade = (t) => t * t * (3 - 2 * t);

function valueNoise(x, y, seed) {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const xf = fade(x - xi);
  const yf = fade(y - yi);
  const a = hash2(xi, yi, seed);
  const b = hash2(xi + 1, yi, seed);
  const c = hash2(xi, yi + 1, seed);
  const d = hash2(xi + 1, yi + 1, seed);
  return (a + (b - a) * xf) * (1 - yf) + (c + (d - c) * xf) * yf;
}

function fbm(x, y, seed, octaves) {
  let sum = 0;
  let amp = 1;
  let norm = 0;
  let fx = x;
  let fy = y;
  for (let o = 0; o < octaves; o++) {
    sum += valueNoise(fx, fy, seed + o * 37) * amp;
    norm += amp;
    amp *= 0.5;
    fx *= 2.03;
    fy *= 2.01;
  }
  return sum / norm;
}

/* ---------------- 粗网格位移场 ---------------- */

let FX = new Float32Array(0);
let FY = new Float32Array(0);

function ensureGrid(n) {
  if (FX.length < n) {
    FX = new Float32Array(n);
    FY = new Float32Array(n);
  }
}

/**
 * 造两张位移场：每个节点是 -1..1 的推力，横竖各一张、各用各的种子。
 * 返回网格尺寸与节点间距，供采样时换算。
 */
export function warpGrid(width, height, opts) {
  const o = normalize(opts);
  const short = Math.min(width, height) || 1;
  const cell = Math.max(3, short * (CELL_MIN + (o.scale / 100) * (CELL_MAX - CELL_MIN)));
  const gw = Math.max(3, Math.ceil(width / cell) + 1);
  const gh = Math.max(3, Math.ceil(height / cell) + 1);
  ensureGrid(gw * gh);
  const stepX = width / (gw - 1);
  const stepY = height / (gh - 1);
  for (let j = 0; j < gh; j++) {
    for (let i = 0; i < gw; i++) {
      const k = j * gw + i;
      FX[k] = fbm(i * 0.86, j * 0.86, o.seed, 3) * 2 - 1;
      FY[k] = fbm(i * 0.83 + 31.7, j * 0.79 + 11.3, o.seed + 57, 3) * 2 - 1;
    }
  }
  // fbm 是几层平均出来的，实测峰峰值只有 ±0.75 上下 —— 直接当 -1..1 用，
  // 漩涡滑块拉到头也只推到承诺幅度的四分之三。这里按实测峰值归一，
  // 滑块与「挪了多少像素」才是线性关系。
  let sx = 1e-6;
  let sy = 1e-6;
  for (let k = 0; k < gw * gh; k++) {
    if (Math.abs(FX[k]) > sx) sx = Math.abs(FX[k]);
    if (Math.abs(FY[k]) > sy) sy = Math.abs(FY[k]);
  }
  for (let k = 0; k < gw * gh; k++) {
    FX[k] = clamp(FX[k] / sx, -1, 1);
    FY[k] = clamp(FY[k] / sy, -1, 1);
  }
  // x / y 是给测试和面板看的快照（内部采样走模块级那两块，避免每帧再分配）
  return { gw, gh, stepX, stepY, cell, x: FX.slice(0, gw * gh), y: FY.slice(0, gw * gh) };
}

function gridAt(w, x, y) {
  const gx = clamp(x / w.stepX, 0, w.gw - 1.0001);
  const gy = clamp(y / w.stepY, 0, w.gh - 1.0001);
  const i0 = gx | 0;
  const j0 = gy | 0;
  const tx = gx - i0;
  const ty = gy - j0;
  const k = j0 * w.gw + i0;
  const a = FX[k];
  const b = FX[k + 1];
  const c = FX[k + w.gw];
  const d = FX[k + w.gw + 1];
  const fx = (a + (b - a) * tx) * (1 - ty) + (c + (d - c) * tx) * ty;
  const e = FY[k];
  const f = FY[k + 1];
  const g = FY[k + w.gw];
  const h = FY[k + w.gw + 1];
  const fy = (e + (f - e) * tx) * (1 - ty) + (g + (h - g) * tx) * ty;
  return [fx, fy];
}

/* ---------------- 采样 ---------------- */

function sampleChannel(data, width, height, x, y, c) {
  // 边缘夹取：补透明会在四周留一圈「没被搅过」的洞
  const px = x < 0 ? 0 : x > width - 1 ? width - 1 : x;
  const py = y < 0 ? 0 : y > height - 1 ? height - 1 : y;
  const x0 = Math.floor(px);
  const y0 = Math.floor(py);
  const x1 = x0 < width - 1 ? x0 + 1 : x0;
  const y1 = y0 < height - 1 ? y0 + 1 : y0;
  const tx = px - x0;
  const ty = py - y0;
  const i00 = (y0 * width + x0) * 4 + c;
  const i10 = (y0 * width + x1) * 4 + c;
  const i01 = (y1 * width + x0) * 4 + c;
  const i11 = (y1 * width + x1) * 4 + c;
  return (data[i00] + (data[i10] - data[i00]) * tx) * (1 - ty)
    + (data[i01] + (data[i11] - data[i01]) * tx) * ty;
}

/* ---------------- 主流程 ---------------- */

let SAMP = new Float32Array(0);
let BAND = new Int16Array(0);
let LUM = new Float32Array(0);

function ensureBuffers(n) {
  if (SAMP.length < n * 3) SAMP = new Float32Array(n * 3);
  if (BAND.length < n) BAND = new Int16Array(n);
  if (LUM.length < n) LUM = new Float32Array(n);
}

/** 亮度分位：档位要铺在「这张图自己的亮度范围」里，不是铺在 0–255 上。 */
function rangeOf(count) {
  const hist = new Uint32Array(256);
  for (let i = 0; i < count; i++) {
    const v = LUM[i];
    const b = v < 0 ? 0 : v > 255 ? 255 : Math.round(v);
    hist[b]++;
  }
  const pick = (share) => {
    let acc = 0;
    const target = count * share;
    for (let v = 0; v < 256; v++) {
      acc += hist[v];
      if (acc >= target) return v;
    }
    return 255;
  };
  return [pick(0.02), pick(0.98)];
}

/**
 * 把画面搅成大理石纹。
 * 返回 { touched, bands, cell, coverage, lo, hi } —— coverage 是被石脉压到的像素比例，
 * lo/hi 是档位铺开的那段亮度范围。
 */
export function marbling(data, width, height, opts) {
  const o = normalize(opts);
  const empty = { touched: 0, bands: o.bands, cell: 0, coverage: 0, lo: 0, hi: 255 };
  if (!width || !height || !data || data.length < width * height * 4) return empty;
  if (o.amount <= 0.5) return empty;

  const w = warpGrid(width, height, o);
  const n = width * height;
  ensureBuffers(n);

  const short = Math.min(width, height) || 1;
  const amp = short * 0.22 * (o.swirl / 100);
  const k = o.amount / 100;

  // 第一趟：按位移场取样，颜色先原样收下；亮度单独存一份供统计与分档
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      const [fx, fy] = gridAt(w, x + 0.5, y + 0.5);
      const sx = x + fx * amp;
      const sy = y + fy * amp;
      const r = sampleChannel(data, width, height, sx, sy, 0);
      const g = sampleChannel(data, width, height, sx, sy, 1);
      const b = sampleChannel(data, width, height, sx, sy, 2);
      SAMP[i * 3] = r;
      SAMP[i * 3 + 1] = g;
      SAMP[i * 3 + 2] = b;
      LUM[i] = 0.299 * r + 0.587 * g + 0.114 * b;
    }
  }

  // 档位铺在这张图自己的亮度范围里：铺在 0–255 上的话，低对比的片子会被
  // 直接拉成黑白分明几条带（那是色调分离，不是大理石）。
  const [lo, hi] = rangeOf(n);
  const span = hi - lo;
  const quantize = span >= 8;
  const level = quantize ? span / (o.bands - 1) : 0;

  let touched = 0;
  for (let i = 0; i < n; i++) {
    const luma = LUM[i];
    if (!quantize) {
      BAND[i] = 0;
      continue;
    }
    const q = lo + Math.round((luma - lo) / level) * level;
    SAMP[i * 3] = clamp(q + (SAMP[i * 3] - luma), 0, 255);
    SAMP[i * 3 + 1] = clamp(q + (SAMP[i * 3 + 1] - luma), 0, 255);
    SAMP[i * 3 + 2] = clamp(q + (SAMP[i * 3 + 2] - luma), 0, 255);
    BAND[i] = Math.round((q - lo) / level);
    if (Math.abs(q - luma) > 0.5) touched++;
  }

  // 第二趟：相邻两像素落在不同档位的那条缝就是石脉，一条缝只压一次
  const veinK = (o.vein / 100) * VEIN_DEPTH * k;
  let veinPixels = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      const d = i * 4;
      if (data[d + 3] === 0) continue;
      const band = BAND[i];
      const right = x + 1 < width ? BAND[i + 1] : band;
      const down = y + 1 < height ? BAND[i + width] : band;
      let dark = 0;
      if (right !== band) dark = 1;
      if (down !== band) dark = 1;
      const sr = SAMP[i * 3];
      const sg = SAMP[i * 3 + 1];
      const sb = SAMP[i * 3 + 2];
      let nr = sr;
      let ng = sg;
      let nb = sb;
      if (dark && veinK > 0) {
        veinPixels++;
        nr = sr * (1 - veinK / 255);
        ng = sg * (1 - veinK / 255);
        nb = sb * (1 - veinK / 255);
      }
      data[d] = data[d] + (nr - data[d]) * k;
      data[d + 1] = data[d + 1] + (ng - data[d + 1]) * k;
      data[d + 2] = data[d + 2] + (nb - data[d + 2]) * k;
    }
  }

  return {
    touched,
    bands: o.bands,
    cell: Math.round(w.cell * 10) / 10,
    coverage: veinPixels / n,
    lo,
    hi,
  };
}
