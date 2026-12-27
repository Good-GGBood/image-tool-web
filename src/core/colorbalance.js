// 色彩平衡：按暗部 / 中间调 / 亮部三段分别做青-红、品-绿、黄-蓝三根轴的偏移。
//
// 跟已有的几个调色不是一回事：
//   白平衡是三个通道各乘一个系数（整体拉回中性，暗部亮部等比）；
//   分色调是按色相给暗部亮部各染一层色（改的是色相方向）；
//   调色的色温是在红蓝上加减一个固定量（全图同一个量）。
// 这里改的是"每一段往哪个颜色偏"，三段各有一组独立的轴 —— 青暗部配暖亮部这种是它的本职工作。
//
// 三条必须成立：
// 1. 青-红这根轴就是红通道的加减：青是红的补色，往青走等于减红，没有第二条路。
//    三条轴分别对应 R / G / B，实现上不做颜色矩阵，省得推出来一堆看不出差别的系数。
// 2. 三段权重之和恒等于 1，任何亮度都被完整分配，不会出现"某一段没人管"的空档。
// 3. 默认保持明度：只调色不动明暗，否则挪一根滑杆整幅图就跟着亮暗。

import { clamp } from "./format.js";

export const DEFAULT = { shadows: [0, 0, 0], midtones: [0, 0, 0], highlights: [0, 0, 0], preserveLuma: true };

export const MAX_SHIFT = 100;

// 满强度时单个通道最多被推多少级（0-255 里的绝对值）
const PEAK = 72;

export const AXES = ["青 — 红", "品 — 绿", "黄 — 蓝"];

export const PRESETS = [
  { key: "none", label: "不调", shadows: [0, 0, 0], midtones: [0, 0, 0], highlights: [0, 0, 0], preserveLuma: true },
  { key: "warm", label: "暖调", shadows: [4, 0, -6], midtones: [8, 0, -9], highlights: [11, 0, -13], preserveLuma: true },
  { key: "cool", label: "冷调", shadows: [-7, 0, 9], midtones: [-5, 0, 11], highlights: [-2, 0, 8], preserveLuma: true },
  { key: "teal", label: "青暗部", shadows: [-20, 0, 12], midtones: [-6, 0, 4], highlights: [5, 0, -4], preserveLuma: true },
  { key: "cross", label: "交叉冲印", shadows: [-14, 6, 10], midtones: [2, -3, 0], highlights: [12, 0, -14], preserveLuma: true },
];

function num(value, fallback) {
  if (value === null || value === undefined || value === "") return fallback;
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function triple(v) {
  const a = Array.isArray(v) ? v : [];
  return [0, 1, 2].map((i) => clamp(Math.round(num(a[i], 0)), -MAX_SHIFT, MAX_SHIFT));
}

export function normalize(opts) {
  const o = opts && typeof opts === "object" ? opts : {};
  return {
    shadows: triple(o.shadows),
    midtones: triple(o.midtones),
    highlights: triple(o.highlights),
    preserveLuma: o.preserveLuma !== false,
  };
}

export function isIdentity(opts) {
  if (!opts) return true;
  const o = normalize(opts);
  return [...o.shadows, ...o.midtones, ...o.highlights].every((v) => Math.abs(v) < 0.5);
}

export function presetOf(key) {
  const p = PRESETS.find((x) => x.key === key);
  if (!p) return null;
  return { shadows: [...p.shadows], midtones: [...p.midtones], highlights: [...p.highlights], preserveLuma: p.preserveLuma };
}

/**
 * 一个亮度（0-1）分到三段上的权重，三者之和恒为 1。
 * 用两条线性斜坡拼成三角形：0 处全是暗部、0.5 处全是中间调、1 处全是亮部。
 * 不用高斯：高斯三段各自衰减、加起来不到 1，中间会留一条没人负责的缝。
 * @returns {[number, number, number]} [暗部, 中间调, 亮部]
 */
export function weightsAt(luma) {
  const l = clamp(luma, 0, 1);
  const s = clamp(1 - l * 2, 0, 1);
  const h = clamp(l * 2 - 1, 0, 1);
  return [s, 1 - s - h, h];
}

/** 单轴偏移量换算成 0-255 的级数 */
export function deltaOf(v) {
  return (clamp(num(v, 0), -MAX_SHIFT, MAX_SHIFT) / MAX_SHIFT) * PEAK;
}

/**
 * @param {Uint8ClampedArray} data RGBA
 * @returns {boolean} 有没有真的改过像素
 */
export function colorBalance(data, width, height, opts) {
  const o = normalize(opts);
  if (isIdentity(o)) return false;
  const n = width * height;
  const [sr, sg, sb] = o.shadows.map(deltaOf);
  const [mr, mg, mb] = o.midtones.map(deltaOf);
  const [hr, hg, hb] = o.highlights.map(deltaOf);
  for (let p = 0, i = 0; p < n; p += 1, i += 4) {
    if (data[i + 3] === 0) continue;
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    const luma = (r * 0.299 + g * 0.587 + b * 0.114) / 255;
    const [ws, wm, wh] = weightsAt(luma);
    const dr = sr * ws + mr * wm + hr * wh;
    const dg = sg * ws + mg * wm + hg * wh;
    const db = sb * ws + mb * wm + hb * wh;
    let nr = r + dr;
    let ng = g + dg;
    let nb = b + db;
    if (o.preserveLuma) {
      // 按新旧亮度比等比缩回去：只挪色不动明暗。
      // 新亮度为 0 时（三段全往负数、三通道都被压到底）没有比值可用，原样保留偏移结果。
      const before = r * 0.299 + g * 0.587 + b * 0.114;
      const after = nr * 0.299 + ng * 0.587 + nb * 0.114;
      if (after > 0.5) {
        const k = before / after;
        nr *= k;
        ng *= k;
        nb *= k;
      }
    }
    data[i] = nr;
    data[i + 1] = ng;
    data[i + 2] = nb;
  }
  return true;
}
