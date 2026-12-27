/**
 * 水墨：把照片画成一张宣纸上的墨。
 *
 * 跟「水彩」不是一回事：水彩是把颜色揉开再提亮，讲的是颜料的层次；水墨只有墨与水，
 * 靠的是三件事——**墨的浓淡、笔的骨力、纸的洇**。所以这里的顺序也是这三步：
 *   1. 按亮度定墨量：亮到留白阈值以上的地方一点墨都不给，这是水墨最要紧的规矩；
 *   2. 在梯度大的地方补一道浓墨，等于勾线，没有这一道就只是一团糊；
 *   3. 把墨层糊开一点，让它顺着纸的纤维洇出去，糊得越多越像淡墨。
 * 最后铺一张带一点纤维噪声的米色纸，墨压在纸上（不是透明叠加：墨是吸进纸里的，
 * 所以纸的明暗会透过墨显出来一点）。
 */

export const DEFAULT = { strength: 0, ink: 62, bleed: 45, bone: 35, paper: 34, blank: 76, color: "#1c1a17" };

export const PRESETS = [
  ["light", "淡墨", { ink: 40, bleed: 70, bone: 22, paper: 42, blank: 72 }],
  ["dense", "浓墨", { ink: 82, bleed: 30, bone: 45, paper: 26, blank: 45 }],
  ["splash", "泼墨", { ink: 95, bleed: 88, bone: 18, paper: 52, blank: 30 }],
  ["dry", "枯笔", { ink: 58, bleed: 8, bone: 62, paper: 58, blank: 74 }],
  ["snow", "雪景", { ink: 70, bleed: 52, bone: 40, paper: 30, blank: 90 }]
];

const PAPER = [246, 241, 230];
const INK_FALLBACK = [28, 26, 23];

