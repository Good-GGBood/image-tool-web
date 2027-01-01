// 长截图拼接：手机滚动截的一串图，自动找到重叠的那一段，去掉重复再竖着接起来。
//
// 为什么不是 panorama：那个是绕竖轴转拍的照片，要先柱面展开、还有横向位移与曝光差；
// 滚动截图是**纯竖直平移**、宽度一致、位移是整数行，重叠往往占三分之一屏幕。
// 也不用 stitch：那个按顺序硬拼，重叠区会重复出现一截。
//
// 三件事分开做，各自能测：
//   signature()   每行切成 cols 个桶取亮度均值 —— 横向压缩，纵向保留到行（位移是整数行）
//   findOverlap() 在「B 从 cropTop 开始的那一段」里搜 A 的尾巴，归一化相关 + 峰独占
//   plan()        把重叠折算成画布高度与每张的取源行，粘性导航条按 cropTop 裁掉
//
// 纯计算，零 DOM。

import { lumaPlane } from "./panorama.js";

export const DEFAULT = { minOverlap: 0.15, maxOverlap: 0.9, cols: 64, tolerance: 8, cropTop: 0 };
export const MIN_COLS = 16;
export const MAX_COLS = 256;
export const MAX_CROP = 400;
export const MIN_OVERLAP = 0.05;
export const MAX_OVERLAP = 0.95;
/** 匹配带的行方差下限（灰阶）：整片白底上的"高相关"不算找到重叠 */
export const MIN_CONTENT = 2.2;
/** 归一化相关下限 */
export const MIN_SCORE = 0.8;
/** 固定栏（导航条/状态栏）判定的逐行平均差上限（0–255） */
export const CHROME_ROW_DIFF = 10;
/** 至少这么高的固定栏才值得建议 */
export const MIN_CHROME = 12;
/** 最多认这么高的固定栏 */
export const MAX_CHROME = 240;
/** 峰独占：最优点要比整条曲线中位数高出这么多 */
export const MIN_PNR = 0.05;
/** 逐像素复核的平均绝对差上限（0–255），超了说明"看起来像但其实不是" */
export const MAX_DIFF = 24;
/** 分数相差在这个以内的算"一样好"：此时取更小的位移 —— 少删内容永远更安全 */
export const TIE_EPS = 0.02;

const clampInt = (v, lo, hi) => Math.min(hi, Math.max(lo, Math.round(Number(v) || 0)));

export function normalize(opts = {}) {
  const minOverlap = Math.min(MAX_OVERLAP, Math.max(MIN_OVERLAP, Number(opts.minOverlap ?? DEFAULT.minOverlap)));
  const maxOverlap = Math.min(MAX_OVERLAP, Math.max(minOverlap + 0.05, Number(opts.maxOverlap ?? DEFAULT.maxOverlap)));
  return {
    minOverlap,
    maxOverlap,
    cols: clampInt(opts.cols ?? DEFAULT.cols, MIN_COLS, MAX_COLS),
    tolerance: clampInt(opts.tolerance ?? DEFAULT.tolerance, 0, 64),
    cropTop: clampInt(opts.cropTop ?? DEFAULT.cropTop, 0, MAX_CROP),
  };
}

/**
 * 行签名：每行按列分 cols 个桶取亮度均值。
 * 纵向不做压缩 —— 位移是整数行，压缩了就得插值，反而糊。
 * @returns {Float32Array} 长度 height*cols
 */
export function signature(data, width, height, cols = DEFAULT.cols) {
  const c = clampInt(cols, MIN_COLS, MAX_COLS);
  const plane = lumaPlane(data, width, height);
  const out = new Float32Array(height * c);
  const span = width / c;
  for (let y = 0; y < height; y++) {
    const row = y * width;
    const o = y * c;
    for (let k = 0; k < c; k++) {
      const x0 = Math.floor(k * span);
      const x1 = k === c - 1 ? width : Math.floor((k + 1) * span);
      let sum = 0;
      for (let x = x0; x < x1; x++) sum += plane[row + x];
      out[o + k] = x1 > x0 ? sum / (x1 - x0) : 0;
    }
  }
  return out;
}

