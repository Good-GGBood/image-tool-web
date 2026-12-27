// 预设：把一整套调色参数存起来，换张图一键套回去。
//
// 为什么值得有：这个工作台有十几个"看起来对"的旋钮，调出一套满意的组合要拖几十次。
// 换一张同系列的图全部重拖一遍，是纯粹的手工浪费。抓取的就是工作区里那几个
// 效果对象本身（不是像素、不是画布），所以存一条预设只有几百字节。
//
// 只收"跨图有意义"的效果：裁剪框、打码位置、水印文字这些跟具体那张图绑死的不进预设。

import { DEFAULT as ADJUST_DEFAULT } from "./adjust.js";
import { DEFAULT as HUE_DEFAULT, MAX_ROTATE } from "./hue.js";
import { DEFAULT as GRADIENT_DEFAULT } from "./gradient.js";
import { DEFAULT as MONO_DEFAULT } from "./mono.js";
import { DEFAULT as CHANNEL_DEFAULT } from "./channel.js";
import { DEFAULT as TONING_DEFAULT, MAX_SAT } from "./toning.js";
import { DEFAULT as GRAIN_DEFAULT, MAX_SIZE as MAX_GRAIN_SIZE, MAX_AMOUNT as MAX_GRAIN_AMOUNT } from "./grain.js";
import { DEFAULT as SHARPEN_DEFAULT } from "./sharpen.js";
import { DEFAULT as CLAHE_DEFAULT } from "./clahe.js";
import { DEFAULT as CURVES_DEFAULT, MAX_POINTS, sanitizePoints } from "./curves.js";
import { DEFAULT as TILT_DEFAULT, MAX_BLUR as MAX_TILT_BLUR } from "./tilt.js";
import { DEFAULT as RADIAL_DEFAULT, MAX_AMOUNT as MAX_RADIAL_AMOUNT } from "./radial.js";

export const VERSION = 1;
export const STORAGE_KEY = "image-tool.presets";
export const MAX_PRESETS = 24;
export const MAX_NAME = 24;

/** 进预设的效果键，顺序就是这个工作台应用它们的顺序 */
export const KEYS = ["adjust", "hue", "channel", "mono", "curves", "gradient", "toning", "clahe", "sharpen", "tilt", "radial", "grain"];

const clamp = (v, lo, hi) => (Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : lo);
const num = (v, fallback, lo, hi) => (Number.isFinite(Number(v)) ? clamp(Number(v), lo, hi) : fallback);
const copy = (v) => (v == null ? v : JSON.parse(JSON.stringify(v)));

function sanitizeAdjust(o) {
  return {
    brightness: num(o?.brightness, ADJUST_DEFAULT.brightness, 0.05, 4),
    contrast: num(o?.contrast, ADJUST_DEFAULT.contrast, 0.05, 4),
    saturation: num(o?.saturation, ADJUST_DEFAULT.saturation, 0, 3),
    warmth: num(o?.warmth, ADJUST_DEFAULT.warmth, -1, 1),
    vignette: num(o?.vignette, ADJUST_DEFAULT.vignette, 0, 1),
  };
}

function sanitizeHue(o) {
  const band = o?.band && typeof o.band === "object" ? o.band : null;
  return {
    rotate: num(o?.rotate, HUE_DEFAULT.rotate, -MAX_ROTATE, MAX_ROTATE),
    // 色相区间用 range 不是 width，别名对不上会让整段悄悄失效
    band: band
      ? {
          center: num(band.center, 0, 0, 359),
          range: num(band.range, 30, 1, 180),
          shift: num(band.shift, 0, -MAX_ROTATE, MAX_ROTATE),
          feather: num(band.feather, 0, 0, 90),
        }
      : null,
  };
}

function sanitizeMatrix(m) {
  if (!Array.isArray(m) || m.length !== 9) return null;
  return m.map((v) => num(v, 0, -4, 4));
}

function sanitizeChannels(c) {
  if (!c || typeof c !== "object") return null;
  const out = {};
  for (const [k, v] of Object.entries(c)) out[k] = num(v, 0, 0, 3);
  return Object.keys(out).length ? out : null;
}

function sanitizeStops(list) {
  if (!Array.isArray(list) || list.length < 2) return null;
  return list
    .map(([p, c]) => [num(p, 0, 0, 255), [num(c?.[0], 0, 0, 255), num(c?.[1], 0, 0, 255), num(c?.[2], 0, 0, 255)]])
    .sort((a, b) => a[0] - b[0]);
}

function sanitizeTint(t) {
  return { hue: num(t?.hue, 0, 0, 359), sat: num(t?.sat, 0, 0, MAX_SAT) };
}

