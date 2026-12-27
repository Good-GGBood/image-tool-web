// 局部对比增强（CLAHE：限制对比度的自适应直方图均衡）。
// 整图均衡会把局部差异抹平，CLAHE 把画面切成小格、每格单独拉一次直方图，
// 再做双线性插值把格与格的接缝抹掉。零 DOM：只吃 ImageData 形状的对象。

import { clamp } from "./format.js";

export const DEFAULT = {
  strength: 0, // 0 到 1，0 表示不动
  tiles: 8, // 每边切几格
  clip: 8, // 削峰限度：越小越保守，越大越接近"把每格拉满"
};

export const TILES = [4, 8, 16];
export const CLIPS = [4, 8, 16, 32];

/** 分块大小：图很小的时候按边长自动减格，不然一格只有几个像素 */
export function tileCount(width, height, wanted) {
  const n = Math.round(Number(wanted) || DEFAULT.tiles);
  const limit = Math.max(2, Math.floor(Math.min(width, height) / 16));
  return clamp(Math.min(n, limit), 2, 32);
}

function lumOf(r, g, b) {
  return r * 0.299 + g * 0.587 + b * 0.114;
}

/**
 * 每格一张 256 项映射表。
 * 先统计该格的亮度直方图，把超过 clip 限度的峰削掉（多出来的平均分给所有档），
 * 再累加成 CDF —— 这一步就是"直方图均衡"，只是范围被限制在格子里。
 * @returns {Uint8Array[]} 长度 tiles*tiles，每项 256 字节
 */
export function buildLuts(data, width, height, tiles, clip) {
  const nx = tiles;
  const n = nx * nx;
  const hist = new Float64Array(n * 256);
  const counts = new Float64Array(n);

  for (let y = 0; y < height; y++) {
    const ty = Math.min(nx - 1, Math.floor((y * nx) / height));
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      if (data[i + 3] === 0) continue;
      const tx = Math.min(nx - 1, Math.floor((x * nx) / width));
      const cell = ty * nx + tx;
      hist[cell * 256 + Math.round(lumOf(data[i], data[i + 1], data[i + 2]))] += 1;
      counts[cell] += 1;
    }
  }

  // 每格允许的最大峰值：平均数 × clip。图太小时至少给 1。
  const limit = Math.max(1, (width * height) / n / 256) * clip;
  const luts = new Array(n);

  for (let cell = 0; cell < n; cell++) {
    const base = cell * 256;
    const lut = new Uint8Array(256);
    const total = counts[cell];
    if (total === 0) {
      for (let i = 0; i < 256; i++) lut[i] = i;
      luts[cell] = lut;
      continue;
    }

    let excess = 0;
    for (let i = 0; i < 256; i++) {
      const v = hist[base + i];
      if (v > limit) {
        excess += v - limit;
        hist[base + i] = limit;
      }
    }
    // 削下来的平均分回去，不能丢 —— 丢了会让整格变暗
    const share = excess / 256;
    for (let i = 0; i < 256; i++) hist[base + i] += share;

    let acc = 0;
    for (let i = 0; i < 256; i++) {
      acc += hist[base + i];
      lut[i] = clamp(Math.round((acc / total) * 255), 0, 255);
    }
    luts[cell] = lut;
  }
  return luts;
}

/**
 * 原地增强一块像素。返回是否真的做了事。
 * 亮度被抬多少，RGB 就按比例抬多少 —— 直接改三通道会把色相弄偏。
 * @param {Uint8ClampedArray} data
 */
export function applyClahe(data, width, height, opts = {}) {
  const strength = clamp(opts.strength ?? DEFAULT.strength, 0, 1);
  if (!strength) return false;

  const nx = tileCount(width, height, opts.tiles ?? DEFAULT.tiles);
  const clip = clamp(opts.clip ?? DEFAULT.clip, 1, 64);
  const luts = buildLuts(data, width, height, nx, clip);
  const cellW = width / nx;
  const cellH = height / nx;

  // 每一列落在哪两格之间、隔多远，先算好 —— 主循环里就不用再做除法与 floor
  const colA = new Int32Array(width);
  const colB = new Int32Array(width);
  const colF = new Float32Array(width);
  for (let x = 0; x < width; x++) {
    const u = (x + 0.5) / cellW - 0.5;
    const i = Math.floor(u);
    const x0 = clamp(i, 0, nx - 1);
    colA[x] = x0;
    colB[x] = Math.min(nx - 1, x0 + 1);
    colF[x] = clamp(u - i, 0, 1);
  }

  // 逐行取 4 张表并内联双线性 —— 每像素 4 次查表，函数调用在这里太贵
  for (let y = 0; y < height; y++) {
    const v = (y + 0.5) / cellH - 0.5;
    const iy = Math.floor(v);
    const y0 = clamp(iy, 0, nx - 1);
    const y1 = Math.min(nx - 1, y0 + 1);
    const fy = clamp(v - iy, 0, 1);
    const r0 = y0 * nx;
    const r1 = y1 * nx;

    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      if (data[i + 3] === 0) continue;
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      const l = r * 0.299 + g * 0.587 + b * 0.114;
      // 亮度取整当查表下标，夹在 0..255
      const idx = Math.min(255, Math.max(0, Math.round(l)));

      const ca = colA[x];
      const cb = colB[x];
      const fx = colF[x];
      const a = luts[r0 + ca][idx];
      const bb = luts[r0 + cb][idx];
      const c = luts[r1 + ca][idx];
      const d = luts[r1 + cb][idx];
      const top = a + (bb - a) * fx;
      const bot = c + (d - c) * fx;
      const mapped = top + (bot - top) * fy;

      const want = l + (mapped - l) * strength;
      // 纯黑没法按比例抬，直接给灰度
      const k = l > 0.5 ? want / l : 0;
      if (k === 0) {
        data[i] = want;
        data[i + 1] = want;
        data[i + 2] = want;
      } else {
        data[i] = r * k;
        data[i + 1] = g * k;
        data[i + 2] = b * k;
      }
    }
  }
  return true;
}