/** 取值：空串与 null 都当「没给」，不能当 0。 */
function num(v, fallback) {
  if (v === null || v === undefined || v === "") return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function clamp01(v) {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

/** 解析 #rgb / #rrggbb，坏值退回墨色。 */
function hexToRgb(hex) {
  const s = typeof hex === "string" ? hex.trim().replace(/^#/, "") : "";
  if (s.length === 3) {
    const r = parseInt(s[0] + s[0], 16);
    const g = parseInt(s[1] + s[1], 16);
    const b = parseInt(s[2] + s[2], 16);
    if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) return [r, g, b];
    return INK_FALLBACK;
  }
  if (s.length === 6) {
    const r = parseInt(s.slice(0, 2), 16);
    const g = parseInt(s.slice(2, 4), 16);
    const b = parseInt(s.slice(4, 6), 16);
    if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) return [r, g, b];
  }
  return INK_FALLBACK;
}

export function normalize(opts) {
  const o = opts ?? {};
  return {
    strength: clamp(num(o.strength, DEFAULT.strength), 0, 100),
    ink: clamp(num(o.ink, DEFAULT.ink), 0, 100),
    bleed: clamp(num(o.bleed, DEFAULT.bleed), 0, 100),
    bone: clamp(num(o.bone, DEFAULT.bone), 0, 100),
    paper: clamp(num(o.paper, DEFAULT.paper), 0, 100),
    blank: clamp(num(o.blank, DEFAULT.blank), 20, 100),
    color: typeof o.color === "string" && o.color.trim() ? o.color.trim() : DEFAULT.color
  };
}

export function isIdentity(opts) {
  return !(opts && num(opts.strength, 0) > 0.5);
}

/** 纸纤维：整数哈希，同一张图每次跑出来一样。 */
function fiber(x, y, seed) {
  let h = Math.imul(x + 0x9e3779b9, 0x85ebca6b) ^ Math.imul(y + 0x165667b1, 0xc2b2ae35) ^ Math.imul(seed, 0x27d4eb2f);
  h ^= h >>> 15;
  h = Math.imul(h, 0x2545f491);
  h ^= h >>> 13;
  return ((h >>> 0) / 4294967295) * 2 - 1;
}

/** 横竖两趟盒式均值，边缘夹取。半径 0 直接返回原数组。 */
function blur(src, w, h, radius) {
  if (radius < 1) return src;
  const tmp = new Float32Array(src.length);
  const out = new Float32Array(src.length);
  const span = radius * 2 + 1;
  for (let y = 0; y < h; y++) {
    const row = y * w;
    let sum = 0;
    for (let x = -radius; x <= radius; x++) sum += src[row + clamp(x, 0, w - 1)];
    for (let x = 0; x < w; x++) {
      tmp[row + x] = sum / span;
      sum -= src[row + clamp(x - radius, 0, w - 1)];
      sum += src[row + clamp(x + radius + 1, 0, w - 1)];
    }
  }
  for (let x = 0; x < w; x++) {
    let sum = 0;
    for (let y = -radius; y <= radius; y++) sum += tmp[clamp(y, 0, h - 1) * w + x];
    for (let y = 0; y < h; y++) {
      out[y * w + x] = sum / span;
      sum -= tmp[clamp(y - radius, 0, h - 1) * w + x];
      sum += tmp[clamp(y + radius + 1, 0, h - 1) * w + x];
    }
  }
  return out;
}

/**
 * 把一张图画成水墨。
 * @param {Uint8ClampedArray} data RGBA
 * @param {number} w
 * @param {number} h
 * @param {object} opts
 * @returns {{touched:boolean, inkPixels:number}}
 */
export function inkWash(data, w, h, opts) {
  const o = normalize(opts);
  if (data.length < w * h * 4 || w < 1 || h < 1) return { touched: false, inkPixels: 0 };
  if (!(o.strength > 0.5)) return { touched: false, inkPixels: 0 };

  const n = w * h;
  const k = o.strength / 100;
  // 留白是「留多少白」，越大越空：阈值反过来用，亮过 (100-blank)% 的地方就完全不给墨。
  const thr = (100 - o.blank) / 100;
  const inkRgb = hexToRgb(o.color);
  const paperK = o.paper / 100;

  // 1. 亮度平面，先糊一点点：墨落在纸上本来就会晕开，噪点不该被当成笔触。
  const lum = new Float32Array(n);
  for (let p = 0, i = 0; p < n; p++, i += 4) {
    lum[p] = (0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]) / 255;
  }
  const soft = blur(lum, w, h, 1);

  // 2. 墨量：亮度低于阈值的地方才有墨，越暗越浓。
  const field = new Float32Array(n);
  const inkGain = 0.35 + 0.65 * (o.ink / 100);
  const denom = Math.max(0.08, thr);
  for (let p = 0; p < n; p++) {
    const density = clamp01((thr - soft[p]) / denom);
    field[p] = density * inkGain;
  }

  // 3. 骨力：梯度大的地方补一道浓墨，等于勾线。
  if (o.bone > 0.5) {
    const boneK = o.bone / 100;
    for (let y = 0; y < h; y++) {
      const y0 = (y > 0 ? y - 1 : 0) * w;
      const y1 = y * w;
      const y2 = (y < h - 1 ? y + 1 : h - 1) * w;
      for (let x = 0; x < w; x++) {
        const x0 = x > 0 ? x - 1 : 0;
        const x2 = x < w - 1 ? x + 1 : w - 1;
        const tl = soft[y0 + x0];
        const tc = soft[y0 + x];
        const tr = soft[y0 + x2];
        const ml = soft[y1 + x0];
        const mr = soft[y1 + x2];
        const bl = soft[y2 + x0];
        const bc = soft[y2 + x];
        const br = soft[y2 + x2];
        const gx = tr + 2 * mr + br - (tl + 2 * ml + bl);
        const gy = bl + 2 * bc + br - (tl + 2 * tc + tr);
        const mag = Math.min(1, Math.hypot(gx, gy) / 1.2);
        if (mag > 0) field[y1 + x] = clamp01(field[y1 + x] + mag * boneK * 0.8);
      }
    }
  }

  // 4. 洇：把墨层糊开，半径按短边算，糊多了就是淡墨。
  const radius = Math.round((o.bleed / 100) * Math.min(w, h) * 0.02);
  const wet = blur(field, w, h, clamp(radius, 0, 14));

  let inkPixels = 0;
  for (let p = 0, i = 0; p < n; p++, i += 4) {
    if (data[i + 3] === 0) continue;
    const ink = clamp01(wet[p]);
    if (ink > 0.25) inkPixels++;
    // 5. 纸：米色底 + 一点纤维噪声，墨压上去之后纸的明暗还透出来一点。
    const grain = paperK > 0 ? fiber(p % w, (p / w) | 0, 7) * 0.5 + fiber((p / w) | 0, p % w, 19) * 0.5 : 0;
    const paperMul = 1 - paperK * 0.12 * (0.5 + 0.5 * grain);
    const pr = PAPER[0] * paperMul;
    const pg = PAPER[1] * paperMul;
    const pb = PAPER[2] * paperMul;
    const mr = pr + (inkRgb[0] - pr) * ink;
    const mg = pg + (inkRgb[1] - pg) * ink;
    const mb = pb + (inkRgb[2] - pb) * ink;
    data[i] += (mr - data[i]) * k;
    data[i + 1] += (mg - data[i + 1]) * k;
    data[i + 2] += (mb - data[i + 2]) * k;
  }

  return { touched: true, inkPixels };
}
