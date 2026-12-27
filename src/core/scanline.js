// 扫描线：模拟显示器本身的结构 —— 一行行之间的暗缝，加上荫罩投下的彩色格栅。
//
// 这是画面被「打」到某个设备上之后才有的东西，所以它排在像素链最末。
// 关键是亮度补偿：暗缝会吃掉一半的光，不补回来，加这个效果就等于把画面整体压暗，
// 用户会以为是坏了，而不是「像屏幕」。

const TAU = Math.PI * 2;

export const DEFAULT = { period: 3, strength: 0, mask: "none", maskStrength: 0 };
export const MIN_PERIOD = 2;
export const MAX_PERIOD = 16;
export const MASKS = [
  ["none", "不开"],
  ["grille", "竖条荫罩"],
  ["slot", "横槽荫罩"],
];

// 离线算好的表，键是 key，值是给 UI 用的参数。
export const PRESETS = [
  { key: "off", label: "不开", period: 3, strength: 0, mask: "none", maskStrength: 0 },
  { key: "fine", label: "细密", period: 3, strength: 45, mask: "none", maskStrength: 0 },
  { key: "crt", label: "显像管", period: 4, strength: 62, mask: "grille", maskStrength: 30 },
  { key: "lcd", label: "液晶", period: 6, strength: 35, mask: "slot", maskStrength: 22 },
  { key: "old", label: "老电视", period: 8, strength: 75, mask: "grille", maskStrength: 45 },
];

function num(v, fallback) {
  if (v === null || v === undefined || v === "") return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

export function normalize(opts) {
  const o = opts ?? {};
  const mask = MASKS.some(([k]) => k === o.mask) ? o.mask : DEFAULT.mask;
  return {
    period: Math.round(clamp(num(o.period, DEFAULT.period), MIN_PERIOD, MAX_PERIOD)),
    strength: clamp(num(o.strength, DEFAULT.strength), 0, 100) / 100,
    mask,
    maskStrength: clamp(num(o.maskStrength, DEFAULT.maskStrength), 0, 100) / 100,
  };
}

export function isIdentity(opts) {
  const o = normalize(opts);
  return o.strength < 0.005 && o.maskStrength < 0.005;
}

export function presetOf(key) {
  const hit = PRESETS.find((p) => p.key === key);
  if (!hit) return null;
  return { period: hit.period, strength: hit.strength, mask: hit.mask, maskStrength: hit.maskStrength };
}

// 一个周期内每条线的透过率。用余弦而不是方波：真实显像管的光斑是圆的，
// 方波在缩略图上会跳成摩尔纹。
export function lineTable(o) {
  const p = o.period;
  const out = new Float32Array(p);
  for (let i = 0; i < p; i++) {
    const frac = i / p;
    const dark = 0.5 + 0.5 * Math.cos(TAU * frac);
    out[i] = 1 - o.strength * dark;
  }
  return out;
}

// 平均透过率：余弦的半周期平均正好是 0.5，所以线吃掉的是 strength 的一半。
export function meanTransmission(o) {
  const line = 1 - o.strength * 0.5;
  // 荫罩每三列只有一列保住了该通道，其余两列各乘 (1 − m)。
  const mask = o.mask === "none" ? 1 : 1 - (2 * o.maskStrength) / 3;
  return Math.max(0.05, line * mask);
}

export function gainOf(o) {
  return Math.min(4, 1 / meanTransmission(o));
}

export function lineAt(y, o, table) {
  if (o.strength < 0.005) return 1;
  const p = o.period;
  const i = ((y % p) + p) % p;
  return table ? table[i] : 1 - o.strength * (0.5 + 0.5 * Math.cos((TAU * i) / p));
}

export function maskSlotAt(x, y, o) {
  if (o.mask === "none" || o.maskStrength < 0.005) return -1;
  // 竖条：每列固定一个通道。横槽：隔行错开一列，像真实的 slot mask。
  const shift = o.mask === "slot" ? (y >> 1) % 3 : 0;
  return (x + shift) % 3;
}

export function scanLines(data, width, height, opts) {
  // isIdentity 与 normalize 都要吃「原始参数」：normalize 出来的 strength 是 0–1，
  // 再喂回去会被当成 0–100 的分值又被除一百，强度悄无声息地缩成百分之一。
  if (isIdentity(opts) || width < 1 || height < 1) return { touched: false, gain: 1 };
  const o = normalize(opts);

  const table = lineTable(o);
  const gain = gainOf(o);
  const keep = 1 - o.maskStrength;
  const plain = o.mask === "none" || o.maskStrength < 0.005;
  const src = new Uint8ClampedArray(data);

  for (let y = 0; y < height; y++) {
    const tl = lineAt(y, o, table) * gain;
    const slotRow = (y >> 1) % 3;
    const rowBase = y * width * 4;
    for (let x = 0; x < width; x++) {
      const i = rowBase + x * 4;
      if (src[i + 3] === 0) continue;
      if (plain) {
        data[i] = src[i] * tl;
        data[i + 1] = src[i + 1] * tl;
        data[i + 2] = src[i + 2] * tl;
      } else {
        const k = o.mask === "slot" ? (x + slotRow) % 3 : x % 3;
        const kr = k === 0 ? tl : tl * keep;
        const kg = k === 1 ? tl : tl * keep;
        const kb = k === 2 ? tl : tl * keep;
        data[i] = src[i] * kr;
        data[i + 1] = src[i + 1] * kg;
        data[i + 2] = src[i + 2] * kb;
      }
    }
  }
  return { touched: true, gain };
}
