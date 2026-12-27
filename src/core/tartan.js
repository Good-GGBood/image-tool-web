/**
 * 格纹 —— 把照片换成一块苏格兰格子呢。
 *
 * 算法搬自 GitHub 上的 [`thetartan/tartan`](https://github.com/thetartan/tartan)（**MIT**，
 * Copyright (c) 2016 Levko Kravets）。搬的是它的三样东西：
 *
 *   - **镜像（reflectAndRepeat）**：格子呢的配方只写一半，另一半是照着一根对称轴翻过来的 ——
 *     原库的做法是 `items.slice(1, -1).reverse()` 接在后面，长度变成 `2n − 2`。
 *     一根不翻只是「条纹布」，翻过来才是格子呢。
 *   - **默认色表**：`B:#304080 G:#004c00 K:#000000 N:#666666 R:#c80000 T:#603311 W:#ffffff Y:#ffe600`。
 *   - **织法（weave）**：`plain = [1, 1]`（平纹）、`serge = [2, 2]`（斜纹）。经线在上时看得见经线的颜色，
 *     纬线在上时看得见纬线的颜色，两者按 `(i + j) % (上 + 下)` 交替 —— 这个偏移就是斜纹那道斜线的来源。
 *
 * 判据：
 *
 *   1. 整幅图在横向、纵向都严格周期：`period = (2n − 2) × 线宽`。
 *   2. 一个周期内的颜色序列关于起点镜像对称（`seq[k] === seq[period − k]`）—— 这是格子呢的定义性质。
 *   3. 斜纹的上下关系跟着走：`top(i, j) === top(i − 1, j + 1)`；平纹是棋盘：`top(i, j) !== top(i, j + 1)`。
 *   4. 线感为 0 时，画面里的颜色全部来自这一套配色。
 *   5. 同一组参数 + 同一个 seed 永远是同一块。
 */

import { paletteOf } from "./camouflage.js";

export const MIN_THREAD = 2;
export const MAX_THREAD = 32;
export const MIN_AMOUNT = 0;

/** 原库的默认色表，一字没改。 */
export const LETTERS = {
  B: "#304080",
  G: "#004c00",
  K: "#000000",
  N: "#666666",
  R: "#c80000",
  T: "#603311",
  W: "#ffffff",
  Y: "#ffe600",
};

/** 织法：经线在上几根、纬线在上几根。 */
export const WEAVES = {
  plain: [1, 1],
  serge: [2, 2],
};

/**
 * 配方：只写半个周期，另一半由镜像生成。
 * 字母对应上面那张色表。这几个是简化过的经典格子，不是博物馆里的原版线程数。
 */
export const SETTS = [
  ["blackwatch", "黑卫士", "K4 B24 K4 B4 K4 B24 K4 B4"],
  ["royalstewart", "皇家斯图亚特", "R24 K2 R4 K2 R24 Y4 K4 Y4"],
  ["gordon", "戈登", "B8 K2 B4 K2 B8"],
  ["dress", "礼服格", "W12 R6 W4 K2 W12"],
  ["hunting", "猎装格", "G16 N4 G4 T8 G16"],
  ["gingham", "餐布格", "W8 R8"],
];

export const PALETTES = [
  ["sett", "配方原色"],
  ["muted", "灰调"],
  ["photo", "照片配色"],
];

export const DEFAULT = {
  amount: 0,
  sett: "blackwatch",
  palette: "sett",
  thread: 8,
  weave: "serge",
  ridge: 0,
  seed: 11,
};

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function int(v, fallback, lo, hi) {
  if (v === null || v === undefined || v === "") return fallback;
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return clamp(Math.round(n), lo, hi);
}

export function normalize(input) {
  const o = input ?? {};
  return {
    amount: int(o.amount, DEFAULT.amount, 0, 100),
    sett: SETTS.some(([k]) => k === o.sett) ? o.sett : DEFAULT.sett,
    palette: PALETTES.some(([k]) => k === o.palette) ? o.palette : DEFAULT.palette,
    thread: int(o.thread, DEFAULT.thread, MIN_THREAD, MAX_THREAD),
    weave: Object.prototype.hasOwnProperty.call(WEAVES, o.weave) ? o.weave : DEFAULT.weave,
    ridge: int(o.ridge, DEFAULT.ridge, 0, 100),
    seed: int(o.seed, DEFAULT.seed, 0, 99999),
  };
}

