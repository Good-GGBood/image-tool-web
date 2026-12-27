// 拓片（rubbing）—— 把照片「拓」成一张宣纸上的墨迹。
//
// 真拓片是这么来的：纸铺在刻好的石头（或浮雕）上，纸扫进凹处，墨只拍在**凸起来的那一面**。
// 所以拓片和浮雕照片的明暗是**反的** —— 照片里亮的地方（受光面）先吃墨，印出来是黑的；
// 刻进去的字反而留白。碑帖上「黑底白字」就是这么来的。
//
// 三条判据：
//   1. 墨是**二值**的：纸齿要么沾到墨要么没沾到，中间没有灰色。灰阶只能靠**点密度**还回来 ——
//      所以必须有一层「先着墨的还是后着墨的」排布，而不是把像素算成灰。
//   2. 排布要像**点**，不像雪花屏。用一张按格子的随机值当阈值（同一格里共用一个值），
//      再按离格心的距离往中心收 —— 中心先着墨，就长成一个个圆点；纯按像素取随机数
//      在 50% 明度上是一片电视雪花。
//   3. 纸齿要**以 0.5 为中心**上下抖，不能只在一边加。偏到一边时整幅不是发黑就是发白，
//      滑杆推到哪头都不对。
//
// 还有两件必须有的：墨会顺着纸纤维晕开一点点（`bleed`），以及抬起来的那道棱比平面先吃墨
// （按梯度加一点权重）—— 少了这两样，出来的只是一张抖动过的黑白图，不是拓出来的。

export const MODES = [
  ["stele", "碑刻（亮处着墨）"],
  ["silhouette", "剪影（暗处着墨）"],
];

export const DEFAULT = {
  ink: 0,
  mode: "stele",
  grain: 55,
  dot: 45,
  bleed: 35,
  contrast: 50,
  seed: 7,
};

export const MIN_INK = 0;
export const MAX_INK = 100;
export const MIN_GRAIN = 0;
export const MAX_GRAIN = 100;
export const MIN_DOT = 0;
export const MAX_DOT = 100;
export const MIN_BLEED = 0;
export const MAX_BLEED = 100;
export const MIN_CONTRAST = 0;
export const MAX_CONTRAST = 100;

/** 纸色：偏暖的米白，不是纯白 —— 纯白出来像复印纸，不像手工纸 */
export const PAPER = [233, 227, 212];
/** 墨色：不用纯黑。松烟墨偏冷、油烟墨偏暖，这里取中间偏暖一点，压得住纸色又不发蓝 */
export const INK = [34, 30, 28];

const CELL_MIN = 1.15;
const CELL_MAX = 3.6;
const EDGE_GAIN = 0.1;
const HALO_GAIN = 0.55;
const EPS = 1e-6;

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);