/**
 * 把任意来路的预设收成可信结构：类型错、超范围、字段缺都改正，认不出的效果整块丢掉。
 * 不做这一步的话，一条手改坏的 localStorage 就能让整条管线崩在某个面板里。
 */
export function sanitizeEffects(raw) {
  const o = raw && typeof raw === "object" ? raw : {};
  return {
    adjust: sanitizeAdjust(o.adjust),
    hue: sanitizeHue(o.hue),
    channel: { preset: o.channel?.preset ?? null, amount: num(o.channel?.amount, 1, 0, 1), matrix: sanitizeMatrix(o.channel?.matrix) },
    mono: { preset: o.mono?.preset ?? null, amount: num(o.mono?.amount, 1, 0, 1), channels: sanitizeChannels(o.mono?.channels) },
    curves: { points: sanitizePoints(Array.isArray(o.curves?.points) ? o.curves.points : CURVES_DEFAULT.points).slice(0, MAX_POINTS) },
    gradient: { preset: o.gradient?.preset ?? null, blend: num(o.gradient?.blend, 1, 0, 1), stops: sanitizeStops(o.gradient?.stops) },
    toning: {
      preset: o.toning?.preset ?? null,
      balance: num(o.toning?.balance, TONING_DEFAULT.balance, 0.05, 0.95),
      shadow: sanitizeTint(o.toning?.shadow ?? TONING_DEFAULT.shadow),
      highlight: sanitizeTint(o.toning?.highlight ?? TONING_DEFAULT.highlight),
    },
    clahe: {
      strength: num(o.clahe?.strength, CLAHE_DEFAULT.strength, 0, 1),
      tiles: [4, 8, 16].includes(o.clahe?.tiles) ? o.clahe.tiles : CLAHE_DEFAULT.tiles,
      clip: num(o.clahe?.clip, CLAHE_DEFAULT.clip, 1, 32),
    },
    sharpen: {
      amount: num(o.sharpen?.amount, SHARPEN_DEFAULT.amount, -100, 200),
      radius: num(o.sharpen?.radius, SHARPEN_DEFAULT.radius, 1, 8),
      threshold: num(o.sharpen?.threshold, SHARPEN_DEFAULT.threshold, 0, 100),
    },
    tilt: {
      amount: num(o.tilt?.amount, TILT_DEFAULT.amount, 0, MAX_TILT_BLUR),
      focus: num(o.tilt?.focus, TILT_DEFAULT.focus, 0, 0.95),
      feather: num(o.tilt?.feather, TILT_DEFAULT.feather, 0.01, 1),
      angle: num(o.tilt?.angle, TILT_DEFAULT.angle, 0, 180),
    },
    radial: {
      mode: o.radial?.mode === "spin" ? "spin" : "zoom",
      amount: num(o.radial?.amount, RADIAL_DEFAULT.amount, 0, MAX_RADIAL_AMOUNT),
      cx: num(o.radial?.cx, RADIAL_DEFAULT.cx, 0, 1),
      cy: num(o.radial?.cy, RADIAL_DEFAULT.cy, 0, 1),
    },
    grain: {
      amount: num(o.grain?.amount, GRAIN_DEFAULT.amount, 0, MAX_GRAIN_AMOUNT),
      size: num(o.grain?.size, GRAIN_DEFAULT.size, 1, MAX_GRAIN_SIZE),
      shadow: num(o.grain?.shadow, GRAIN_DEFAULT.shadow, 0, 1),
      seed: Math.round(num(o.grain?.seed, GRAIN_DEFAULT.seed, 1, 99999)),
    },
  };
}

/** 从工作区那种形状的对象里抓一份预设用的效果快照 */
export function captureFrom(source) {
  const s = source ?? {};
  return sanitizeEffects({
    adjust: s.adjust,
    hue: s.hue,
    channel: s.channel,
    mono: s.mono,
    curves: s.curves,
    gradient: s.gradient,
    toning: s.toning,
    clahe: s.clahe,
    sharpen: s.sharpen,
    tilt: s.tilt,
    radial: s.radial,
    grain: s.grain,
  });
}

