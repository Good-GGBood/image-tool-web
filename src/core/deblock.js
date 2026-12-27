// 去块效应：抹掉低码率 JPEG 在 8×8 块边界上留下的那圈方格。
//
// 它跟「去色带」「去网纹」都不是一回事：
//   色带是 8 位量化在**平滑渐变**里留下的等值线，位置随机、不周期；
//   网纹是印刷**网点**，周期是一个点距，整片重复；
//   块效应是编码器把画面切成 8×8 的块各自做 DCT，直流系数一量化，
//     每块整体就偏了一点 —— 于是**每隔 8 像素准准地**出现一条阶梯。
//
// 判据三条，缺一不可：
//   1. 位置必须落在块的网格线上（相位 + 整数倍块大小）；
//   2. 跨边界有一道明显的跳变（|q0 − p0| ≥ 门槛）；
//   3. 两侧的块内部各自平坦（|p1 − p0| 与 |q1 − q0| 都远小于那道跳变）。
// 第三条是关键：真实边缘也常常压在网格线上，但真实边缘两侧的内部同样有梯度，
// 而块效应两侧是「平的 → 跳 → 平的」。把这条去掉，就会把画面里所有 8 像素宽的
// 结构都磨一遍。
//
// 修法用 H.264 弱滤波的形状：把跳变的一半各推给两侧，
//   delta = ((q0 − p0) · 3 + (p1 − q1)) / 8
// 它只动 p0 / q0 两个像素，且 p0+q0 的和对每个通道都不变 —— 亮度与色调都不会被改，
// 只是把台阶摊成斜坡。delta 再被 |q0 − p0| / 2 卡住，绝不会把 p0 推过 q0 造成反跳。

// phase 是**块的起点**偏移（标准 JPEG 是 0），边界落在 phase + 块大小 − 1 与它右边一像素之间。
export const DEFAULT = { amount: 0, block: 8, threshold: 6, phase: 0 };

export const MIN_BLOCK = 4;
export const MAX_BLOCK = 32;
export const MIN_THRESHOLD = 1;
export const MAX_THRESHOLD = 40;

// 满强度时 delta 是 raw 的 1.34 倍 —— 纯跳变（两侧全平）恰好被完全填平，
// 再大就会把斜面推过头。
const GAIN = 1.34;

/**
 * 只把「中等幅度的台阶」当块效应。真实边缘也常常正好压在这条网格线上，
 * 但真实边缘两侧的落差要大得多（几十到两百级）。低码率 JPEG 的块边界一般在
 * 十几级以内，所以用一个随门槛走的带上限把真边缘挡在外面 ——
 * 这是本功能与「把所有 8 像素宽的结构都磨一遍」的唯一分界。
 */
export function maxStepOf(threshold) {
  const t = clamp(num(threshold, DEFAULT.threshold), MIN_THRESHOLD, MAX_THRESHOLD);
  return t * 3 + 16;
}

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

