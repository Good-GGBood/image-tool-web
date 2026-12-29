// 预设：把一整套调色参数存起来，换张图一键套回去。
//
// 为什么值得有：这个工作台有十几个"看起来对"的旋钮，调出一套满意的组合要拖几十次。
// 换一张同系列的图全部重拖一遍，是纯粹的手工浪费。抓取的就是工作区里那几个
// 效果对象本身（不是像素、不是画布），所以存一条预设只有几百字节。
//
// 只收"跨图有意义"的效果：裁剪框、打码位置、水印文字这些跟具体那张图绑死的不进预设。

import { DEFAULT as ADJUST_DEFAULT, isIdentity as adjustOff } from "./adjust.js";
import { DEFAULT as HUE_DEFAULT, MAX_ROTATE, isIdentity as hueOff } from "./hue.js";
import { BANDS, channelsOf } from "./mono.js";
import { matrixOf, isIdentity as channelOff } from "./channel.js";
import { DEFAULT as TONING_DEFAULT, MAX_SAT } from "./toning.js";
import { DEFAULT as GRAIN_DEFAULT, MAX_SIZE as MAX_GRAIN_SIZE, MAX_AMOUNT as MAX_GRAIN_AMOUNT } from "./grain.js";
import { DEFAULT as SHARPEN_DEFAULT } from "./sharpen.js";
import { DEFAULT as CLAHE_DEFAULT } from "./clahe.js";
import { isIdentity as curvesOff, sanitizePoints } from "./curves.js";
import { DEFAULT as TILT_DEFAULT, MAX_BLUR as MAX_TILT_BLUR } from "./tilt.js";
import { DEFAULT as RADIAL_DEFAULT, MAX_AMOUNT as MAX_RADIAL_AMOUNT } from "./radial.js";

export const VERSION = 1;
export const STORAGE_KEY = "image-tool.presets";
export const MAX_PRESETS = 24;
export const MAX_NAME = 24;
export const MAX_FILE_BYTES = 1024 * 1024;

/** 进预设的效果键，顺序就是这个工作台应用它们的顺序 */
export const KEYS = ["adjust", "hue", "channel", "mono", "curves", "gradient", "toning", "clahe", "sharpen", "tilt", "radial", "grain"];

const clamp = (v, lo, hi) => (Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : lo);
const numeric = (v) => typeof v === "number" || (typeof v === "string" && v.trim()) ? Number(v) : NaN;
const num = (v, fallback, lo, hi) => Number.isFinite(numeric(v)) ? clamp(Number(v), lo, hi) : fallback;
const presetKey = (v) => typeof v === "string" && v.length <= 48 ? v : null;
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

function sanitizeMatrix({ matrix, preset } = {}) {
  // 老版保存面板里的二维矩阵会得到 null，仍有内置名称时能还原原值。
  if (matrix == null) return matrixOf(preset);
  if (!Array.isArray(matrix)) return null;
  // 兼容旧版预设文件的一维系数。工作区、历史记录和渲染统一用二维百分数。
  if (matrix.length === 9 && matrix.every((v) => Number.isFinite(numeric(v)))) {
    const flat = matrix.map((v) => clamp(Number(v) * 100, -200, 200));
    return [flat.slice(0, 3), flat.slice(3, 6), flat.slice(6)];
  }
  if (matrix.length !== 3 || !matrix.every((row) => Array.isArray(row) && row.length === 3 &&
      row.every((v) => Number.isFinite(numeric(v))))) return null;
  return matrix.map((row) => row.map((v) => clamp(Number(v), -200, 200)));
}

function sanitizeChannels({ channels, preset } = {}) {
  if (!channels || typeof channels !== "object") return null;
  // 旧版把百分数当成倍率，六个色区都截成了 3。仅修复仍有内置名称的配方。
  if (BANDS.every(([key]) => channels[key] === 3)) {
    const original = channelsOf(preset);
    if (original) return original;
  }
  if (!BANDS.some(([key]) => Number.isFinite(numeric(channels[key])))) return null;
  return Object.fromEntries(BANDS.map(([key]) => [key, num(channels[key], 100, 0, 300)]));
}