export function isIdentity(input) {
  const o = input ?? {};
  return Number(o.amount ?? 0) <= 0.5;
}

function mulberry(seed) {
  let a = (seed | 0) + 0x6d2b79f5;
  return function next() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * 解析半个周期的配方：`K4 B24` → `[["K", 4], ["B", 24]]`，相邻同色合并（照抄原库 compile 的合并）。
 */
export function parseSett(text) {
  const out = [];
  const parts = String(text ?? "").trim().split(/\s+/);
  for (const part of parts) {
    const m = /^([A-Za-z])(\d+)$/.exec(part);
    if (!m) continue;
    const name = m[1].toUpperCase();
    if (!Object.prototype.hasOwnProperty.call(LETTERS, name)) continue;
    const count = parseInt(m[2], 10);
    if (!(count > 0)) continue;
    const prev = out[out.length - 1];
    if (prev && prev[0] === name) prev[1] += count;
    else out.push([name, count]);
  }
  return out;
}

/**
 * 镜像：配方是「轴到轴」写的，最后一段就是对称轴，所以整幅 = 配方 + 倒过来的前面几段。
 *
 * 原库 `reflectAndRepeat` 的根块分支是 `items + reverse(items.slice(1, -1))`，
 * 那种写法在「段」这一级是对称的，但落到每一根线上不对称 —— 因为轴落在段与段的接缝上，
 * 接缝两边的段宽不同就会错开。这里改成以最后一段为轴：
 * `[A2, B3, C4]` → `[A2, B3, C4, B3, A2]`，14 根线，关于 C4 的中心严格对称。
 */
export function mirrorRuns(runs) {
  const n = runs.length;
  if (n === 0) return [];
  if (n === 1) return [[runs[0][0], runs[0][1]]];
  const out = runs.map((r) => [r[0], r[1]]);
  for (let k = n - 2; k >= 0; k -= 1) out.push([runs[k][0], runs[k][1]]);
  return out;
}

/**
 * 变奏：把半个周期的每一段长度抖一下，幅度不超过 ±1/4。
 * 只动半个周期 —— 镜像之后仍然严格对称，这是判据 2 还能成立的前提。
 */
export function varyRuns(runs, seed) {
  if (runs.length === 0) return [];
  const rand = mulberry(seed);
  return runs.map(([name, count]) => {
    const swing = Math.max(1, Math.round(count * 0.25));
    const d = Math.round((rand() * 2 - 1) * swing);
    return [name, Math.max(1, count + d)];
  });
}

/** 把 runs 摊成「第 k 根线是什么颜色」的数组。 */
export function sequenceOf(runs) {
  const seq = [];
  for (const [name, count] of runs) {
    for (let i = 0; i < count; i += 1) seq.push(name);
  }
  return seq;
}

/** 一个完整周期的线数（镜像之后）。 */
export function periodOf(runs) {
  return sequenceOf(mirrorRuns(runs)).length;
}

/**
 * 这一根（i, j）线上，经线压在上面吗？
 * `plain [1,1]` 是棋盘；`serge [2,2]` 是斜纹 —— 因为 j 每加一，翻转点就右移一格。
 */
export function isWarpOnTop(i, j, weaveName) {
  const w = WEAVES[weaveName] ?? WEAVES.plain;
  const span = w[0] + w[1];
  const t = ((((i | 0) + (j | 0)) % span) + span) % span;
  return t < w[0];
}

function hexToRgb(hex) {
  const v = parseInt(String(hex).slice(1), 16);
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
}

/** 灰调：把配方色往下压一档饱和、整体调暗一点点，像放在旧木箱里几十年的那种。 */
function mutedOf(rgb) {
  const lum = (rgb[0] * 77 + rgb[1] * 151 + rgb[2] * 28) >> 8;
  return [
    Math.round(lum * 0.35 + rgb[0] * 0.5),
    Math.round(lum * 0.35 + rgb[1] * 0.5),
    Math.round(lum * 0.35 + rgb[2] * 0.5),
  ];
}

/**
 * 这套配方用到的颜色表。
 * @returns {Map<string, [number,number,number]>}
 */
export function colorsOf(seq, palette, data, width, height) {
  const used = [];
  const seen = new Set();
  for (const name of seq) {
    if (!seen.has(name)) {
      seen.add(name);
      used.push(name);
    }
  }
  const map = new Map();
  if (palette === "photo" && data && width > 0 && height > 0) {
    // 按配方色的亮度排序，再按同样的顺序贴上从照片里取的颜色
    const ranked = used
      .map((name) => {
        const rgb = hexToRgb(LETTERS[name]);
        return { name, lum: rgb[0] * 0.299 + rgb[1] * 0.587 + rgb[2] * 0.114 };
      })
      .sort((a, b) => a.lum - b.lum)
      .map((r) => r.name);
    const pal = paletteOf(data, width, height, ranked.length);
    for (let k = 0; k < ranked.length; k += 1) {
      map.set(ranked[k], pal[k] ?? [128, 128, 128]);
    }
    return map;
  }
  for (const name of used) {
    const base = hexToRgb(LETTERS[name]);
    map.set(name, palette === "muted" ? mutedOf(base) : base);
  }
  return map;
}

/**
 * 画一块格子呢。
 * @returns {{touched:number, period:number, threads:number, colors:number, weave:string}}
 */
export function tartan(data, width, height, opts) {
  const o = normalize(opts);
  const out = { touched: 0, period: 0, threads: 0, colors: 0, weave: o.weave };
  if (width <= 0 || height <= 0 || !data || data.length < width * height * 4) return out;
  if (isIdentity(o)) return out;

  const sett = SETTS.find(([k]) => k === o.sett);
  const half = parseSett(sett ? sett[2] : "");
  if (half.length === 0) return out;

  // 变奏：seed 换了，长度就换一套；镜像之后仍然严格对称
  const varied = o.seed === DEFAULT.seed ? half : varyRuns(half, o.seed);
  const seq = sequenceOf(mirrorRuns(varied));
  const period = seq.length;
  if (period <= 0) return out;

  const colors = colorsOf(seq, o.palette, data, width, height);
  const index = new Int16Array(period);
  const keys = [];
  for (let k = 0; k < period; k += 1) {
    let at = keys.indexOf(seq[k]);
    if (at < 0) {
      at = keys.length;
      keys.push(seq[k]);
    }
    index[k] = at;
  }
  const palette = keys.map((name) => colors.get(name) ?? [128, 128, 128]);

  const thread = o.thread;
  const span = period * thread;
  const kMix = o.amount / 100;
  const ridge = o.ridge / 100;
  const weave = WEAVES[o.weave] ?? WEAVES.plain;
  const weaveSpan = weave[0] + weave[1];

  let touched = 0;
  for (let y = 0; y < height; y += 1) {
    const j = ((y / thread) | 0) % period;
    const fy = (y % thread) / thread;
    for (let x = 0; x < width; x += 1) {
      const i4 = (y * width + x) * 4;
      if (data[i4 + 3] === 0) continue;
      const i = ((x / thread) | 0) % period;
      const t = (((i + j) % weaveSpan) + weaveSpan) % weaveSpan;
      const top = t < weave[0];
      const c = palette[top ? index[i] : index[j]];

      let r = c[0];
      let g = c[1];
      let b = c[2];
      if (ridge > 0) {
        // 纬线压在下面时压暗一点，横竖两族线的压上压下才看得出来
        const under = top ? 0 : 1;
        const fx = (x % thread) / thread;
        // 线的两头各压一条窄边，像真的织出来的缝
        const edge =
          Math.min(fx, 1 - fx) < 0.16 ? 1 - Math.min(fx, 1 - fx) / 0.16 : 0;
        const edgeY =
          Math.min(fy, 1 - fy) < 0.16 ? 1 - Math.min(fy, 1 - fy) / 0.16 : 0;
        const shade = 1 - ridge * (under * 0.16 + (edge + edgeY) * 0.12);
        r *= shade;
        g *= shade;
        b *= shade;
      }

      data[i4] += (r - data[i4]) * kMix;
      data[i4 + 1] += (g - data[i4 + 1]) * kMix;
      data[i4 + 2] += (b - data[i4 + 2]) * kMix;
      touched += 1;
    }
  }

  out.touched = touched;
  out.period = span;
  out.threads = period;
  out.colors = palette.length;
  return out;
}
