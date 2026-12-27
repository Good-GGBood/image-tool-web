// HSL 分色调整：把颜色按色相分成八段，每段单独调「色相 / 饱和度 / 明度」。
// 跟「色相」面板里的单区间挪色不是一回事 —— 那个只能挑一段、只挪色相；
// 这里是八段同时在场，每段三个维度各自可调，接近相机软件里的 HSL 面板。
//
// 关键在段与段之间怎么过渡：段中心权重 1、到相邻段中心的中点降为 0，
// 一处颜色被两段同时覆盖时把权重归一化（除以总和），所以红橙交界处
// 调橙色不会在红色那边撕出一道跳变。

import { rgbToHsl, hslToRgb } from "./hue.js";

export const BANDS = ["red", "orange", "yellow", "green", "aqua", "blue", "purple", "magenta"];

export const BAND_LABELS = [
  ["red", "红"],
  ["orange", "橙"],
  ["yellow", "黄"],
  ["green", "绿"],
  ["aqua", "青"],
  ["blue", "蓝"],
  ["purple", "紫"],
  ["magenta", "品"],
];

// Lightroom 那套中心，青色取 180、品红取 320，都是为了在环上分得匀
const CENTERS = [0, 30, 60, 120, 180, 240, 285, 320];

export const MAX_SHIFT = 30; // 色相满档挪多少度
export const MAX_LIGHT = 0.22; // 明度满档挪多少（0–1 空间）

export const DEFAULT = {
  red: { h: 0, s: 0, l: 0 },
  orange: { h: 0, s: 0, l: 0 },
  yellow: { h: 0, s: 0, l: 0 },
  green: { h: 0, s: 0, l: 0 },
  aqua: { h: 0, s: 0, l: 0 },
  blue: { h: 0, s: 0, l: 0 },
  purple: { h: 0, s: 0, l: 0 },
  magenta: { h: 0, s: 0, l: 0 },
};

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function num(v, fallback) {
  if (v === null || v === undefined || v === "") return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function entryOf(e) {
  const o = e ?? {};
  return {
    h: clamp(Math.round(num(o.h, 0)), -100, 100),
    s: clamp(Math.round(num(o.s, 0)), -100, 100),
    l: clamp(Math.round(num(o.l, 0)), -100, 100),
  };
}

export function normalize(opts) {
  const o = opts ?? {};
  const out = {};
  for (const key of BANDS) out[key] = entryOf(o[key]);
  return out;
}

export function isIdentity(opts) {
  const o = opts ?? {};
  for (const key of BANDS) {
    const e = entryOf(o[key]);
    if (e.h || e.s || e.l) return false;
  }
  return true;
}

// 每段在某个色相上的权重。做法是在环上找相邻的两个段中心，夹在中间就按
// 到两头的比例线性分摊 —— 正好在交界处两段各占一半，权重和恒为 1。
//
// 早先写的是「每段取一个半宽窗口，越靠边越弱，最后再归一化」：窗口宽度按到
// 邻居的距离算，红段右边界 15°、橙段左边界也在 15°，两段在 15° 上同时归零，
// 归一化时分母为 0 —— 交界处整片像素反而不被任何一段覆盖，红橙之间留了条缝。
export function bandWeights(hue, centers = CENTERS) {
  const n = centers.length;
  const h = ((hue % 360) + 360) % 360;
  const out = new Array(n).fill(0);
  for (let i = 0; i < n; i += 1) {
    const a = centers[i];
    const b = centers[(i + 1) % n];
    const span = ((b - a) % 360 + 360) % 360;
    const at = ((h - a) % 360 + 360) % 360;
    if (at <= span) {
      const t = span < 1e-9 ? 0 : at / span;
      out[i] = 1 - t;
      out[(i + 1) % n] = t;
      return out;
    }
  }
  // 环上总有一段能接住任意色相，走到这里是数据本身有问题（比如 centers 全相同）
  out[0] = 1;
  return out;
}

/**
 * 分色调整。
 * @param {Uint8ClampedArray} data
 * @param {number} width
 * @param {number} height
 * @param {object} opts
 * @returns {{touched:boolean}} touched 表示有没有真的动过像素
 */
export function hslAdjust(data, width, height, opts) {
  if (!data || width <= 0 || height <= 0) return { touched: false };
  if (isIdentity(opts)) return { touched: false };
  const o = normalize(opts);
  const shift = CENTERS.map((_, i) => (o[BANDS[i]].h / 100) * MAX_SHIFT);
  const sat = CENTERS.map((_, i) => o[BANDS[i]].s / 100);
  const light = CENTERS.map((_, i) => (o[BANDS[i]].l / 100) * MAX_LIGHT);
  let touched = false;

  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] === 0) continue;
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    const [h, s, l] = rgbToHsl(r, g, b);
    // 灰的没有色相可说：硬调只会把中性灰带出彩色噪点
    if (s < 0.02) continue;
    const w = bandWeights(h);
    let dh = 0;
    let ds = 0;
    let dl = 0;
    for (let k = 0; k < BANDS.length; k += 1) {
      const wk = w[k];
      if (wk <= 0) continue;
      dh += shift[k] * wk;
      ds += sat[k] * wk;
      dl += light[k] * wk;
    }
    if (!dh && !ds && !dl) continue;
    // 饱和度按乘法：-100 直接归零，+100 翻倍（再夹回 1）
    const ns = clamp(ds < 0 ? s * (1 + ds) : s * (1 + ds), 0, 1);
    const nl = clamp(l + dl, 0, 1);
    const [nr, ng, nb] = hslToRgb(h + dh, ns, nl);
    if (nr !== r || ng !== g || nb !== b) touched = true;
    data[i] = nr;
    data[i + 1] = ng;
    data[i + 2] = nb;
  }
  return { touched };
}

/** 面板用：某一段现在动没动。 */
export function isBandActive(opts, key) {
  const e = entryOf((opts ?? {})[key]);
  return Boolean(e.h || e.s || e.l);
}
