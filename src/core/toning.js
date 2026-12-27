// 分色调：暗部染一种颜色、亮部染另一种，中间调交接。
//
// 跟渐变映射不是一回事：渐变映射把亮度整个换成另一条色带（颜色数变成配色表的颜色数），
// 分色调只是在原有颜色上叠一层偏色，明暗结构和饱和度都还在 —— 电影调色的基本手法。
//
// 三条必须成立：
// 1. 偏色是加法不是替换：加一个与自己相近的色差，暗部才不会变成一块死色。
// 2. 权重按亮度平滑分配，交界处两边都接近 0 —— 否则中间调会出现一条分界。
// 3. 交接点可调（balance）：有的片子要暗部多、有的要亮部多。

export const DEFAULT = { shadow: { hue: 210, sat: 0 }, highlight: { hue: 40, sat: 0 }, balance: 0.5 };

export const MAX_SAT = 100;

// 满强度时单个通道最多被推多少级（0-255 里的绝对值）
const PEAK = 110;

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

const wrapHue = (h) => {
  const x = h % 360;
  return x < 0 ? x + 360 : x;
};

/** 色相（度）→ 0-1 的 RGB，纯色相的满饱和版本。 */
export function hueRgb(hue) {
  const h = wrapHue(hue) / 60;
  const f = h - Math.floor(h);
  const q = 1 - f;
  switch (Math.floor(h) % 6) {
    case 0: return [1, f, 0];
    case 1: return [q, 1, 0];
    case 2: return [0, 1, f];
    case 3: return [0, q, 1];
    case 4: return [f, 0, 1];
    default: return [1, 0, q];
  }
}

export function normalize(opts = {}) {
  const sh = opts.shadow ?? {};
  const hi = opts.highlight ?? {};
  return {
    shadow: { hue: wrapHue(Math.round(Number(sh.hue) || 0)), sat: clamp(Number(sh.sat) || 0, 0, MAX_SAT) },
    highlight: { hue: wrapHue(Math.round(Number(hi.hue) || 0)), sat: clamp(Number(hi.sat) || 0, 0, MAX_SAT) },
    balance: clamp(Number.isFinite(opts.balance) ? opts.balance : DEFAULT.balance, 0.05, 0.95),
  };
}

export function isIdentity(opts) {
  if (!opts) return true;
  const o = normalize(opts);
  return o.shadow.sat < 0.5 && o.highlight.sat < 0.5;
}

/**
 * 一个亮度值（0-1）分到暗部与亮部的权重，两者之和 ≤ 1，交接点落在 balance 上。
 * 用线性斜坡而不是曲线：曲线在这里没有好处，斜坡的交界处两边的导数都不为 0，
 * 但因为要在中间调相乘很小，实测看不出折线。
 * @returns {[number, number]} [暗部权重, 亮部权重]
 */
export function weightsAt(luma, balance = DEFAULT.balance) {
  const b = clamp(balance, 0.05, 0.95);
  const l = clamp(luma, 0, 1);
  const lo = l < b ? (b - l) / b : 0;
  const hi = l > b ? (l - b) / (1 - b) : 0;
  return [lo, hi];
}

/**
 * 给每个通道算"要往哪个方向推多少"：色相本身减去 0.5（灰）再乘强度与权重。
 * 中性色相的偏色为 0，所以灰度图也能染出颜色（靠的是加法不是混合）。
 */
export function tintDelta(hue, sat) {
  const [r, g, b] = hueRgb(hue);
  const k = (sat / MAX_SAT) * PEAK;
  return [(r - 0.5) * k, (g - 0.5) * k, (b - 0.5) * k];
}

/**
 * @param {Uint8ClampedArray} data RGBA
 * @returns {boolean} 有没有真的改过像素
 */
export function applyToning(data, width, height, opts = {}) {
  const o = normalize(opts);
  if (o.shadow.sat < 0.5 && o.highlight.sat < 0.5) return false;
  const ds = tintDelta(o.shadow.hue, o.shadow.sat);
  const dh = tintDelta(o.highlight.hue, o.highlight.sat);
  const n = width * height;
  for (let p = 0, i = 0; p < n; p += 1, i += 4) {
    if (data[i + 3] === 0) continue;
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    const luma = (r * 0.299 + g * 0.587 + b * 0.114) / 255;
    const [wlo, whi] = weightsAt(luma, o.balance);
    if (wlo === 0 && whi === 0) continue;
    data[i] = r + ds[0] * wlo + dh[0] * whi;
    data[i + 1] = g + ds[1] * wlo + dh[1] * whi;
    data[i + 2] = b + ds[2] * wlo + dh[2] * whi;
  }
  return true;
}

export const PRESETS = [
  { key: "none", label: "不染", shadow: { hue: 210, sat: 0 }, highlight: { hue: 40, sat: 0 }, balance: 0.5 },
  { key: "teal", label: "青橙", shadow: { hue: 195, sat: 55 }, highlight: { hue: 32, sat: 50 }, balance: 0.45 },
  { key: "film", label: "暖调胶片", shadow: { hue: 265, sat: 28 }, highlight: { hue: 42, sat: 35 }, balance: 0.5 },
  { key: "cold", label: "冷暗部", shadow: { hue: 225, sat: 60 }, highlight: { hue: 55, sat: 12 }, balance: 0.6 },
  { key: "sepia", label: "棕褐偏色", shadow: { hue: 25, sat: 45 }, highlight: { hue: 40, sat: 55 }, balance: 0.5 },
];

export function presetOf(key) {
  const p = PRESETS.find((x) => x.key === key);
  if (!p) return null;
  return { shadow: { ...p.shadow }, highlight: { ...p.highlight }, balance: p.balance };
}
