/**
 * 立体画 —— 把一张照片藏进一堆看起来只是花纹的点里。斗鸡眼（或放空）看过去，
 * 花纹里会浮出一个凸起来的形状。
 *
 * 来源：搬自 GitHub 上的 [`piellardj/stereogram-webgl`](https://github.com/piellardj/stereogram-webgl)（**MIT**），
 * 算法在 `docs/shaders/stereogram.frag` 的 `computeTileUv()` 里。那份是给 GPU 写的逐像素循环，
 * 搬过来时把循环换成了前缀和，结果一样、一次就能算完一整行：
 *
 *   - 每条「纹」的宽度不是常数，而是 `1 - 深度 × 0.45`：近的地方纹窄、远的地方纹宽。
 *     窄的那一段眼睛要靠得更近才合得上，于是就近了 —— 立体感就是这么来的。
 *   - 从主纹往两边走，每跨过一个像素就把那个像素的宽度加上去/减掉。走出来的位置就是
 *     平铺图案的取样坐标。原 shader 是 `for` 循环一步步走，这里换成对宽度场求前缀和，
 *     再减去主纹起点的前缀和 —— 数学上是同一件事（黎曼和），复杂度从 O(w × 纹数) 降到 O(w)。
 *   - 取样坐标最后除以主纹的宽度，压回 0–1，所以每条纹里都铺着同一份图案。
 *
 * 判据：
 *
 *   1. **同一深度的行必须严格周期**：纹宽不变时，`x` 和 `x + 周期` 取到的是图案上同一个点。
 *      这一条错了，眼睛合不上，看到的就是一片噪点。
 *   2. 周期 = `条纹宽 × (1 - 深度 × 0.45)`：深度变了周期就得跟着变，而且只能是变窄。
 *   3. 深度取 0（全平）时周期就是条纹宽 —— 平的地方不该有起伏。
 *   4. 图案坐标只跟「这一行左边的宽度积分」有关，跟行号无关：竖直方向不串位。
 *   5. 同一组参数 + 同一个 seed 永远是同一幅。
 *
 * 排序：排在所有「改像素」的效果之后，只在水波纹/极坐标这类「重排」之前 ——
 * 它输出的是给人眼看的干涉图，前面任何一步锐化、调色都会把干涉破坏掉。
 */

export const MIN_STRIPES = 3;
export const MAX_STRIPES = 24;
export const MIN_DEPTH = 0;
export const MAX_DEPTH = 100;
export const MIN_DOT = 1;
export const MAX_DOT = 10;

/** 深度 100 时纹宽缩到原来的多少。原 shader 里那个 0.45。 */
const MAX_SHRINK = 0.45;

export const TILES = [
  ["dots", "随机点"],
  ["photo", "原图花纹"],
];

export const PRESETS = [
  { key: "classic", label: "标准", amount: 100, stripes: 10, depth: 60, tile: "dots", dot: 2, invert: false },
  { key: "deep", label: "凸得高", amount: 100, stripes: 12, depth: 100, tile: "dots", dot: 2, invert: false },
  { key: "flat", label: "浅浅一层", amount: 100, stripes: 10, depth: 30, tile: "dots", dot: 2, invert: false },
  { key: "photo", label: "照片花纹", amount: 100, stripes: 8, depth: 70, tile: "photo", dot: 2, invert: false },
];

export const DEFAULT = {
  amount: 0,
  stripes: 10,
  depth: 60,
  tile: "dots",
  dot: 2,
  invert: false,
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
    stripes: int(o.stripes, DEFAULT.stripes, MIN_STRIPES, MAX_STRIPES),
    depth: int(o.depth, DEFAULT.depth, MIN_DEPTH, MAX_DEPTH),
    tile: TILES.some(([k]) => k === o.tile) ? o.tile : DEFAULT.tile,
    dot: int(o.dot, DEFAULT.dot, MIN_DOT, MAX_DOT),
    invert: o.invert === true,
    seed: int(o.seed, DEFAULT.seed, 0, 99999),
  };
}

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

/** 一条纹的基准宽度（像素）。 */
export function stripeWidthOf(width, stripes) {
  const s = int(stripes, DEFAULT.stripes, MIN_STRIPES, MAX_STRIPES);
  return Math.max(6, width / s);
}

/**
 * 某处深度下这条纹实际有多宽（像素）。
 * 深度 0 → 不缩；深度 1 → 缩到 55%（原 shader 的 0.45）。
 */
export function widthAt(depth01, stripeWidth) {
  return stripeWidth * (1 - clamp(depth01, 0, 1) * MAX_SHRINK);
}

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

let DEPTH = new Float32Array(0);
let PREFIX = new Float64Array(0);
let SRC = new Uint8ClampedArray(0);
let TILE = new Uint8ClampedArray(0);

/**
 * 算出每一行「图案坐标」的映射表，不碰像素。
 * 测试直接拿它对周期：同深度的行，`x` 与 `x + 周期` 的坐标必须一样。
 *
 * @returns {{width:number, height:number, stripe:number, cols:Float64Array}}
 *          cols[x] 是 x 这一列取图案的横向坐标（0–1 之间）。
 */
