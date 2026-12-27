// 去反光：隔着玻璃拍的照片，会在画面上叠一层玻璃反射的"另一幅画面"。
// 它跟去雾是两件事：雾是整幅抬平的灰纱，反光只在玻璃那片区域里，
// 而且是"亮 + 几乎不带颜色 + 空间上平滑"的一大块。
//
// 单张照片没办法把两个画面精确解混（那需要多帧或偏振），但有一件事是可靠的：
// 反光只往画面里**加了一层平滑的亮**，场景的细节还在底下。于是把这层估出来减掉：
//   低频   = 这一带的平均色        （反光 + 场景底色混在一起）
//   底色   = 低频在大得多的窗口里的最小值（这一带没有反光时应该有多暗）
//   反光量 = 低频 − 底色           （只在这一块又亮又灰的地方生效）
//   输出   = 原值 − 反光量 × 强度 + 细节 × 质感
// 反光退下去，细节（原值 − 低频）原样留着，还能按「质感」加回来一点。
//
// 三个要点：
// 1. 反光判据必须"亮"和"低饱和"同时成立 —— 亮而艳的是灯、花、衣服，不能碰；
// 2. 底色窗口要比低频窗口大得多（BASE_SPAN 倍）：窗口一样大时「最小值」就是自己，
//    减数为 0，等于什么都没做；
// 3. 遮罩必须先糊平再当权重用，否则区域边界会出现一圈硬缝。

export const DEFAULT = { strength: 0, threshold: 150, satTol: 18, radius: 40, restore: 60 };

export const MIN_RADIUS = 4;
export const MAX_RADIUS = 120;
/** 遮罩满格所需的超出量（亮度级）：比阈值亮这么多，就当"整个是反光"。 */
export const BRIGHT_KNEE = 34;
/** 反光量最多减掉多少（1 = 全减）。 */
export const VEIL_GAIN = 0.9;
/** 底色窗口是低频窗口的几倍。 */
export const BASE_SPAN = 6;
/** 「质感」拉满时细节放大到几倍。 */
export const DETAIL_GAIN = 1.4;
/** 半径按短边的比例换算：40 在 400 宽、300 高的图上约 40 像素。 */
const RADIUS_RATIO = 1 / 3;

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const num = (v, fallback) => {
  if (v === null || v === undefined || v === "") return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
};

/** 参数归一化：强度 0–100、亮度阈值 120–250、饱和度容差 0–60（百分比）、半径 4–120、质感 0–100 */
export function normalize(opts) {
  const o = opts ?? {};
  return {
    strength: clamp(num(o.strength, DEFAULT.strength), 0, 100),
    threshold: Math.round(clamp(num(o.threshold, DEFAULT.threshold), 120, 250)),
    satTol: clamp(num(o.satTol, DEFAULT.satTol), 0, 60),
    radius: Math.round(clamp(num(o.radius, DEFAULT.radius), MIN_RADIUS, MAX_RADIUS)),
    restore: clamp(num(o.restore, DEFAULT.restore), 0, 100),
  };
}

export function isIdentity(opts) {
  const o = normalize(opts ?? {});
  return !(o.strength > 0.01);
}

/** 平滑半径换算成像素：按短边算，横竖构图的手感一致。 */
export function radiusOf(radius, width, height) {
  const short = Math.min(width, height) || 1;
  const pct = clamp(num(radius, DEFAULT.radius), MIN_RADIUS, MAX_RADIUS);
  const r = Math.round(short * (pct / 100) * RADIUS_RATIO);
  return r < 1 ? 1 : r;
}

/**
 * 反光遮罩：亮得够多、又不怎么带颜色的地方。
 * @returns {Float32Array} 0–1，1 表示"这像素整个就是反射"
 */
export function glareMask(data, width, height, threshold, satTol) {
  const n = width * height;
  const out = new Float32Array(n);
  const thr = clamp(num(threshold, DEFAULT.threshold), 120, 250);
  const tol = clamp(num(satTol, DEFAULT.satTol), 0, 60) / 100;
  for (let i = 0; i < n; i++) {
    const p = i * 4;
    if (data[p + 3] === 0) continue;
    const r = data[p];
    const g = data[p + 1];
    const b = data[p + 2];
    const hi = r > g ? (r > b ? r : b) : g > b ? g : b;
    const lo = r < g ? (r < b ? r : b) : g < b ? g : b;
    if (hi <= 0) continue;
    const sat = (hi - lo) / hi;
    const bright = (hi - thr) / BRIGHT_KNEE;
    if (bright <= 0) continue;
    // 越亮越像反光；越灰越像反光。两条都要满足 —— 亮而艳的东西是灯和衣服。
    const plain = tol > 0 ? (tol - sat) / tol : 0;
    if (plain <= 0) continue;
    out[i] = Math.min(1, bright) * Math.min(1, plain);
  }
  return out;
}

let CH = null;
let TMP = null;
let MASK = null;
let BASE = null;
let LOW = null;

function ensure(n) {
  if (!CH || CH.length < n) {
    CH = new Float32Array(n);
    TMP = new Float32Array(n);
    MASK = new Float32Array(n);
    BASE = new Float32Array(n);
  }
  if (!LOW || LOW.length < n * 3) LOW = new Float32Array(n * 3);
}

