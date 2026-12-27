// 白平衡：按通道乘增益把偏色拉回来。
// 跟调色的"色温"不是一回事 —— 色温是在红蓝上加减一个固定量，白平衡是三个通道各乘一个系数：
// 同一个系数作用在暗部和亮部上的效果是等比的，才不会把画面压成一条条色阶。
// 零 DOM：只吃 {data,width,height} 这种 ImageData 结构。

import { clamp } from "./format.js";

export const DEFAULT = { r: 1, g: 1, b: 1 };

export const MIN_GAIN = 0.25;
export const MAX_GAIN = 4;

/** 参考光源的增益表。数值是按常见相机预设倒推的，只求"往那个方向偏"，不追求色温精确。 */
export const PRESETS = [
  { key: "none", label: "原图", r: 1, g: 1, b: 1 },
  { key: "daylight", label: "日光", r: 1.04, g: 1, b: 0.94 },
  { key: "cloudy", label: "阴天", r: 1.14, g: 1, b: 0.86 },
  { key: "shade", label: "阴影", r: 1.24, g: 1, b: 0.78 },
  { key: "tungsten", label: "白炽灯", r: 0.76, g: 1, b: 1.34 },
  { key: "fluorescent", label: "荧光灯", r: 0.9, g: 1.04, b: 1.14 },
];

function near(a, b) {
  return Math.abs(a - b) < 0.005;
}

function num(v, fallback) {
  // null 和 undefined 都算"没给"：Number(null) 是 0，直接夹会变成 MIN_GAIN，
  // 表现是"字段缺了反而把那个通道压到最暗"
  if (v === null || v === undefined || v === "") return fallback;
  return Number.isFinite(Number(v)) ? clamp(Number(v), MIN_GAIN, MAX_GAIN) : fallback;
}

export function normalize(opts) {
  const o = opts ?? {};
  return { r: num(o.r, 1), g: num(o.g, 1), b: num(o.b, 1) };
}

export function isIdentity(opts) {
  if (!opts) return true;
  const o = normalize(opts);
  return near(o.r, 1) && near(o.g, 1) && near(o.b, 1);
}

export function presetOf(key) {
  const p = PRESETS.find((x) => x.key === key);
  return p ? { r: p.r, g: p.g, b: p.b } : { ...DEFAULT };
}

/**
 * 给定一个"本应该是中性灰"的颜色，算出把它拉成灰的三个增益。
 * 以绿通道为基准（保持绿不动），所以整体亮度基本不变，只有染色被纠正。
 * 采到纯黑（三通道都接近 0）时算不出比值，返回恒等。
 */
export function gainsFromNeutral(rgb) {
  if (!rgb) return { ...DEFAULT };
  const [r, g, b] = rgb;
  // 三个都低于 6 的样本基本都是噪点或死黑，比值会炸成几十倍
  if (!(r > 6 && g > 6 && b > 6)) return { ...DEFAULT };
  return { r: clamp(g / r, MIN_GAIN, MAX_GAIN), g: 1, b: clamp(g / b, MIN_GAIN, MAX_GAIN) };
}

/** 反推：当前增益会把一个中性灰推成什么颜色。面板用它显示"现在偏哪个方向"。 */
export function tintOf(opts) {
  const o = normalize(opts);
  const total = o.r + o.g + o.b;
  return { r: o.r / total, g: o.g / total, b: o.b / total };
}

/**
 * 自动取白点。mode:
 *   "high" —— 最亮的一小撮（拍白墙/白纸时最准）
 *   "low"  —— 最暗的一小撮（阴影里当黑场用）
 *   "gray" —— 灰度世界：整幅平均当灰（画面颜色够杂时最稳，单一色场景会翻车）
 * 返回 { gains, sample }，sample 是取到的那个平均色，面板显示出来给人看准不准。
 */
export function autoGains(data, width, height, mode = "high") {
  if (!data || width < 1 || height < 1) return { gains: { ...DEFAULT }, sample: null };
  const count = width * height;

  if (mode === "gray") {
    let r = 0, g = 0, b = 0, n = 0;
    for (let i = 0; i < count; i++) {
      const p = i * 4;
      if (data[p + 3] < 8) continue;
      r += data[p]; g += data[p + 1]; b += data[p + 2]; n++;
    }
    if (!n) return { gains: { ...DEFAULT }, sample: null };
    const sample = [Math.round(r / n), Math.round(g / n), Math.round(b / n)];
    return { gains: gainsFromNeutral(sample), sample };
  }

  // 先做一张亮度直方图，再按分位定阈值：比排序整幅像素快，也不必持有副本
  const hist = new Int32Array(256);
  let opaque = 0;
  for (let i = 0; i < count; i++) {
    const p = i * 4;
    if (data[p + 3] < 8) continue;
    hist[Math.round(data[p] * 0.299 + data[p + 1] * 0.587 + data[p + 2] * 0.114)]++;
    opaque++;
  }
  if (!opaque) return { gains: { ...DEFAULT }, sample: null };
  const share = 0.02;
  const need = Math.max(1, Math.round(opaque * share));
  let threshold = 255;
  if (mode === "low") {
    let acc = 0;
    for (let v = 0; v < 256; v++) {
      acc += hist[v];
      if (acc >= need) { threshold = v; break; }
    }
  } else {
    let acc = 0;
    for (let v = 255; v >= 0; v--) {
      acc += hist[v];
      if (acc >= need) { threshold = v; break; }
    }
  }

  let r = 0, g = 0, b = 0, n = 0;
  for (let i = 0; i < count; i++) {
    const p = i * 4;
    if (data[p + 3] < 8) continue;
    // 直方图落桶用的是四舍五入后的亮度，这里也必须四舍五入，否则
    // 阈值 141 与真实亮度 140.75 差一点点，一颗都选不中
    const luma = Math.round(data[p] * 0.299 + data[p + 1] * 0.587 + data[p + 2] * 0.114);
    const hit = mode === "low" ? luma <= threshold : luma >= threshold;
    if (!hit) continue;
    r += data[p]; g += data[p + 1]; b += data[p + 2]; n++;
  }
  if (!n) return { gains: { ...DEFAULT }, sample: null };
  const sample = [Math.round(r / n), Math.round(g / n), Math.round(b / n)];
  return { gains: gainsFromNeutral(sample), sample };
}

/** 原地改 RGB，alpha 一个字节都不动。返回是否真的改了。 */
export function applyWhiteBalance(data, width, height, opts) {
  const o = normalize(opts);
  if (isIdentity(o)) return false;
  const count = width * height;
  for (let i = 0; i < count; i++) {
    const p = i * 4;
    if (data[p + 3] === 0) continue;
    data[p] = data[p] * o.r;
    data[p + 1] = data[p + 1] * o.g;
    data[p + 2] = data[p + 2] * o.b;
  }
  return true;
}