/** 两段签名带的归一化相关（皮尔逊），长度 rows、每行 cols 个桶 */
export function bandCorr(sigA, a0, sigB, b0, rows, cols) {
  if (rows < 2) return 0;
  const n = rows * cols;
  let sa = 0;
  let sb = 0;
  for (let i = 0; i < n; i++) {
    sa += sigA[a0 * cols + i];
    sb += sigB[b0 * cols + i];
  }
  const ma = sa / n;
  const mb = sb / n;
  let num = 0;
  let da = 0;
  let db = 0;
  for (let i = 0; i < n; i++) {
    const u = sigA[a0 * cols + i] - ma;
    const v = sigB[b0 * cols + i] - mb;
    num += u * v;
    da += u * u;
    db += v * v;
  }
  const den = Math.sqrt(da * db);
  return den > 1e-6 ? num / den : 0;
}

/** 一段行带里所有桶的标准差（灰阶），用来判「这段有没有内容」 */
export function bandContent(sig, row0, rows, cols) {
  const n = rows * cols;
  if (n < 2) return 0;
  let s = 0;
  for (let i = 0; i < n; i++) s += sig[row0 * cols + i];
  const m = s / n;
  let v = 0;
  for (let i = 0; i < n; i++) {
    const d = sig[row0 * cols + i] - m;
    v += d * d;
  }
  return Math.sqrt(v / n);
}

/**
 * 找 B 盖在 A 尾巴上的行数。
 * B 的搜索起点是 cropTop（粘性导航条要裁掉），所以 dy 是「裁过之后」的重叠行数。
 *
 * 候选不是只有一个：签名（按列的亮度均值）对线性渐变是尺度无关的，
 * 同一段渐变能被好几种位移解释成"完美相关"。所以这里返回**一串**候选（分数接近、内容够），
 * 按位移从小到大排；有像素复核时优先使用像素误差最小的候选。
 * 复核结果相同时保留较小的重叠，避免删除更多页面内容。
 * @returns {{dy:number, score:number, pnr:number, overlap:number, content:number, diff:number|null} | null}
 */
export function findOverlap(sigA, sigB, opts) {
  const o = normalize(opts);
  const hA = opts.hA;
  const hB = opts.hB;
  const cols = o.cols;
  const start = Math.max(0, o.cropTop);
  const usable = hB - start;
  if (!(hA > 1) || !(usable > 1)) return null;

  const lo = Math.max(8, Math.ceil(Math.min(hA, usable) * o.minOverlap));
  const hi = Math.floor(Math.min(hA, usable) * o.maxOverlap);
  if (hi <= lo) return null;

  const scores = [];
  let maxScore = -2;
  for (let dy = lo; dy <= hi; dy++) {
    const score = bandCorr(sigA, hA - dy, sigB, start, dy, cols);
    scores.push(score);
    if (score > maxScore) maxScore = score;
  }
  if (maxScore <= -2) return null;

  const sorted = scores.slice().sort((a, b) => a - b);
  const med = sorted[sorted.length >> 1];
  const pnr = maxScore - med;

  const cands = [];
  for (let i = 0; i < scores.length; i++) {
    const score = scores[i];
    if (score < maxScore - TIE_EPS * 3) continue;
    const dy = lo + i;
    const content = Math.min(bandContent(sigA, hA - dy, dy, cols), bandContent(sigB, start, dy, cols));
    if (!(content >= MIN_CONTENT)) continue; // 纯色带上的"完美相关"不算数
    cands.push({ dy, score, pnr: score - med, overlap: dy / Math.min(hA, usable), content, diff: null });
  }
  if (!cands.length) {
    // 一个够格的都没有：把最好的那个带回去，让上层报「内容太平」
    const dy = lo + scores.indexOf(maxScore);
    const content = Math.min(bandContent(sigA, hA - dy, dy, cols), bandContent(sigB, start, dy, cols));
    return { dy, score: maxScore, pnr, overlap: dy / Math.min(hA, usable), content, diff: null };
  }

  // Candidates are ordered by overlap. The earliest exact match is safe to
  // return immediately. A different candidate can beat a merely close match.
  if (typeof opts.verify === "function") {
    let closest = null;
    for (const candidate of cands) {
      const diff = opts.verify(candidate.dy);
      if (diff === 0) return { ...candidate, diff };
      if (diff != null && diff <= MAX_DIFF && (!closest || diff < closest.diff)) {
        closest = { ...candidate, diff };
      }
    }
    if (closest) return closest;
    // 复核全不过：报最高分的那个（上层据 diff 判失败），别装作接上了
    let best = cands[0];
    for (const c of cands) if (c.score > best.score) best = c;
    return { ...best, diff: opts.verify(best.dy) ?? MAX_DIFF * 4 };
  }
  return cands[0];
}