function num(value, fallback) {
  if (value === null || value === undefined || value === "") return fallback;
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function pickMode(value) {
  for (let i = 0; i < MODES.length; i++) if (MODES[i][0] === value) return MODES[i][0];
  return DEFAULT.mode;
}

function fixSeed(value) {
  const n = Math.round(num(value, DEFAULT.seed));
  return ((n % 100000) + 100000) % 100000;
}

export function normalize(opts) {
  const o = opts ?? {};
  return {
    ink: clamp(num(o.ink, DEFAULT.ink), MIN_INK, MAX_INK),
    mode: pickMode(o.mode),
    grain: clamp(num(o.grain, DEFAULT.grain), MIN_GRAIN, MAX_GRAIN),
    dot: clamp(num(o.dot, DEFAULT.dot), MIN_DOT, MAX_DOT),
    bleed: clamp(num(o.bleed, DEFAULT.bleed), MIN_BLEED, MAX_BLEED),
    contrast: clamp(num(o.contrast, DEFAULT.contrast), MIN_CONTRAST, MAX_CONTRAST),
    seed: fixSeed(o.seed),
  };
}

export function isIdentity(opts) {
  const o = opts ?? {};
  return num(o.ink, DEFAULT.ink) <= 0.5;
}

/** 点的大小：格子边长（像素）。越小点越细，越大越像粗纸 */
export function cellOf(dot) {
  return CELL_MIN + (clamp(num(dot, DEFAULT.dot), MIN_DOT, MAX_DOT) / 100) * (CELL_MAX - CELL_MIN);
}

/** 纸齿抖动的幅度：grain 0 是一张没有纤维的铜版纸，100 是粗草纸 */
export function toothOf(grain) {
  return clamp(num(grain, DEFAULT.grain), MIN_GRAIN, MAX_GRAIN) / 100;
}

/** 反差：把「多少亮度算着墨」这条线拉陡或压平 */
export function contrastOf(contrast) {
  return 0.55 + (clamp(num(contrast, DEFAULT.contrast), MIN_CONTRAST, MAX_CONTRAST) / 100) * 1.5;
}

function hash2(x, y, seed) {
  let h = (x | 0) * 374761393 + (y | 0) * 668265263 + (seed | 0) * 1274126177;
  h = (h ^ (h >>> 13)) * 1274126177;
  h = h ^ (h >>> 16);
  return (h >>> 0) / 4294967296;
}

// 8×8 的 Bayer 阵：同一格内部靠它把点边打碎，不然一格是一个方块
const BAYER8 = (() => {
  const base = [
    [0, 32, 8, 40, 2, 34, 10, 42],
    [48, 16, 56, 24, 50, 18, 58, 26],
    [12, 44, 4, 36, 14, 46, 6, 38],
    [60, 28, 52, 20, 62, 30, 54, 22],
    [3, 35, 11, 43, 1, 33, 9, 41],
    [51, 19, 59, 27, 49, 17, 57, 25],
    [15, 47, 7, 39, 13, 45, 5, 37],
    [63, 31, 55, 23, 61, 29, 53, 21],
  ];
  const out = new Float32Array(64);
  for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) out[y * 8 + x] = base[y][x] / 64;
  return out;
})();

let LUM = new Float32Array(0);
let TONE = new Float32Array(0);
let COVER = new Float32Array(0);
let HALO = new Float32Array(0);
let TMP = new Float32Array(0);

function ensure(n) {
  if (LUM.length === n) return;
  LUM = new Float32Array(n);
  TONE = new Float32Array(n);
  COVER = new Float32Array(n);
  HALO = new Float32Array(n);
  TMP = new Float32Array(n);
}

function boxH(src, dst, width, height, radius) {
  const span = radius * 2 + 1;
  for (let y = 0; y < height; y++) {
    const row = y * width;
    let sum = 0;
    for (let k = -radius; k <= radius; k++) {
      const x = k < 0 ? 0 : k >= width ? width - 1 : k;
      sum += src[row + x];
    }
    for (let x = 0; x < width; x++) {
      dst[row + x] = sum / span;
      const outX = x - radius < 0 ? 0 : x - radius;
      const inX = x + radius + 1 >= width ? width - 1 : x + radius + 1;
      sum += src[row + inX] - src[row + outX];
    }
  }
}

function boxV(src, dst, width, height, radius) {
  const span = radius * 2 + 1;
  for (let x = 0; x < width; x++) {
    let sum = 0;
    for (let k = -radius; k <= radius; k++) {
      const y = k < 0 ? 0 : k >= height ? height - 1 : k;
      sum += src[y * width + x];
    }
    for (let y = 0; y < height; y++) {
      dst[y * width + x] = sum / span;
      const outY = y - radius < 0 ? 0 : y - radius;
      const inY = y + radius + 1 >= height ? height - 1 : y + radius + 1;
      sum += src[inY * width + x] - src[outY * width + x];
    }
  }
}

/**
 * 拓一张。
 * @param {Uint8ClampedArray} data RGBA
 * @returns {{touched:number, cell:number, mode:string, density:number}}
 */