/** 一条预设是不是等于"什么都不做" —— 全默认就没什么可存的 */
export function isBlank(effects) {
  const e = sanitizeEffects(effects);
  const a = e.adjust;
  const adjustOff =
    Math.abs(a.brightness - 1) < 0.005 && Math.abs(a.contrast - 1) < 0.005 &&
    Math.abs(a.saturation - 1) < 0.005 && Math.abs(a.warmth) < 0.005 && Math.abs(a.vignette) < 0.005;
  const curvesOff = e.curves.points.length === 2 && e.curves.points[0].y === 0 && e.curves.points.at(-1).y === 255;
  return (
    adjustOff && curvesOff &&
    Math.abs(e.hue.rotate) < 0.5 && !e.hue.band &&
    (!e.channel.matrix || e.channel.amount === 0) &&
    (!e.mono.channels || e.mono.amount === 0) &&
    (!e.gradient.stops || e.gradient.blend === 0) &&
    e.toning.shadow.sat < 0.5 && e.toning.highlight.sat < 0.5 &&
    e.clahe.strength < 0.005 && Math.abs(e.sharpen.amount) < 0.5 &&
    e.tilt.amount < 0.5 && e.radial.amount < 0.5 && e.grain.amount < 0.5
  );
}

/** 新名字：去空白、截断、重名加序号 */
export function uniqueName(name, used = []) {
  const base = String(name ?? "").trim().slice(0, MAX_NAME) || "未命名";
  if (!used.includes(base)) return base;
  for (let i = 2; i < 999; i += 1) {
    const next = `${base.slice(0, MAX_NAME - 3)}·${i}`;
    if (!used.includes(next)) return next;
  }
  return `${base.slice(0, MAX_NAME - 5)}·${Date.now() % 1000}`;
}

/** 一条预设：name + effects，id 稳定（用于列表重建后仍是同一条） */
export function makePreset(name, effects, id = null) {
  return {
    id: id ?? `p${Date.now().toString(36)}${Math.floor(Math.random() * 1e4).toString(36)}`,
    name: String(name ?? "未命名").trim().slice(0, MAX_NAME) || "未命名",
    effects: captureFrom(sanitizeEffects(effects)),
    at: Date.now(),
  };
}

export function serialize(list) {
  return JSON.stringify({ v: VERSION, presets: (list ?? []).slice(0, MAX_PRESETS) });
}

/**
 * 读回预设列表。任何一条坏掉只丢那一条 —— 一条坏数据不该让整套预设消失。
 */
export function parse(text, fallback = []) {
  if (!text) return fallback;
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    return fallback;
  }
  const list = Array.isArray(data?.presets) ? data.presets : Array.isArray(data) ? data : null;
  if (!list) return fallback;
  const out = [];
  for (const raw of list) {
    if (!raw || typeof raw !== "object") continue;
    if (!raw.effects) continue;
    out.push({
      id: typeof raw.id === "string" && raw.id ? raw.id.slice(0, 40) : `p${out.length}`,
      name: String(raw.name ?? "未命名").trim().slice(0, MAX_NAME) || "未命名",
      effects: sanitizeEffects(raw.effects),
      at: Number.isFinite(raw.at) ? raw.at : 0,
    });
    if (out.length >= MAX_PRESETS) break;
  }
  return out.length ? out : fallback;
}

/** 把效果写回工作区；只碰预设负责的那几个键 */
export function applyEffects(target, effects) {
  const e = sanitizeEffects(effects);
  for (const key of KEYS) target[key] = copy(e[key]);
  return e;
}

/** 内置：打开就能用的三套。都是"看着像回事但不是原图"的程度，够当起点。 */
export const BUILTIN = [
  {
    id: "builtin-clean",
    name: "清爽通透",
    effects: sanitizeEffects({
      adjust: { brightness: 1.05, contrast: 1.16, saturation: 1.1, warmth: 0.02, vignette: 0.1 },
      sharpen: { amount: 45, radius: 1, threshold: 6 },
      clahe: { strength: 0.3, tiles: 8, clip: 6 },
    }),
  },
  {
    id: "builtin-film",
    name: "胶片暖调",
    effects: sanitizeEffects({
      adjust: { brightness: 1.02, contrast: 0.96, saturation: 0.88, warmth: 0.22, vignette: 0.24 },
      curves: { points: [{ x: 0, y: 12 }, { x: 128, y: 124 }, { x: 255, y: 250 }] },
      toning: { preset: null, balance: 0.5, shadow: { hue: 28, sat: 30 }, highlight: { hue: 42, sat: 26 } },
      grain: { amount: 22, size: 1.6, shadow: 0.8, seed: 7 },
    }),
  },
  {
    id: "builtin-night",
    name: "夜戏青蓝",
    effects: sanitizeEffects({
      adjust: { brightness: 0.94, contrast: 1.12, saturation: 0.92, warmth: -0.16, vignette: 0.3 },
      toning: { preset: null, balance: 0.46, shadow: { hue: 205, sat: 46 }, highlight: { hue: 32, sat: 26 } },
      clahe: { strength: 0.34, tiles: 8, clip: 5 },
    }),
  },
];
