// 去红章：把扫描件、合同、证件照片上的红色印章抹掉，露出下面的纸和字。
//
// 为什么不是「把红色换成白色」：章是压在字上面的，字在黑的地方即使盖了章也还是暗的。
// 换成白色会把那段字一起抹掉，看起来像被人挖走一块。
//
// 也不是「按色相抠掉」（像色键那样做成透明）：扫描件没有「后面」可露，只能就地补。
//
// 红色印章相当于在纸上盖了一层只让红光通过的滤色片 —— 它对红通道几乎透明，
// 对绿蓝通道是衰减的。所以：
//   1. 绿蓝两通道的平均 (g + b) / 2 里，章的颜色没了，纸和字的明暗都还在；
//   2. 但这层膜毕竟吸光，整块区域比周围的纸暗一截，还得按「膜有多厚」补回来。
//
// 膜的厚度从「章下最亮的地方」估：章盖在纸上，那几处原本就是纸，是整块章里最亮的。
// 那个亮度除以周围纸的亮度，就是膜对绿蓝的透过率 t。补的时候按 1/t 放大即可。
//
// 判据用色相不用「红减绿蓝」：淡粉色的章、偏橙的印泥也要能认出来，
// 而纯红减绿蓝只看绝对差，深红的章 (150,20,20) 和浅粉的章 (240,190,190)
// 差得十倍，用固定阈值必然只能抓到一头。

export const DEFAULT = { amount: 0, tolerance: 45, lift: 100, keep: 0 };
export const HUE_SPAN_MIN = 10;
export const HUE_SPAN_SPAN = 34;
export const SAT_MIN_HIGH = 0.34;
export const SAT_MIN_LOW = 0.12;
export const SAT_BAND = 0.12;
export const MIN_TRANSMIT = 0.35;
export const BINS = 256;

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