function sanitizeStops(list) {
  if (!Array.isArray(list) || list.length < 2) return null;
  const valid = list.filter((stop) => Array.isArray(stop) && Number.isFinite(numeric(stop[0])) &&
    Array.isArray(stop[1]) && stop[1].length === 3 && stop[1].every((v) => Number.isFinite(numeric(v))));
  if (valid.length < 2) return null;
  return valid.map(([p, c]) => [clamp(Number(p), 0, 255), c.map((v) => clamp(Number(v), 0, 255))])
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
    channel: { preset: presetKey(o.channel?.preset), amount: num(o.channel?.amount, 1, 0, 1), matrix: sanitizeMatrix(o.channel ?? {}) },
    mono: { preset: presetKey(o.mono?.preset), amount: num(o.mono?.amount, 1, 0, 1), channels: sanitizeChannels(o.mono ?? {}) },
    curves: { points: sanitizePoints(Array.isArray(o.curves?.points) ? o.curves.points.filter(
      (p) => Number.isFinite(numeric(p?.x)) && Number.isFinite(numeric(p?.y)),
    ) : []) },
    gradient: { preset: presetKey(o.gradient?.preset), blend: num(o.gradient?.blend, 1, 0, 1), stops: sanitizeStops(o.gradient?.stops) },
    toning: {
      preset: presetKey(o.toning?.preset),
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
  return (
    adjustOff(e.adjust) && curvesOff(e.curves.points) && hueOff(e.hue) && channelOff(e.channel) &&
    (!e.mono.channels || e.mono.amount === 0) &&
    (!e.gradient.stops || e.gradient.blend === 0) &&
    e.toning.shadow.sat < 0.5 && e.toning.highlight.sat < 0.5 &&
    e.clahe.strength < 0.005 && Math.abs(e.sharpen.amount) < 0.5 &&
    e.tilt.amount < 0.5 && e.radial.amount < 0.5 && e.grain.amount < 0.5
  );
}

function shorten(text, limit = MAX_NAME) {
  return text.slice(0, limit).replace(/[\ud800-\udbff]$/, "").trimEnd();
}

function cleanName(value) {
  return shorten(typeof value === "string" ? value.trim() : "") || "未命名";
}

/** 新名字：去空白、截断、重名加序号 */
export function uniqueName(name, used = []) {
  const base = cleanName(name);
  if (!used.includes(base)) return base;
  for (let i = 2; i < 999; i += 1) {
    const suffix = `·${i}`;
    const next = shorten(base, MAX_NAME - suffix.length) + suffix;
    if (!used.includes(next)) return next;
  }
  return `${base.slice(0, MAX_NAME - 5)}·${Date.now() % 1000}`;
}

/** 一条预设：name + effects，id 稳定（用于列表重建后仍是同一条） */
export function makePreset(name, effects, id = null) {
  return {
    id: id ?? `p${Date.now().toString(36)}${Math.floor(Math.random() * 1e4).toString(36)}`,
    name: cleanName(name),
    effects: captureFrom(effects),
    at: Date.now(),
  };
}

export function serialize(list) {
  return JSON.stringify({ v: VERSION, presets: (list ?? []).slice(0, MAX_PRESETS) });
}

const record = (v) => v != null && typeof v === "object" && !Array.isArray(v);

/** 兼容早期的数组和无版本对象。明确声明的未知版本不能按 v1 覆写。 */
export function readPresets(text) {
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error("无法解析预设 JSON");
  }
  if (record(data) && Object.hasOwn(data, "v") && data.v !== VERSION) {
    throw new Error("暂不支持这个预设文件版本");
  }
  const list = Array.isArray(data) ? data : data?.presets;
  if (!Array.isArray(list)) throw new Error("缺少预设列表");
  const presets = [];
  let invalid = 0;
  for (const raw of list) {
    if (presets.length === MAX_PRESETS) break;
    if (!record(raw?.effects) || !KEYS.some((key) => record(raw.effects[key]))) {
      invalid++;
      continue;
    }
    presets.push({
      id: typeof raw.id === "string" && raw.id ? raw.id.slice(0, 40) : `p${presets.length}`,
      name: cleanName(raw.name),
      effects: sanitizeEffects(raw.effects),
      at: Number.isFinite(raw.at) ? raw.at : 0,
    });
  }
  return { presets, invalid, overflow: list.length - invalid - presets.length };
}

export function parse(text, fallback = []) {
  try {
    const { presets } = readPresets(text);
    return presets.length ? presets : fallback;
  } catch {
    return fallback;
  }
}

/** 合并备份。同名同参数跳过，同名不同参数自动编号，重导同一份文件也能识别编号副本。 */
export function mergePresets(saved, text) {
  const { presets, invalid, overflow } = readPresets(text);
  const next = [...saved];
  const known = new Map();
  for (const p of saved) {
    if (!known.has(p.name)) known.set(p.name, new Set());
    known.get(p.name).add(JSON.stringify(p.effects));
  }
  let duplicate = 0;
  let renamed = 0;
  let full = overflow;
  let skipped = invalid;
  for (const p of presets) {
    if (isBlank(p.effects)) {
      skipped++;
      continue;
    }
    const recipe = JSON.stringify(p.effects);
    const taken = [];
    let name = p.name;
    while (known.has(name) && !known.get(name).has(recipe)) {
      taken.push(name);
      name = uniqueName(p.name, taken);
    }
    if (known.has(name)) duplicate++;
    else if (next.length >= MAX_PRESETS) full++;
    else {
      if (name !== p.name) renamed++;
      known.set(name, new Set([recipe]));
      next.push(makePreset(name, p.effects));
    }
  }
  const added = next.length - saved.length;
  return { next, added, renamed, duplicate, full, invalid: skipped };
}

/** 把效果写回工作区；只碰预设负责的那几个键 */
export function applyEffects(target, effects) {
  const e = sanitizeEffects(effects);
  for (const key of KEYS) target[key] = copy(e[key]);
  return e;
}

/** 一次读取来源，按目标图生成快照。相同效果返回 null，保留其历史和未编辑标记。 */
export function presetTransfer(source) {
  const effects = captureFrom(source);
  const key = JSON.stringify(effects);
  return (target) => {
    if (JSON.stringify(captureFrom(target)) === key) return null;
    return { ...target, ...structuredClone(effects) };
  };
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