export function columnMap(width, height, opts, depth01) {
  const o = normalize(opts);
  const stripe = stripeWidthOf(width, o.stripes);
  const cols = new Float64Array(width);
  if (!(width > 0) || !(height > 0)) return { width, height, stripe, cols };

  if (PREFIX.length !== width + 1) PREFIX = new Float64Array(width + 1);
  // 图案坐标每走一个像素就前进「1 / 这条纹的宽度」（单位是「条纹」）。
  // 于是走满一条纹（width 个像素）正好前进 1 —— 相邻两条纹取到图案上同一个点，
  // 眼睛错开一条纹看过去就合上了。深度让纹变窄，前进得更快，错开量就小了，于是显得近。
  PREFIX[0] = 0;
  for (let x = 0; x < width; x += 1) {
    const d = depth01 ? depth01[x] : 0;
    PREFIX[x + 1] = PREFIX[x] + 1 / Math.max(1e-6, widthAt(d, stripe));
  }
  const anchor = Math.min(width - 1, Math.max(0, Math.round(width / 2)));
  const base = PREFIX[anchor];
  for (let x = 0; x < width; x += 1) {
    let u = PREFIX[x] - base;
    u -= Math.floor(u);
    // 正好落在整周期上时，浮点累加会给出 0.999999… 或 0.000000…，取到图案的两头。
    // 两头在视觉上是同一条缝，但像素比对会判成「不一样」，所以贴着 1 的相位归到 0。
    if (u > 1 - 1e-9) u = 0;
    // 相位量化到 1e-9：图案一格几十像素，1e-9 连万分之一像素都不到；
    // 但不量化的话，同一个相位会算出 0.09999999999999 和 0.10000000000002，
    // 乘上格数取整就落到相邻两格，周期在像素上就不成立了。
    else u = Math.round(u * 1e9) / 1e9;
    cols[x] = u;
  }
  return { width, height, stripe, cols };
}

/** 随机点图案：一块 dotScale 见方的点阵，四边能接上。 */
function paintDots(size, dotScale, seed) {
  const buf = new Uint8ClampedArray(size * size * 4);
  const rand = mulberry(seed);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const i = (y * size + x) * 4;
      // 每 dotScale 见方一个格子，格子内随机黑白，放大看就是一颗颗点
      const cell = (Math.floor(x / dotScale) * 73 + Math.floor(y / dotScale) * 151 + seed * 7) | 0;
      const v = ((Math.imul(cell ^ (cell >>> 13), 1274126177) >>> 0) / 4294967296) * 0.8 + rand() * 0.2;
      const g = v > 0.5 ? 236 : 28;
      buf[i] = g;
      buf[i + 1] = g;
      buf[i + 2] = g;
      buf[i + 3] = 255;
    }
  }
  return buf;
}

/**
 * 藏一张立体画。
 * @returns {{touched:number, stripes:number, stripe:number, periodMin:number, periodMax:number}}
 */
export function stereogram(data, width, height, opts) {
  const o = normalize(opts);
  const out = { touched: 0, stripes: 0, stripe: 0, periodMin: 0, periodMax: 0 };
  if (width <= 0 || height <= 0 || !data || data.length < width * height * 4) return out;
  if (isIdentity(o)) return out;

  const n = width * height;
  if (DEPTH.length !== n) DEPTH = new Float32Array(n);
  if (SRC.length !== data.length) SRC = new Uint8ClampedArray(data.length);
  SRC.set(data);

  const k = o.amount / 100;
  const mu = o.depth / 100;

  // 深度图：暗 = 近。invert 就翻过来
  for (let i = 0; i < n; i += 1) {
    const j = i * 4;
    const lum = data[j + 3] === 0 ? 255 : (data[j] * 77 + data[j + 1] * 151 + data[j + 2] * 28) >> 8;
    const d = o.invert ? lum / 255 : 1 - lum / 255;
    DEPTH[i] = clamp(d * mu, 0, 1);
  }

  const stripe = stripeWidthOf(width, o.stripes);
  const tileSize = Math.max(8, Math.round(stripe));
  if (o.tile === "photo") {
    // 原图缩成一块 stripe×stripe 的方块，四边对折接上
    if (TILE.length !== tileSize * tileSize * 4) TILE = new Uint8ClampedArray(tileSize * tileSize * 4);
    for (let y = 0; y < tileSize; y += 1) {
      const sy = Math.min(height - 1, Math.floor((y * height) / tileSize));
      for (let x = 0; x < tileSize; x += 1) {
        const sx = Math.min(width - 1, Math.floor((x * width) / tileSize));
        const si = (sy * width + sx) * 4;
        const ti = (y * tileSize + x) * 4;
        TILE[ti] = SRC[si];
        TILE[ti + 1] = SRC[si + 1];
        TILE[ti + 2] = SRC[si + 2];
        TILE[ti + 3] = 255;
      }
    }
  } else {
    if (TILE.length !== tileSize * tileSize * 4) TILE = new Uint8ClampedArray(tileSize * tileSize * 4);
    TILE.set(paintDots(tileSize, Math.max(1, Math.round((o.dot * tileSize) / 48)), o.seed));
  }

  let periodMin = Infinity;
  let periodMax = 0;
  for (let i = 0; i < n; i += 1) {
    const w = widthAt(DEPTH[i], stripe);
    if (w < periodMin) periodMin = w;
    if (w > periodMax) periodMax = w;
  }
  const rowDepth = new Float32Array(width);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) rowDepth[x] = DEPTH[y * width + x];
    const map = columnMap(width, height, o, rowDepth);
    const ty = ((y % tileSize) * tileSize) | 0;
    for (let x = 0; x < width; x += 1) {
      const j = (y * width + x) * 4;
      if (data[j + 3] === 0) continue;
      const tx = Math.min(tileSize - 1, (map.cols[x] * tileSize) | 0);
      const ti = (ty + tx) * 4;
      data[j] += (TILE[ti] - data[j]) * k;
      data[j + 1] += (TILE[ti + 1] - data[j + 1]) * k;
      data[j + 2] += (TILE[ti + 2] - data[j + 2]) * k;
      out.touched += 1;
    }
  }

  out.stripes = o.stripes;
  out.stripe = stripe;
  out.periodMin = periodMin;
  out.periodMax = periodMax;
  return out;
}
