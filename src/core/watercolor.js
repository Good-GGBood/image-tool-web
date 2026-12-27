// 水彩：把照片洗成一片一片的色块，边界上积一圈深色，纸纹从颜色里透出来。
// 跟油画（Kuwahara）的区别：油画是把笔触内的颜色抹平、把边留硬，
// 出来是一块块不透明的颜料；水彩是颜色顺着水走、在边界处停住并积色，
// 中间是半透明的淡淡一层，边界那一线反而最深 —— 那是水退的时候把颜料带过去的。
// 零 DOM：只吃 {data,width,height}。

export const DEFAULT = {
  // spread 0 表示不动：这个对象会进工作区初始状态，写非零等于每张图都被洗一遍
  spread: 0, // 洗开程度（0–100）
  edge: 55, // 边界积色（0–100）
  grain: 40, // 纸纹颗粒（0–100）
  seed: 12,
};

// 扩散的工作尺寸：色块大小要跟画幅成比例，全尺寸上扩散几千轮不现实，
// 所以先缩到短边 ~220 再洗，洗完放大回来。
export const WORK_SHORT = 220;
export const MIN_ITERS = 6;
export const MAX_ITERS = 20;

export const PRESETS = [
  { key: "none", label: "不洗", spread: 0, edge: 55, grain: 40, seed: 12 },
  { key: "wash", label: "淡彩", spread: 34, edge: 48, grain: 32, seed: 12 },
  { key: "classic", label: "水彩", spread: 62, edge: 58, grain: 44, seed: 7 },
  { key: "wet", label: "湿画", spread: 88, edge: 30, grain: 52, seed: 21 },
  { key: "card", label: "粗纸", spread: 72, edge: 70, grain: 78, seed: 33 },
];

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