function boxH(src, dst, w, h, r) {
  const span = r * 2 + 1;
  for (let y = 0; y < h; y++) {
    const row = y * w;
    let sum = 0;
    for (let k = -r; k <= r; k++) sum += src[row + (k < 0 ? 0 : k >= w ? w - 1 : k)];
    for (let x = 0; x < w; x++) {
      dst[row + x] = sum / span;
      const out = x - r;
      const inn = x + r + 1;
      sum -= src[row + (out < 0 ? 0 : out)];
      sum += src[row + (inn >= w ? w - 1 : inn)];
    }
  }
}

function boxV(src, dst, w, h, r) {
  const span = r * 2 + 1;
  for (let x = 0; x < w; x++) {
    let sum = 0;
    for (let k = -r; k <= r; k++) sum += src[(k < 0 ? 0 : k >= h ? h - 1 : k) * w + x];
    for (let y = 0; y < h; y++) {
      dst[y * w + x] = sum / span;
      const out = y - r;
      const inn = y + r + 1;
      sum -= src[(out < 0 ? 0 : out) * w + x];
      sum += src[(inn >= h ? h - 1 : inn) * w + x];
    }
  }
}

/**
 * 盒子糊：横一趟竖一趟。边缘按最近像素延拓，不补零（补零会在图边压出一条暗带）。
 * src 与 dst 可以相同（boxH/boxV 的滑窗是逐像素读一次、写一次，写的位置不会回头再读）。
 */
function blur(src, dst, w, h, r) {
  if (r < 1) {
    if (dst !== src) dst.set(src.subarray(0, w * h));
    return;
  }
  boxH(src, TMP, w, h, r);
  boxV(TMP, dst, w, h, r);
}

/**
 * 方形窗口最小值（单调队列，横竖各一趟）。
 * 边界缩窗口不补边：补边会造出"假的最暗值"，把边缘的反光留得比中间厚。
 * 横趟写 CH，竖趟从 CH 读到 dst —— 读写必须分开，共用一块会把已写的结果读回去。
 */
function slideMin(src, dst, w, h, r) {
  const rr = Math.max(1, Math.round(r));
  const q = new Int32Array(Math.max(w, h));
  for (let y = 0; y < h; y++) {
    const row = y * w;
    let head = 0;
    let tail = 0;
    for (let x = 0; x < w; x++) {
      const v = src[row + x];
      while (tail > head && src[row + q[tail - 1]] >= v) tail -= 1;
      q[tail] = x;
      tail += 1;
      const target = x - rr;
      if (target >= 0) {
        while (q[head] < target - rr) head += 1;
        CH[row + target] = src[row + q[head]];
      }
    }
    for (let x = Math.max(0, w - rr); x < w; x++) {
      while (head < tail && q[head] < x - rr) head += 1;
      if (head < tail) CH[row + x] = src[row + q[head]];
    }
  }
  for (let x = 0; x < w; x++) {
    let head = 0;
    let tail = 0;
    for (let y = 0; y < h; y++) {
      const v = CH[y * w + x];
      while (tail > head && CH[q[tail - 1] * w + x] >= v) tail -= 1;
      q[tail] = y;
      tail += 1;
      const target = y - rr;
      if (target >= 0) {
        while (q[head] < target - rr) head += 1;
        dst[target * w + x] = CH[q[head] * w + x];
      }
    }
    for (let y = Math.max(0, h - rr); y < h; y++) {
      while (head < tail && q[head] < y - rr) head += 1;
      if (head < tail) dst[y * w + x] = CH[q[head] * w + x];
    }
  }
  return dst;
}

/**
 * 去反光。
 * @returns {{touched:boolean, radius:number, covered:number}}
 */
export function deglare(data, width, height, opts = {}) {
  const o = normalize(opts);
  const n = width * height;
  if (!(o.strength > 0.01) || width < 1 || height < 1 || data.length < n * 4) {
    return { touched: false, radius: radiusOf(o.radius, width || 1, height || 1), covered: 0 };
  }

  const r = radiusOf(o.radius, width, height);
  const br = Math.max(r * BASE_SPAN, Math.round(Math.min(width, height) * 0.25));
  ensure(n);

  // 遮罩：亮而灰的地方。反光是平滑的一大片，逐像素的遮罩会跟着画面纹理跳，
  // 先糊一遍再当权重用（顺手把区域边界抹成渐变，不留硬缝）。
  blur(glareMask(data, width, height, o.threshold, o.satTol), MASK, width, height, r);

  const k = o.strength / 100;
  const rest = (o.restore / 100) * DETAIL_GAIN;
  let covered = 0;

  for (let c = 0; c < 3; c++) {
    const low = LOW.subarray(c * n, (c + 1) * n);
    for (let i = 0; i < n; i++) CH[i] = data[i * 4 + c];
    blur(CH, low, width, height, r);
    // 底色：低频在大窗口里的最小值。窗口跟低频一样大时最小值就是自己，减数为 0。
    const base = slideMin(low, BASE, width, height, br);
    for (let i = 0; i < n; i++) {
      const p = i * 4;
      if (data[p + 3] === 0) continue;
      const alpha = MASK[i] * k;
      const veil = low[i] - base[i];
      if (c === 0 && alpha > 0.004 && veil > 1) covered += 1;
      if (alpha <= 0.004 || veil <= 0) continue;
      const detail = data[p + c] - low[i];
      const v = data[p + c] - veil * alpha * VEIL_GAIN + detail * rest;
      data[p + c] = v < 0 ? 0 : v > 255 ? 255 : v;
    }
  }

  return { touched: covered > 0, radius: r, covered: covered / n };
}