function num(value, fallback) {
  if (value === null || value === undefined || value === "") return fallback;
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

export function normalize(opts) {
  const o = opts ?? {};
  return {
    amount: clamp(num(o.amount, DEFAULT.amount), 0, 100),
    tolerance: clamp(num(o.tolerance, DEFAULT.tolerance), 0, 100),
    lift: clamp(num(o.lift, DEFAULT.lift), 0, 100),
    keep: clamp(num(o.keep, DEFAULT.keep), 0, 100),
  };
}

export function isIdentity(opts) {
  return !(normalize(opts).amount > 0.5);
}

/** 红色在色环上跨 0 度，所以宽容度换算成一个「半宽」，两端一起放宽 */
export function hueSpanOf(tolerance) {
  return HUE_SPAN_MIN + HUE_SPAN_SPAN * (clamp(tolerance, 0, 100) / 100);
}

/** 饱和度的入门门槛：宽容度越大，越淡的章也算 */
export function satMinOf(tolerance) {
  return SAT_MIN_LOW + (SAT_MIN_HIGH - SAT_MIN_LOW) * (1 - clamp(tolerance, 0, 100) / 100);
}

const smoothstep = (u) => (u <= 0 ? 0 : u >= 1 ? 1 : u * u * (3 - 2 * u));

/**
 * 这个像素有多像红章：0 完全不像，1 就是印泥。
 * 先算色相（红色必须是三通道里最大的那个，否则直接出局），
 * 再看饱和度够不够，两者相乘。
 */
export function sealWeight(r, g, b, span, satMin) {
  const mx = r > g ? (r > b ? r : b) : g > b ? g : b;
  if (mx <= 0) return 0;
  const mn = r < g ? (r < b ? r : b) : g < b ? g : b;
  const chroma = mx - mn;
  if (chroma <= 0) return 0;
  // 红色当老大的时候，色相只在 [0,60) 与 (300,360] 之间；不在这个范围里的不是红
  let off;
  if (mx === r) off = (60 * (g - b)) / chroma;
  else if (mx === g) return 0;
  else off = (60 * (r - g)) / chroma + 240;
  const hue = off < 0 ? off + 360 : off;
  const dist = hue <= 180 ? hue : 360 - hue; // 到 0 度的环短边距离
  const hueW = 1 - smoothstep((dist - span) / 8);
  if (hueW <= 0) return 0;
  const sat = chroma / mx;
  const satW = smoothstep((sat - satMin) / SAT_BAND);
  return hueW * satW;
}

/** 直方图取分位：返回第 pct 百分位的值（0–255） */
function percentile(hist, total, pct) {
  if (total <= 0) return 0;
  const want = (total * pct) / 100;
  let acc = 0;
  for (let i = 0; i < BINS; i++) {
    acc += hist[i];
    if (acc >= want) return i;
  }
  return BINS - 1;
}

let SEAL_HIST = new Uint32Array(BINS);
let PAPER_HIST = new Uint32Array(BINS);

/**
 * 量一遍：章有多红、膜有多厚、覆盖了多少。
 * `ratio` 是「像章的像素」占比，`transmit` 是膜对绿蓝的透过率（越小说明章越厚）。
 */
export function detect(data, width, height, opts) {
  const o = normalize(opts);
  const span = hueSpanOf(o.tolerance);
  const satMin = satMinOf(o.tolerance);
  const n = width * height;
  if (!(n > 0) || data.length < n * 4) {
    return { seen: 0, total: 0, ratio: 0, transmit: 1, sealPaper: 0, paper: 0 };
  }
  SEAL_HIST.fill(0);
  PAPER_HIST.fill(0);
  let seen = 0;
  let paperCount = 0;
  for (let i = 0; i < n; i++) {
    const p = i * 4;
    if (data[p + 3] === 0) continue;
    const r = data[p];
    const g = data[p + 1];
    const b = data[p + 2];
    const w = sealWeight(r, g, b, span, satMin);
    const neutral = (g + b) * 0.5;
    if (w >= 0.35) {
      seen++;
      SEAL_HIST[neutral | 0]++;
    } else if (w <= 0.02) {
      // 纸的参考亮度只取完全不红的像素，否则整张粉色的纸会把参考拉低
      const luma = r * 0.299 + g * 0.587 + b * 0.114;
      PAPER_HIST[luma | 0]++;
      paperCount++;
    }
  }
  const sealPaper = percentile(SEAL_HIST, seen, 90);
  const paper = paperCount > 0 ? percentile(PAPER_HIST, paperCount, 92) : 255;
  const transmit = clamp(sealPaper / Math.max(1, paper), MIN_TRANSMIT, 1);
  return {
    seen,
    total: n,
    ratio: n > 0 ? seen / n : 0,
    transmit,
    sealPaper,
    paper,
  };
}

/**
 * 去掉红章。
 * 返回 `{ touched, transmit, ratio }`，`touched` 是实际被改动的像素数。
 */
export function deseal(data, width, height, opts) {
  const o = normalize(opts);
  const n = width * height;
  if (isIdentity(o) || !(n > 0) || data.length < n * 4) {
    return { touched: 0, transmit: 1, ratio: 0 };
  }
  const info = detect(data, width, height, o);
  if (info.seen <= 0) return { touched: 0, transmit: info.transmit, ratio: 0 };
  const span = hueSpanOf(o.tolerance);
  const satMin = satMinOf(o.tolerance);
  const k0 = (o.amount / 100) * (1 - o.keep / 100);
  // 膜对绿蓝的透过率是 t，那么「原本的亮度 = 现在 / t」。用 lift 决定补几成。
  const boost = 1 + (o.lift / 100) * (1 / info.transmit - 1);
  let touched = 0;
  for (let i = 0; i < n; i++) {
    const p = i * 4;
    if (data[p + 3] === 0) continue;
    const r = data[p];
    const g = data[p + 1];
    const b = data[p + 2];
    const w = sealWeight(r, g, b, span, satMin);
    if (w <= 0.02) continue;
    const k = k0 * w;
    if (k <= 0.004) continue;
    // 绿蓝的平均里没有章的颜色，只有纸和字的明暗；再按膜厚补回亮度
    const v = clamp((g + b) * 0.5 * boost, 0, 255);
    data[p] = clamp(r + (v - r) * k + 0.5, 0, 255) | 0;
    data[p + 1] = clamp(g + (v - g) * k + 0.5, 0, 255) | 0;
    data[p + 2] = clamp(b + (v - b) * k + 0.5, 0, 255) | 0;
    touched++;
  }
  return { touched, transmit: info.transmit, ratio: info.ratio };
}
