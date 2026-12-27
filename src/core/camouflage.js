/**
 * 迷彩 —— 把照片的配色摊成一片迷彩。花纹是生成的，颜色是从照片里取出来的。
 *
 * 噪声来源：搬自 GitHub 上的 [`jwagner/simplex-noise.js`](https://github.com/jwagner/simplex-noise.js)（**MIT**，
 * Copyright (c) 2018 Jonas Wagner）。搬的是三样：
 *
 *   - 2D 单纯形噪声：斜切系数 `F2 = (√3−1)/2`、反斜切 `G2 = (3−√3)/6`，三个角用 `t = 0.5 − x² − y²`
 *     衰减、`t⁴ · dot(grad, x, y)`，最后乘 70 归一。
 *   - 排列表：0–255 洗牌（`r = i + ⌊random() × (256 − i)⌋`），取 `i & 255` 避免越界。
 *   - 12 个梯度方向（`grad3` 取前两维）。
 *
 * 迷彩本身的分层是自己接的：把 fbm 的值映射到 0–1，按一组「越往后越窄」的阈值切成分层 ——
 * 这样最暗的那层（底色）占大片，亮的那几层只是零星的块，跟真实迷彩的疏密一致。
 * 阈值等分的话每层各占 1/N，看着像色卡不像迷彩。
 *
 * 判据：
 *
 *   1. 强度 100 时，画面里的颜色不超过调色板的层数。
 *   2. 每一层都得有面积：任何一层低于 1.5% 就说明阈值切歪了。
 *   3. 数码迷彩：每个 `pixel × pixel` 的方块内部必须完全同色。
 *   4. 花纹尺度只跟 `scale` 有关：`scale` 越大，颜色边界的总长越短。
 *   5. 同一组参数 + 同一个 seed 永远是同一片。
 */

export const MIN_LAYERS = 2;
export const MAX_LAYERS = 6;
export const MIN_SCALE = 6;
export const MAX_SCALE = 80;
export const MIN_PIXEL = 2;
export const MAX_PIXEL = 24;

export const STYLES = [
  ["woodland", "丛林"],
  ["digital", "数码"],
];

export const PALETTES = [
  ["photo", "照片配色"],
  ["woodland", "林地"],
  ["desert", "沙漠"],
  ["snow", "雪地"],
  ["urban", "城市"],
];

/** 固定调色板，暗 → 亮。 */
const FIXED = {
  woodland: [
    [26, 31, 20],
    [45, 59, 34],
    [74, 93, 52],
    [107, 91, 62],
  ],
  desert: [
    [93, 79, 55],
    [125, 106, 74],
    [163, 144, 107],
    [194, 177, 137],
  ],
  snow: [
    [107, 115, 108],
    [141, 150, 141],
    [185, 191, 182],
    [232, 234, 230],
  ],
  urban: [
    [35, 37, 42],
    [58, 61, 66],
    [91, 96, 102],
    [131, 136, 142],
  ],
};

export const DEFAULT = {
  amount: 0,
  style: "woodland",
  palette: "photo",
  layers: 4,
  scale: 22,
  pixel: 6,
  seed: 11,
};

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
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
    style: STYLES.some(([k]) => k === o.style) ? o.style : DEFAULT.style,
    palette: PALETTES.some(([k]) => k === o.palette) ? o.palette : DEFAULT.palette,
    layers: int(o.layers, DEFAULT.layers, MIN_LAYERS, MAX_LAYERS),
    scale: int(o.scale, DEFAULT.scale, MIN_SCALE, MAX_SCALE),
    pixel: int(o.pixel, DEFAULT.pixel, MIN_PIXEL, MAX_PIXEL),
    seed: int(o.seed, DEFAULT.seed, 0, 99999),
  };
}

export function isIdentity(input) {
  const o = input ?? {};
  return Number(o.amount ?? 0) <= 0.5;
}

// ---------------- 搬自 simplex-noise.js 的部分 ----------------

const F2 = 0.5 * (Math.sqrt(3) - 1);
const G2 = (3 - Math.sqrt(3)) / 6;

/** 12 个梯度方向，只用前两维（原库是 12 × 3 的 Float32Array）。 */
const GRAD = new Float32Array([
  1, 1, 0, -1, 1, 0, 1, -1, 0, -1, -1, 0, 1, 0, 1, -1, 0, 1, 1, 0, -1, -1, 0, -1, 0, 1, 1, 0, -1, 1, 0, 1, -1, 0, -1,
  -1,
]);