function num(value, fallback) {
  if (value === null || value === undefined || value === "") return fallback;
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

export function normalize(opts) {
  const o = opts ?? {};
  const block = clamp(Math.round(num(o.block, DEFAULT.block)), MIN_BLOCK, MAX_BLOCK);
  return {
    amount: clamp(num(o.amount, DEFAULT.amount), 0, 100),
    block,
    threshold: clamp(num(o.threshold, DEFAULT.threshold), MIN_THRESHOLD, MAX_THRESHOLD),
    phase: clamp(Math.round(num(o.phase, DEFAULT.phase)), 0, block - 1),
  };
}

export function isIdentity(opts) {
  return !(normalize(opts).amount > 0.5);
}

let Y = new Float32Array(0);

function ensure(n) {
  if (Y.length === n) return;
  Y = new Float32Array(n);
}

function luma(data, n) {
  for (let i = 0, j = 0; i < n; i++, j += 4) {
    Y[i] = 0.299 * data[j] + 0.587 * data[j + 1] + 0.114 * data[j + 2];
  }
}

/**
 * 自动找网格相位：块效应让「跨边界跳变」在真正的网格线上明显更大。
 * 逐条候选线求平均跳变，取最大的那个；跳变全都差不多说明这张图没有块效应，
 * 返回 0（面板上也会显示「没找到明显的块边」）。
 */
export function detectPhase(data, width, height, block) {
  const w = width | 0;
  const h = height | 0;
  const b = clamp(Math.round(num(block, DEFAULT.block)), MIN_BLOCK, MAX_BLOCK);
  if (w < b + 4 || h < 4 || data.length < w * h * 4) return { phase: 0, contrast: 0 };
  const n = w * h;
  ensure(n);
  luma(data, n);

  const scores = [];
  for (let ph = 0; ph < b; ph++) {
    let sum = 0;
    let cnt = 0;
    for (let x = ph + b - 1; x < w - 1; x += b) {
      if (x < 1) continue;
      for (let y = 0; y < h; y++) {
        const i = y * w + x;
        sum += Math.abs(Y[i + 1] - Y[i]);
        cnt++;
      }
    }
    scores.push(cnt ? sum / cnt : 0);
  }
  let best = 0;
  for (let ph = 1; ph < b; ph++) if (scores[ph] > scores[best]) best = ph;
  const sorted = [...scores].sort((a, b2) => a - b2);
  const median = sorted[sorted.length >> 1] ?? 0;
  return { phase: best, contrast: +(scores[best] - median).toFixed(2) };
}

/**
 * @param {Uint8ClampedArray} data
 * @param {number} width
 * @param {number} height
 * @param {object|null} opts
 * @returns {{touched:number, lines:number, block:number, phase:number}}
 *   lines 是被动过的网格线条数，touched 是被改过的像素数（按像素计，不按通道）。
 */
export function deblock(data, width, height, opts) {
  const w = width | 0;
  const h = height | 0;
  if (isIdentity(opts) || w < MIN_BLOCK + 2 || h < MIN_BLOCK + 2 || data.length < w * h * 4) {
    return { touched: 0, lines: 0, block: 0, phase: 0 };
  }
  const o = normalize(opts);
  const n = w * h;
  ensure(n);
  luma(data, n);

  const k = (o.amount / 100) * GAIN;
  const thr = o.threshold;
  const b = o.block;
  const mark = new Uint8Array(n);
  let lines = 0;

  // 垂直边界：x 与 x+1 之间
  const cap = maxStepOf(o.threshold);
  for (let x = o.phase + b - 1; x < w - 2; x += b) {
    if (x < 1) continue;
    let hit = 0;
    for (let y = 0; y < h; y++) {
      const i = y * w + x;
      if (data[i * 4 + 3] === 0 || data[i * 4 + 7] === 0) continue;
      const p0 = Y[i];
      const q0 = Y[i + 1];
      const step = q0 - p0;
      const a = Math.abs(step);
      if (a < thr || a > cap) continue;
      if (Math.abs(p0 - Y[i - 1]) > a * 0.75) continue;
      if (Math.abs(Y[i + 2] - q0) > a * 0.75) continue;
      const raw = (step * 3 + (Y[i - 1] - Y[i + 2])) / 8;
      const lim = a * 0.5;
      const delta = clamp(raw * k, -lim, lim);
      if (Math.abs(delta) < 0.34) continue;
      const ia = i * 4;
      const ib = ia + 4;
      for (let c = 0; c < 3; c++) {
        data[ia + c] = data[ia + c] + delta;
        data[ib + c] = data[ib + c] - delta;
      }
      mark[i] = 1;
      mark[i + 1] = 1;
      hit++;
    }
    if (hit) lines++;
  }

  // 水平边界：y 与 y+1 之间
  for (let y = o.phase + b - 1; y < h - 2; y += b) {
    if (y < 1) continue;
    let hit = 0;
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (data[i * 4 + 3] === 0 || data[(i + w) * 4 + 3] === 0) continue;
      const p0 = Y[i];
      const q0 = Y[i + w];
      const step = q0 - p0;
      const a = Math.abs(step);
      if (a < thr || a > cap) continue;
      if (Math.abs(p0 - Y[i - w]) > a * 0.75) continue;
      if (Math.abs(Y[i + 2 * w] - q0) > a * 0.75) continue;
      const raw = (step * 3 + (Y[i - w] - Y[i + 2 * w])) / 8;
      const lim = a * 0.5;
      const delta = clamp(raw * k, -lim, lim);
      if (Math.abs(delta) < 0.34) continue;
      const ia = i * 4;
      const ib = ia + w * 4;
      for (let c = 0; c < 3; c++) {
        data[ia + c] = data[ia + c] + delta;
        data[ib + c] = data[ib + c] - delta;
      }
      mark[i] = 1;
      mark[i + w] = 1;
      hit++;
    }
    if (hit) lines++;
  }

  let touched = 0;
  for (let i = 0; i < n; i++) if (mark[i]) touched++;
  return { touched, lines, block: b, phase: o.phase };
}