/**
 * 逐像素复核：把 A 的尾部与 B 的头部按 dy 对齐，抽样列算平均绝对差。
 * 签名是压缩过的，会漏掉「横向结构一样、细节不同」的情况，所以最终要真比像素。
 */
export function seamDiff(dataA, dataB, width, aRow, bRow, rows, cols = 24) {
  const step = Math.max(1, Math.floor(width / cols));
  let sum = 0;
  let n = 0;
  for (let y = 0; y < rows; y++) {
    const ra = (aRow + y) * width;
    const rb = (bRow + y) * width;
    for (let x = 0; x < width; x += step) {
      const ia = (ra + x) * 4;
      const ib = (rb + x) * 4;
      sum += Math.abs(dataA[ia] - dataB[ib]) + Math.abs(dataA[ia + 1] - dataB[ib + 1]) + Math.abs(dataA[ia + 2] - dataB[ib + 2]);
      n += 3;
    }
  }
  return n ? sum / n : 0;
}

/**
 * 逐行平均绝对差（抽样列，三通道）。
 * @returns {Float32Array} 长度 rows，第 y 项是第 y 行的差值
 */
export function rowDiffs(dataA, dataB, width, rows, cols = 32) {
  const step = Math.max(1, Math.floor(width / cols));
  const out = new Float32Array(rows);
  for (let y = 0; y < rows; y++) {
    const base = y * width;
    let sum = 0;
    let n = 0;
    for (let x = 0; x < width; x += step) {
      const i = (base + x) * 4;
      sum += Math.abs(dataA[i] - dataB[i]) + Math.abs(dataA[i + 1] - dataB[i + 1]) + Math.abs(dataA[i + 2] - dataB[i + 2]);
      n += 3;
    }
    out[y] = n ? sum / n : 0;
  }
  return out;
}

/**
 * 两张截图顶部那条"每次都一样"的固定栏有多高（像素，采样坐标系）。
 *
 * 判据是**逐行**的：从上往下，只要这一行跟上一张的同位置几乎一样就算还在固定栏里；
 * 碰到第一行不一样的就停。**还要看停下来的那几行确实不一样** —— 否则整张都相同，
 * 那是重叠而不是固定栏，交给 findOverlap 处理。
 * @returns {{height:number, rows:number, steady:number}}
 */
export function chromeOf(dataA, dataB, width, height, opts = {}) {
  const limit = Math.min(height, Math.max(MIN_CHROME, Math.min(MAX_CHROME, opts.maxChrome ?? MAX_CHROME)));
  const tol = opts.tol ?? CHROME_ROW_DIFF;
  const diffs = rowDiffs(dataA, dataB, width, limit, opts.cols ?? 32);
  let height0 = 0;
  for (let y = 0; y < limit; y++) {
    if (diffs[y] > tol) break;
    height0 = y + 1;
  }
  // 固定栏下面必须有明显变化，否则这不是固定栏
  let steady = 0;
  for (let y = height0; y < Math.min(limit, height0 + 8); y++) {
    if (diffs[y] > tol) steady += 1;
  }
  const ok = height0 >= MIN_CHROME && height0 < limit && steady >= 2;
  return { height: ok ? height0 : 0, rows: diffs, steady };
}

/**
 * 一串截图里认固定栏：逐对比较，取出现最多的那个高度（至少两对一致才认）。
 * @returns {{height:number, votes:number, pairs:number, heights:number[]}}
 */