function mulberry(seed) {
  let a = (seed | 0) + 0x6d2b79f5;
  return function next() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * 原库的排列表：0–255 洗牌，再**复制成 512**。
 * 512 这一半是关键 —— 取梯度时下标是 `ii + perm[jj]`，两个都到 255，
 * 不铺成 512 就会读到表外拿到 undefined，整片场变成 NaN。
 */
function permutation(seed) {
  const rand = mulberry(seed);
  const p = new Uint8Array(256);
  for (let i = 0; i < 256; i += 1) p[i] = i;
  for (let i = 0; i < 255; i += 1) {
    const r = i + ((rand() * (256 - i)) | 0);
    const aux = p[i];
    p[i] = p[r];
    p[r] = aux;
  }
  const perm = new Uint8Array(512);
  for (let i = 0; i < 512; i += 1) perm[i] = p[i & 255];
  return perm;
}

/** 原库 noise2D 的逐行搬法，返回 −1…1。 */
function noise2D(perm, xin, yin) {
  const s = (xin + yin) * F2;
  const i = Math.floor(xin + s);
  const j = Math.floor(yin + s);
  const t = (i + j) * G2;
  const x0 = xin - (i - t);
  const y0 = yin - (j - t);
  let i1;
  let j1;
  if (x0 > y0) {
    i1 = 1;
    j1 = 0;
  } else {
    i1 = 0;
    j1 = 1;
  }
  const x1 = x0 - i1 + G2;
  const y1 = y0 - j1 + G2;
  const x2 = x0 - 1 + 2 * G2;
  const y2 = y0 - 1 + 2 * G2;
  const ii = i & 255;
  const jj = j & 255;
  let n0 = 0;
  let n1 = 0;
  let n2 = 0;
  let t0 = 0.5 - x0 * x0 - y0 * y0;
  if (t0 >= 0) {
    const gi = (perm[ii + perm[jj]] % 12) * 3;
    t0 *= t0;
    n0 = t0 * t0 * (GRAD[gi] * x0 + GRAD[gi + 1] * y0);
  }
  let t1 = 0.5 - x1 * x1 - y1 * y1;
  if (t1 >= 0) {
    const gi = (perm[ii + i1 + perm[jj + j1]] % 12) * 3;
    t1 *= t1;
    n1 = t1 * t1 * (GRAD[gi] * x1 + GRAD[gi + 1] * y1);
  }
  let t2 = 0.5 - x2 * x2 - y2 * y2;
  if (t2 >= 0) {
    const gi = (perm[ii + 1 + perm[jj + 1]] % 12) * 3;
    t2 *= t2;
    n2 = t2 * t2 * (GRAD[gi] * x2 + GRAD[gi + 1] * y2);
  }
  return 70 * (n0 + n1 + n2);
}

/** 四层叠加，幅度 1 / 0.5 / 0.25 / 0.125。 */
function fbm(perm, x, y, octaves = 4) {
  let sum = 0;
  let amp = 1;
  let norm = 0;
  let fx = x;
  let fy = y;
  for (let o = 0; o < octaves; o += 1) {
    sum += noise2D(perm, fx, fy) * amp;
    norm += amp;
    amp *= 0.5;
    fx = fx * 2.03 + 17.1;
    fy = fy * 2.01 + 9.7;
  }
  return sum / norm;
}

// ---------------- 迷彩 ----------------

let FIELD = new Float32Array(0);
let SRC = new Uint8ClampedArray(0);

/**
 * 从画面里取一组颜色：按亮度排序分成 n 段，每段求平均。
 * 照片配色就该是这张照片自己的颜色，而不是外面塞进来的一套。
 */
export function paletteOf(data, width, height, n) {
  const total = width * height;
  if (!data || total <= 0) return [];
  const hist = new Uint32Array(256);
  let counted = 0;
  for (let i = 0; i < total; i += 1) {
    const j = i * 4;
    if (data[j + 3] === 0) continue;
    const lum = (data[j] * 77 + data[j + 1] * 151 + data[j + 2] * 28) >> 8;
    hist[lum] += 1;
    counted += 1;
  }
  if (counted === 0) return [];
  const bands = Math.max(1, Math.min(8, n | 0));
  const sum = new Float64Array(bands * 3);
  const cnt = new Uint32Array(bands);
  for (let i = 0; i < total; i += 1) {
    const j = i * 4;
    if (data[j + 3] === 0) continue;
    const lum = (data[j] * 77 + data[j + 1] * 151 + data[j + 2] * 28) >> 8;
    const b = Math.min(bands - 1, Math.floor((lum / 256) * bands));
    sum[b * 3] += data[j];
    sum[b * 3 + 1] += data[j + 1];
    sum[b * 3 + 2] += data[j + 2];
    cnt[b] += 1;
  }
  const out = new Array(bands).fill(null);
  for (let b = 0; b < bands; b += 1) {
    if (cnt[b] > 0) out[b] = [sum[b * 3] / cnt[b], sum[b * 3 + 1] / cnt[b], sum[b * 3 + 2] / cnt[b]];
  }
  // 空段（这张图根本没有那么暗/那么亮的像素）借用最近的非空段，
  // 借不到就留空 —— 留黑会让整片迷彩出现一块死黑，不是这张图的颜色
  for (let b = 0; b < bands; b += 1) {
    if (out[b]) continue;
    let hit = null;
    for (let d = 1; d < bands && !hit; d += 1) {
      if (b - d >= 0 && out[b - d]) hit = out[b - d];
      else if (b + d < bands && out[b + d]) hit = out[b + d];
    }
    out[b] = hit;
  }
  return out.filter(Boolean);
}

/** 按 256 档直方图把场摊平到 0–1（分位数均衡）。 */
function equalize(field) {
  const bins = new Uint32Array(257);
  let lo = Infinity;
  let hi = -Infinity;
  for (let i = 0; i < field.length; i += 1) {
    if (field[i] < lo) lo = field[i];
    if (field[i] > hi) hi = field[i];
  }
  const span = hi - lo;
  if (!(span > 1e-9)) {
    field.fill(0.5);
    return;
  }
  for (let i = 0; i < field.length; i += 1) {
    const b = Math.min(255, ((field[i] - lo) / span * 255) | 0);
    bins[b] += 1;
  }
  const cdf = new Float64Array(256);
  let run = 0;
  for (let b = 0; b < 256; b += 1) {
    run += bins[b];
    cdf[b] = run / field.length;
  }
  for (let i = 0; i < field.length; i += 1) {
    const b = Math.min(255, ((field[i] - lo) / span * 255) | 0);
    field[i] = cdf[b];
  }
}

/** 每层的阈值：越往后越窄，底色占大片。 */
export function thresholdsOf(layers) {
  const n = Math.max(2, layers | 0);
  const edges = new Float64Array(n);
  // 第一刀在 0.52，后面每刀只留前面一半的宽度：0.52 / 0.76 / 0.88 / 0.94 / 0.97
  let cut = 0.48;
  for (let k = 1; k < n; k += 1) {
    edges[k] = 1 - cut;
    cut *= 0.5;
  }
  return edges;
}

/**
 * 生成迷彩并写进像素。
 * @returns {{touched:number, layers:number, colors:number, coverage:number[]}}
 */
export function camouflage(data, width, height, opts) {
  const o = normalize(opts);
  const out = { touched: 0, layers: 0, colors: 0, coverage: [] };
  if (width <= 0 || height <= 0 || !data || data.length < width * height * 4) return out;
  if (isIdentity(o)) return out;

  const n = width * height;
  if (SRC.length !== data.length) SRC = new Uint8ClampedArray(data.length);
  SRC.set(data);

  const fixed = FIXED[o.palette];
  const pal = fixed ? fixed.slice(0, o.layers) : paletteOf(data, width, height, o.layers);
  if (pal.length < 2) return out;
  const layers = pal.length;

  const perm = permutation(o.seed);
  const edges = thresholdsOf(layers);
  const step = Math.max(1, o.style === "digital" ? o.pixel : 1);
  const inv = 1 / Math.max(1, o.scale);

  // 噪声场在粗网格上算、采样时双线性插值：逐像素算四层 fbm 是白烧时间，
  // 而且迷彩本来就要圆钝的块，不需要像素级的细节。
  // 场点的疏密跟着 scale 走：一个块大约 4 个采样点。
  // 固定成 4 像素的话，scale 拉到 8 时一块只有两个采样点，边界会碎成锯齿。
  const cell = clamp(Math.round(o.scale / 4), 2, 10);
  const fw = Math.ceil(width / cell) + 1;
  const fh = Math.ceil(height / cell) + 1;
  const field = new Float32Array(fw * fh);
  for (let by = 0; by < fh; by += 1) {
    for (let bx = 0; bx < fw; bx += 1) {
      field[by * fw + bx] = fbm(perm, bx * cell * inv, by * cell * inv);
    }
  }
  // 均衡：把场按分位数摊平成 0–1。fbm 的实际幅度只有 ±0.35，不摊平的话
  // 97% 的像素都落在第一层，画出来就是一块纯色。
  equalize(field);

  const k = o.amount / 100;
  const snap = o.style === "digital" ? step : 1;
  const cover = new Float64Array(layers);
  for (let y = 0; y < height; y += 1) {
    const py = snap === 1 ? y : y - (y % snap);
    const gy = Math.min(fh - 1.0001, py / cell);
    const y0 = gy | 0;
    const ty = gy - y0;
    for (let x = 0; x < width; x += 1) {
      const i = y * width + x;
      const j = i * 4;
      if (data[j + 3] === 0) continue;
      // 数码迷彩整块同色：采样点先吸到块的左上角，块内不再有梯度
      const px = snap === 1 ? x : x - (x % snap);
      const gx = Math.min(fw - 1.0001, px / cell);
      const x0 = gx | 0;
      const tx = gx - x0;
      const r0 = field[y0 * fw + x0] + (field[y0 * fw + x0 + 1] - field[y0 * fw + x0]) * tx;
      const r1 = field[(y0 + 1) * fw + x0] + (field[(y0 + 1) * fw + x0 + 1] - field[(y0 + 1) * fw + x0]) * tx;
      const v = r0 + (r1 - r0) * ty;
      let band = 0;
      while (band + 1 < layers && v >= edges[band + 1]) band += 1;
      const c = pal[band];
      data[j] += (c[0] - data[j]) * k;
      data[j + 1] += (c[1] - data[j + 1]) * k;
      data[j + 2] += (c[2] - data[j + 2]) * k;
      cover[band] += 1;
      out.touched += 1;
    }
  }

  const opaque = Math.max(1, out.touched);
  out.layers = layers;
  out.coverage = Array.from(cover, (c) => c / opaque);
  out.colors = out.coverage.filter((c) => c > 0).length;
  return out;
}
