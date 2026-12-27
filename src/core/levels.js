// 色阶（levels）：用黑场、白场、灰场三个点把画面的输入范围重新映射到 0–255。
//
// 和曲线（curves）分工不同：
//   曲线  —— 任意多个控制点，能做局部斜率，是"设计"；
//   色阶  —— 只有三个点（黑、白、灰），但可以按通道分别设，是"校准"。
//   一张偏色或发灰的原片，先用色阶把三个通道的黑白场对齐，再谈曲线。
//
// 与调色（adjust）也不同：调色的对比是绕 128 拉伸，会把黑场白场一起推出去；
// 色阶是把已有的范围拉满，超出黑白场的部分直接切平 —— 后者才是"把这张图的
// 动态范围用干净"，前者是"改观感"。
//
// 零 DOM：只吃 RGBA 数组。三个参数压成一张 256 项查找表，逐像素只查表，代价与图大小无关。

import { computeHistogram, percentile } from "./histogram.js";

/** 一个通道的色阶：黑场、白场、灰场（gamma）。 */
const IDENTITY_ENTRY = { black: 0, white: 255, gamma: 1 };

export const DEFAULT = {
  // 主通道：三个通道一起调
  rgb: { ...IDENTITY_ENTRY },
  // 分通道：用于校色偏
  r: { ...IDENTITY_ENTRY },
  g: { ...IDENTITY_ENTRY },
  b: { ...IDENTITY_ENTRY },
};

export const CHANNELS = ["rgb", "r", "g", "b"];

export const CHANNEL_LABELS = [
  ["rgb", "RGB"],
  ["r", "红"],
  ["g", "绿"],
  ["b", "蓝"],
];

export const MIN_GAMMA = 0.1;
export const MAX_GAMMA = 10;

// 预设只动主通道：分通道是校色，不该被一个预设顺手改掉
export const PRESETS = [
  { key: "none", label: "不调", rgb: { black: 0, white: 255, gamma: 1 } },
  { key: "punch", label: "拉满对比", rgb: { black: 26, white: 232, gamma: 1 } },
  { key: "lift", label: "提亮暗部", rgb: { black: 0, white: 255, gamma: 1.55 } },
  { key: "crush", label: "压暗高光", rgb: { black: 0, white: 255, gamma: 0.68 } },
  { key: "fade", label: "褪色", rgb: { black: 34, white: 224, gamma: 1.12 } },
];

function num(v, fallback) {
  // null / undefined / "" 都算「没给」：Number(null) 与 Number("") 都是 0，
  // 不挡住的话「字段缺了」会被当成「给了 0」，白场直接被压成 0
  if (v === null || v === undefined || v === "") return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

/** 把一个通道的参数夹回合法范围，并保证白场至少比黑场大 1。 */
export function entryOf(entry) {
  const e = entry ?? {};
  const black = clamp(Math.round(num(e.black, 0)), 0, 254);
  const white = clamp(Math.round(num(e.white, 255)), black + 1, 255);
  const gamma = clamp(num(e.gamma, 1), MIN_GAMMA, MAX_GAMMA);
  return { black, white, gamma };
}

export function normalize(opts) {
  const o = opts ?? {};
  return {
    rgb: entryOf(o.rgb),
    r: entryOf(o.r),
    g: entryOf(o.g),
    b: entryOf(o.b),
  };
}

export function isIdentity(opts) {
  if (!opts) return true;
  const o = normalize(opts);
  return CHANNELS.every((c) => o[c].black === 0 && o[c].white === 255 && Math.abs(o[c].gamma - 1) < 1e-3);
}

export function presetOf(key) {
  const p = PRESETS.find((x) => x.key === key);
  if (!p) return null;
  // 预设只带主通道，分通道留空由调用方自己保留
  return { ...p, rgb: { ...p.rgb } };
}

/**
 * 一个通道的查找表：先按黑白场线性拉伸，再按 gamma 弯中间调。
 * gamma > 1 提亮中间调（曲线向上鼓），gamma < 1 压暗。
 */
export function buildLut(entry) {
  const e = entryOf(entry);
  const span = e.white - e.black;
  const inv = 1 / e.gamma;
  const lut = new Uint8Array(256);
  for (let v = 0; v < 256; v++) {
    // 超出黑白场的一律切平：这是色阶和"亮一点暗一点"的根本区别
    const t = (v - e.black) / span;
    const c = t <= 0 ? 0 : t >= 1 ? 1 : t;
    lut[v] = Math.round(255 * Math.pow(c, inv));
  }
  return lut;
}

/** 色阶作用在整幅上。返回是否真的改动了像素。 */
export function levels(data, width, height, opts) {
  if (isIdentity(opts) || width < 1 || height < 1) return { touched: false };
  const o = normalize(opts);
  const master = buildLut(o.rgb);
  // 先过分通道、再过主通道：分通道是校色（把偏了的通道拉回来），
  // 主通道是在校好之后统一定调。反过来先定调再校色，定调时按的亮度是错的。
  const lutR = buildLut(o.r);
  const lutG = buildLut(o.g);
  const lutB = buildLut(o.b);
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] === 0) continue;
    data[i] = master[lutR[data[i]]];
    data[i + 1] = master[lutG[data[i + 1]]];
    data[i + 2] = master[lutB[data[i + 2]]];
  }
  return { touched: true };
}

/**
 * 自动色阶：按通道取分位数当黑白场，把三个通道的范围各自拉满。
 *
 * clip 是「两头各切掉多少比例的像素」：一张照片里总有几个纯黑纯白的像素（反光、
 * 灯芯），直接拿 0 与 255 当黑白场等于什么都没做；切掉两头千分之几，才是"有效范围"。
 * 分通道各拉一次，顺带把色偏也校了 —— 这是因为偏色本质上就是某个通道没占满动态范围。
 */
export function autoEntry(data, width, height, clip = 0.005) {
  const c = clamp(num(clip, 0.005), 0, 0.2);
  const hist = computeHistogram(data, width, height);
  if (!hist.count) return { rgb: { ...IDENTITY_ENTRY }, r: { ...IDENTITY_ENTRY }, g: { ...IDENTITY_ENTRY }, b: { ...IDENTITY_ENTRY } };
  const pick = (h) => {
    const black = clamp(percentile(h, c), 0, 254);
    const white = clamp(percentile(h, 1 - c), black + 1, 255);
    // 全平的一张图（纯色）：黑白场会贴在一起，这时不动它
    if (white - black < 2) return { black: 0, white: 255, gamma: 1 };
    return { black, white, gamma: 1 };
  };
  return {
    rgb: pick(hist.lum),
    r: pick(hist.r),
    g: pick(hist.g),
    b: pick(hist.b),
  };
}