function num(v, fallback) {
  // null / undefined / "" 都算"没给"：Number(null) 与 Number("") 都是 0，
  // 不挡住的话"字段缺了"会被当成"给了 0"，洗开程度直接被夹成关闭
  if (v === null || v === undefined || v === "") return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

export function normalize(opts) {
  const o = opts ?? {};
  return {
    spread: clamp(Math.round(num(o.spread, DEFAULT.spread)), 0, 100),
    edge: clamp(Math.round(num(o.edge, DEFAULT.edge)), 0, 100),
    grain: clamp(Math.round(num(o.grain, DEFAULT.grain)), 0, 100),
    seed: clamp(Math.round(num(o.seed, DEFAULT.seed)), 1, 99),
  };
}

export function isIdentity(opts) {
  if (!opts) return true;
  return normalize(opts).spread <= 0;
}

export function presetOf(key) {
  return PRESETS.find((p) => p.key === key) ?? null;
}

/** 洗几轮：只跟洗开程度走。大小靠工作尺寸统一，不然 400px 预览与 4000px 导出洗出来是两个样子 */
export function itersFor(spread) {
  if (spread <= 0) return 0;
  return clamp(MIN_ITERS + Math.round((spread / 100) * (MAX_ITERS - MIN_ITERS)), MIN_ITERS, MAX_ITERS);
}

/** 缩到短边 WORK_SHORT 左右需要除几：1 表示不缩 */
export function workScale(width, height) {
  const short = Math.min(width, height);
  if (short <= WORK_SHORT * 1.2) return 1;
  return Math.max(1, Math.round(short / WORK_SHORT));
}

// 整数哈希：不用 Math.random，否则动一下滑杆整幅纸纹重新洗牌
function hash(x, y, s) {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(s, 2246822519);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

const smooth = (t) => t * t * (3 - 2 * t);

/** 一层格点噪声，格距 cell 像素 */
function valueNoise(w, h, cell, seed) {
  const gw = Math.ceil(w / cell) + 2;
  const gh = Math.ceil(h / cell) + 2;
  const grid = new Float32Array(gw * gh);
  for (let gy = 0; gy < gh; gy++) {
    for (let gx = 0; gx < gw; gx++) grid[gy * gw + gx] = hash(gx, gy, seed);
  }
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const fy = y / cell;
    const y0 = Math.floor(fy);
    const ty = smooth(fy - y0);
    for (let x = 0; x < w; x++) {
      const fx = x / cell;
      const x0 = Math.floor(fx);
      const tx = smooth(fx - x0);
      const a = grid[y0 * gw + x0];
      const b = grid[y0 * gw + x0 + 1];
      const c = grid[(y0 + 1) * gw + x0];
      const d = grid[(y0 + 1) * gw + x0 + 1];
      const top = a + (b - a) * tx;
      const bot = c + (d - c) * tx;
      out[y * w + x] = top + (bot - top) * ty;
    }
  }
  return out;
}

/** 盒式缩小到 1/s。颜色按不透明像素加权平均 —— 透明当黑会把色块边界拖脏 */
function shrink(data, w, h, s) {
  const w2 = Math.max(1, Math.ceil(w / s));
  const h2 = Math.max(1, Math.ceil(h / s));
  const out = {
    w: w2,
    h: h2,
    r: new Float32Array(w2 * h2),
    g: new Float32Array(w2 * h2),
    b: new Float32Array(w2 * h2),
    a: new Float32Array(w2 * h2),
  };
  for (let y = 0; y < h2; y++) {
    const y0 = y * s;
    const y1 = Math.min(h, y0 + s);
    for (let x = 0; x < w2; x++) {
      const x0 = x * s;
      const x1 = Math.min(w, x0 + s);
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      let solid = 0;
      for (let yy = y0; yy < y1; yy++) {
        for (let xx = x0; xx < x1; xx++) {
          const p = (yy * w + xx) * 4;
          const al = data[p + 3];
          a += al;
          if (al > 8) {
            const k = al / 255;
            r += data[p] * k;
            g += data[p + 1] * k;
            b += data[p + 2] * k;
            solid += k;
          }
        }
      }
      const i = y * w2 + x;
      const cnt = (y1 - y0) * (x1 - x0);
      if (solid > 0) {
        out.r[i] = r / solid;
        out.g[i] = g / solid;
        out.b[i] = b / solid;
      }
      out.a[i] = a / cnt;
    }
  }
  return out;
}

/** 双线性放大回来 */
function grow(plane, w2, h2, w, h) {
  const out = new Float32Array(w * h);
  const sx = w / w2;
  const sy = h / h2;
  for (let y = 0; y < h; y++) {
    const fy = Math.min(h2 - 1, (y + 0.5) / sy - 0.5);
    const y0 = Math.max(0, Math.floor(fy));
    const y1 = Math.min(h2 - 1, y0 + 1);
    const ty = fy - y0;
    for (let x = 0; x < w; x++) {
      const fx = Math.min(w2 - 1, (x + 0.5) / sx - 0.5);
      const x0 = Math.max(0, Math.floor(fx));
      const x1 = Math.min(w2 - 1, x0 + 1);
      const tx = fx - x0;
      const top = plane[y0 * w2 + x0] + (plane[y0 * w2 + x1] - plane[y0 * w2 + x0]) * tx;
      const bot = plane[y1 * w2 + x0] + (plane[y1 * w2 + x1] - plane[y1 * w2 + x0]) * tx;
      out[y * w + x] = top + (bot - top) * ty;
    }
  }
  return out;
}

/**
 * 各向异性扩散（Perona–Malik）：梯度小的地方当水，梯度大的地方当墙。
 * 一轮就是把每个像素往四个邻居挪一点，挪多少取决于这条边有多"像边"。
 */
function diffuse(plane, w, h, iters, K, alphaOn) {
  const lambda = 0.24;
  const invK2 = 1 / (K * K);
  let a = plane;
  let b = new Float32Array(w * h);
  for (let it = 0; it < iters; it++) {
    for (let y = 0; y < h; y++) {
      const row = y * w;
      const rowM = (y > 0 ? y - 1 : 0) * w;
      const rowP = (y < h - 1 ? y + 1 : h - 1) * w;
      for (let x = 0; x < w; x++) {
        const i = row + x;
        if (alphaOn && !alphaOn[i]) {
          b[i] = a[i];
          continue;
        }
        const xM = x > 0 ? x - 1 : 0;
        const xP = x < w - 1 ? x + 1 : w - 1;
        const c = a[i];
        let sum = 0;
        if (!alphaOn || alphaOn[row + xP]) {
          const d = a[row + xP] - c;
          sum += d / (1 + d * d * invK2);
        }
        if (!alphaOn || alphaOn[row + xM]) {
          const d = a[row + xM] - c;
          sum += d / (1 + d * d * invK2);
        }
        if (!alphaOn || alphaOn[rowM + x]) {
          const d = a[rowM + x] - c;
          sum += d / (1 + d * d * invK2);
        }
        if (!alphaOn || alphaOn[rowP + x]) {
          const d = a[rowP + x] - c;
          sum += d / (1 + d * d * invK2);
        }
        b[i] = c + lambda * sum;
      }
    }
    const t = a;
    a = b;
    b = t;
  }
  plane.set(a);
  return plane;
}

/**
 * @param {Uint8ClampedArray} data RGBA
 * @returns {{touched:boolean, iters:number, scale:number}}
 */
export function watercolor(data, width, height, opts = {}) {
  if (isIdentity(opts) || width < 1 || height < 1) return { touched: false, iters: 0, scale: 1 };
  const o = normalize(opts);
  const w = width;
  const h = height;
  const n = w * h;

  let anyOn = false;
  for (let p = 3; p < data.length; p += 4) {
    if (data[p] > 8) {
      anyOn = true;
      break;
    }
  }
  if (!anyOn) return { touched: false, iters: 0, scale: 1 };

  const iters = itersFor(o.spread);
  const K = 6 + 0.14 * o.spread;
  const s = workScale(w, h);

  // 缩小 → 洗 → 放大。色块大小跟画幅成比例，全尺寸上扩散几千轮不现实
  const small = shrink(data, w, h, s);
  const on = new Uint8Array(small.w * small.h);
  for (let i = 0; i < on.length; i++) on[i] = small.a[i] > 8 ? 1 : 0;
  const planes = [small.r, small.g, small.b];
  for (let c = 0; c < 3; c++) diffuse(planes[c], small.w, small.h, iters, K, on);
  const wash = [0, 1, 2].map((c) => grow(planes[c], small.w, small.h, w, h));

  // 亮度图（洗过的）：边界积色按它的梯度算，所以积在"色块的分界"上，不积在原图的噪点上
  const luma = new Float32Array(n);
  for (let i = 0; i < n; i++) luma[i] = 0.299 * wash[0][i] + 0.587 * wash[1][i] + 0.114 * wash[2][i];

  // 纸纹：两层格点噪声，粗的一层像纸的起伏，细的一层像纤维
  let granule = null;
  if (o.grain > 0) {
    const short = Math.min(w, h);
    const coarse = valueNoise(w, h, Math.max(3, Math.round(short / 46)), o.seed);
    const fine = valueNoise(w, h, Math.max(1, Math.round(short / 190)), o.seed + 53);
    granule = new Float32Array(n);
    for (let i = 0; i < n; i++) granule[i] = (coarse[i] - 0.5) * 1.5 + (fine[i] - 0.5) * 0.7;
  }
  const kGrain = (o.grain / 100) * 18;
  const kEdge = o.edge / 100;

  for (let y = 0; y < h; y++) {
    const yM = y > 0 ? y - 1 : 0;
    const yP = y < h - 1 ? y + 1 : h - 1;
    const row = y * w;
    const rowM = yM * w;
    const rowP = yP * w;
    for (let x = 0; x < w; x++) {
      const i = row + x;
      const p = i * 4;
      if (data[p + 3] <= 8) continue;

      const xM = x > 0 ? x - 1 : 0;
      const xP = x < w - 1 ? x + 1 : w - 1;
      const gx = luma[row + xP] - luma[row + xM] + (luma[rowM + xP] - luma[rowM + xM] + luma[rowP + xP] - luma[rowP + xM]) * 0.5;
      const gy = luma[rowP + x] - luma[rowM + x] + (luma[rowP + xM] - luma[rowM + xM] + luma[rowP + xP] - luma[rowM + xP]) * 0.5;
      // 除以 190：跨一档灰大致积一半，跨整黑白到满
      const mag = clamp(Math.sqrt(gx * gx + gy * gy) / 190, 0, 1);
      // 平方让积色收成一窄条，否则整块色块都会暗下去，像加了个暗角
      const rim = kEdge * mag * mag;
      const dark = 1 - rim * 0.55;
      // 水退的时候颜料往边上挤，色块中间反而更透、更艳
      const sat = 1 + rim * 0.45;

      const l = luma[i];
      // 颜料沉在纸的凹处：洗得越淡（越亮）纸纹越明显，重色块里几乎看不见
      const grainAmt = granule ? kGrain * granule[i] * (0.28 + (l / 255) * 0.72) : 0;
      for (let c = 0; c < 3; c++) {
        const v = wash[c][i];
        data[p + c] = (l + (v - l) * sat) * dark + grainAmt;
      }
    }
  }
  return { touched: true, iters, scale: s };
}