export function rubbing(data, width, height, opts) {
  const o = normalize(opts);
  const result = { touched: 0, cell: cellOf(o.dot), mode: o.mode, density: 0 };
  if (!data || data.length < 4) return result;
  if (width < 1 || height < 1) return result;
  const n = width * height;
  if (data.length < n * 4) return result;
  if (o.ink <= 0.5) return result;

  const k = o.ink / 100;
  const cell = result.cell;
  const invCell = 1 / cell;
  const toothK = toothOf(o.grain);
  const gain = contrastOf(o.contrast);
  const invert = o.mode === "silhouette";

  ensure(n);

  // ① 亮度 + 梯度。梯度只加一处权重：抬起来的那道棱比平面先吃墨。
  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      const i = row + x;
      const p = i * 4;
      LUM[i] = (0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2]) / 255;
    }
  }

  for (let y = 0; y < height; y++) {
    const row = y * width;
    const up = (y > 0 ? y - 1 : 0) * width;
    const down = (y < height - 1 ? y + 1 : height - 1) * width;
    for (let x = 0; x < width; x++) {
      const left = x > 0 ? x - 1 : 0;
      const right = x < width - 1 ? x + 1 : width - 1;
      const grad =
        (Math.abs(LUM[row + right] - LUM[row + left]) + Math.abs(LUM[down + x] - LUM[up + x])) * 0.5;
      // 亮处着墨时，棱也是亮的；暗处着墨时同理。梯度永远往「该着墨」的方向加。
      let t = invert ? 1 - LUM[row + x] : LUM[row + x];
      t = clamp01(0.5 + (t - 0.5) * gain);
      t = clamp01(t + grad * EDGE_GAIN);
      TONE[row + x] = t;
    }
  }

  // ② 纸齿排布：格子内共用一个随机值 → 长出一个个点；格心比格角先着墨 → 点变圆；
  //    再叠一层 8×8 Bayer → 点边不是方块；最后一层按像素的纤维抖动，墨只沾在毛头上。
  for (let y = 0; y < height; y++) {
    const row = y * width;
    const cy = Math.floor(y * invCell);
    const fy = y * invCell - cy - 0.5;
    const band = y & 7;
    for (let x = 0; x < width; x++) {
      const cx = Math.floor(x * invCell);
      const fx = x * invCell - cx - 0.5;
      const rad = Math.min(1, Math.sqrt(fx * fx + fy * fy) * 2);
      const rank = hash2(cx, cy, o.seed);
      const fine = BAYER8[band * 8 + (x & 7)];
      const fiber = hash2(x, y, o.seed + 613);
      const thr = 0.62 * rank + 0.24 * fine + 0.14 * rad + (fiber - 0.5) * toothK * 0.35;
      COVER[row + x] = TONE[row + x] > thr ? 1 : 0;
    }
  }

  // ③ 墨晕：墨顺纸纤维化开一圈。只取很淡的一点，多了就成糊。
  const radius = Math.round((o.bleed / 100) * 3);
  let haloGain = 0;
  if (radius >= 1) {
    boxH(COVER, TMP, width, height, radius);
    boxV(TMP, HALO, width, height, radius);
    haloGain = (o.bleed / 100) * HALO_GAIN;
  }

  // ④ 上色：纸色（带纤维与老化）打底，墨按覆盖量压上去。
  let touched = 0;
  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      const i = row + x;
      const p = i * 4;
      if (data[p + 3] === 0) continue;

      // 纸：两层纤维 + 一点点整幅不均（手工纸的帘纹）
      const f1 = hash2(x, y, o.seed + 71) - 0.5;
      const f2 = hash2(x >> 2, y, o.seed + 137) - 0.5;
      const shade = 1 + f1 * toothK * 0.055 + f2 * toothK * 0.05;
      const pr = PAPER[0] * shade;
      const pg = PAPER[1] * shade;
      const pb = PAPER[2] * shade;

      let a = COVER[i] * 0.94;
      if (haloGain > 0 && a < 1) {
        const extra = HALO[i] * haloGain;
        if (extra > a) a = extra > 1 ? 1 : extra;
      }
      if (a <= 0.002) {
        data[p] = pr;
        data[p + 1] = pg;
        data[p + 2] = pb;
        continue;
      }
      if (a > 1) a = 1;
      touched++;

      // 墨也不是一块死黑：点在中心厚、在边上薄
      const core = COVER[i] > 0 ? 1 : 0.55;
      const ir = INK[0] + f1 * 10 * core;
      const ig = INK[1] + f1 * 9 * core;
      const ib = INK[2] + f1 * 9 * core;

      const or = pr * (1 - a) + ir * a;
      const og = pg * (1 - a) + ig * a;
      const ob = pb * (1 - a) + ib * a;

      data[p] = data[p] + (or - data[p]) * k;
      data[p + 1] = data[p + 1] + (og - data[p + 1]) * k;
      data[p + 2] = data[p + 2] + (ob - data[p + 2]) * k;
    }
  }

  result.touched = touched;
  result.density = n > 0 ? touched / n : 0;
  return result;
}