export function detectChrome(shots, opts = {}) {
  if (!Array.isArray(shots) || shots.length < 2) return { height: 0, votes: 0, pairs: 0, heights: [] };
  const heights = [];
  for (let i = 1; i < shots.length; i++) {
    const a = shots[i - 1];
    const b = shots[i];
    if (a.width !== b.width) continue;
    const h = Math.min(a.height, b.height);
    heights.push(chromeOf(a.data, b.data, a.width, h, opts).height);
  }
  const counts = new Map();
  for (const h of heights) if (h > 0) counts.set(h, (counts.get(h) ?? 0) + 1);
  let best = 0;
  let votes = 0;
  for (const [h, n] of counts) {
    if (n > votes || (n === votes && h < best)) {
      best = h;
      votes = n;
    }
  }
  // 只有一对、或者两对说的不一样，都不建议（宁可不裁，也别裁错）
  if (votes < Math.max(2, Math.ceil(heights.length * 0.6))) return { height: 0, votes, pairs: heights.length, heights };
  return { height: best, votes, pairs: heights.length, heights };
}

/**
 * 一串图的接法：第 i 张从 cropTop 开始画，向上叠到前一张的尾巴上。
 * @param {{width:number,height:number}[]} sizes
 * @param {number[]} overlaps overlaps[i] 是第 i 张与第 i-1 张的重叠行数
 */
export function plan(sizes, overlaps, opts = {}) {
  const o = normalize(opts);
  const frames = [];
  let y = 0;
  let width = 0;
  for (let i = 0; i < sizes.length; i++) {
    const s = sizes[i];
    const srcY = i === 0 ? 0 : Math.min(o.cropTop, Math.max(0, s.height - 1));
    const h = Math.max(1, s.height - srcY);
    if (i > 0) {
      const dy = Math.max(0, Math.min(overlaps[i - 1] ?? 0, frames[i - 1].h - 1));
      y += frames[i - 1].h - dy;
    }
    frames.push({ y, srcY, h });
    width = Math.max(width, s.width);
  }
  const height = frames.length ? frames[frames.length - 1].y + frames[frames.length - 1].h : 0;
  return { width, height, frames };
}

/** 一次跑完：给每张的 ImageData + 尺寸，返回接法或失败原因 */
export function stitchShots(shots, opts = {}) {
  const o = normalize(opts);
  if (!Array.isArray(shots) || shots.length < 2) return { failed: true, reason: "need-two", index: 0 };

  const sigs = shots.map((s) => signature(s.data, s.width, s.height, o.cols));
  const overlaps = [];
  const seams = [];
  for (let i = 1; i < shots.length; i++) {
    const a = shots[i - 1];
    const b = shots[i];
    if (a.width !== b.width) return { failed: true, reason: "width", index: i };
    const found = findOverlap(sigs[i - 1], sigs[i], {
      hA: a.height,
      hB: b.height,
      cols: o.cols,
      cropTop: o.cropTop,
      minOverlap: o.minOverlap,
      maxOverlap: o.maxOverlap,
      verify: (dy) => seamDiff(a.data, b.data, a.width, a.height - dy, o.cropTop, dy),
    });
    if (!found) return { failed: true, reason: "no-overlap", index: i };
    if (!(found.content >= MIN_CONTENT)) return { failed: true, reason: "flat", index: i, found };
    if (!(found.score >= MIN_SCORE) || !(found.pnr >= MIN_PNR)) {
      return { failed: true, reason: "weak", index: i, found };
    }
    if (!(found.diff != null && found.diff <= Math.max(MAX_DIFF, o.tolerance * 3))) {
      return { failed: true, reason: "diff", index: i, found, diff: found.diff ?? null };
    }
    overlaps.push(found.dy);
    seams.push({ index: i, dy: found.dy, overlap: found.overlap, score: found.score, pnr: found.pnr, diff: found.diff });
  }

  const sizes = shots.map((s) => ({ width: s.width, height: s.height }));
  return { failed: false, overlaps, seams, layout: plan(sizes, overlaps, o) };
}
