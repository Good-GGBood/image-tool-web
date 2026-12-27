// 速度线：从中心往外放射的集中线，越靠外越宽、中心留一片干净。
// 漫画、海报、封面用它把视线往主体上赶。
//
// 存参数不存线条图：预览按屏宽缩、导出按全分辨率，两边差十倍。
// 每条线的角度、起点、宽度都由种子算出来，同一组参数永远得到同一张图。

export const DEFAULT = {
  amount: 0,
  count: 60,
  cx: 0.5,
  cy: 0.5,
  inner: 0.28,
  width: 34,
  ramp: 0.3,
  seed: 3,
  tone: "dark",
};

export const MAX_AMOUNT = 100;
export const MIN_COUNT = 8;
export const MAX_COUNT = 240;
export const MIN_INNER = 0;
export const MAX_INNER = 0.92;
export const MIN_WIDTH = 2;
export const MAX_WIDTH = 96;

// 线画成黑的还是白的：黑线压在亮画面上像漫画网点，白线压在暗画面上像爆炸。
export const TONES = [
  ["dark", "黑线"],
  ["light", "白线"],
];

export const PRESETS = [
  { key: "off", label: "不画", amount: 0, count: 60, inner: 0.28, width: 34, ramp: 0.3, tone: "dark" },
  { key: "focus", label: "集中线", amount: 70, count: 60, inner: 0.3, width: 32, ramp: 0.3, tone: "dark" },
  { key: "blast", label: "爆炸", amount: 85, count: 110, inner: 0.16, width: 46, ramp: 0.18, tone: "light" },
  { key: "burst", label: "放射", amount: 55, count: 26, inner: 0.34, width: 30, ramp: 0.42, tone: "dark" },
  { key: "edge", label: "只压边", amount: 65, count: 90, inner: 0.55, width: 26, ramp: 0.22, tone: "dark" },
  { key: "spot", label: "小聚光", amount: 60, count: 40, inner: 0.12, width: 40, ramp: 0.5, tone: "light" },
];

const TAU = Math.PI * 2;

function num(v, fallback) {
  if (v === null || v === undefined || v === "") return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

// 整数哈希：同一条线每次重算都长在同一个角度上。
function hash(i, seed) {
  let h = Math.imul(i + 1, 374761393) ^ Math.imul(seed + 1, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

export function normalize(opts) {
  const o = opts ?? {};
  const tone = TONES.some(([k]) => k === o.tone) ? o.tone : DEFAULT.tone;
  return {
    amount: Math.round(clamp(num(o.amount, DEFAULT.amount), 0, MAX_AMOUNT)),
    count: Math.round(clamp(num(o.count, DEFAULT.count), MIN_COUNT, MAX_COUNT)),
    cx: clamp(num(o.cx, DEFAULT.cx), -0.5, 1.5),
    cy: clamp(num(o.cy, DEFAULT.cy), -0.5, 1.5),
    inner: clamp(num(o.inner, DEFAULT.inner), MIN_INNER, MAX_INNER),
    width: Math.round(clamp(num(o.width, DEFAULT.width), MIN_WIDTH, MAX_WIDTH)),
    ramp: clamp(num(o.ramp, DEFAULT.ramp), 0.02, 1),
    seed: Math.round(clamp(num(o.seed, DEFAULT.seed), 0, 9999)),
    tone,
  };
}

export function isIdentity(opts) {
  const o = normalize(opts);
  return o.amount < 0.5;
}

export function presetOf(key) {
  const p = PRESETS.find((x) => x.key === key);
  return p ? { ...p } : null;
}

/**
 * 某一个角度上有多少线。
 * @returns {number} 0 = 空白，1 = 实心线
 */
export function lineAt(angle, r, o) {
  // 角度归一到 0..1 的扇区坐标；每格再按哈希错开相位、起点与宽度。
  let phi = angle / TAU;
  phi -= Math.floor(phi);
  const sect = Math.floor(phi * o.count);
  const band = phi * o.count - sect;
  const phase = hash(sect * 3 + 1, o.seed);
  const start = o.inner + hash(sect * 7 + 5, o.seed + 17) * 0.35;
  // 线宽按「度」算（滑杆 2–96 就是 0.2°–9.6°），换算成占一格的多少。
  // 按格子比例算的话，加线数只会让每条变细、画面一点不变密 —— 拖了没反应。
  const w = Math.min(1, (o.width * o.count) / 3600) * (0.6 + hash(sect * 11 + 9, o.seed + 31) * 0.8);
  // 起点之前与过渡带之外都没有线。
  if (r < start) return 0;
  const fade = clamp((r - start) / Math.max(0.02, o.ramp), 0, 1);
  let b = band - phase;
  b -= Math.floor(b);
  const on = b < w ? 1 : 0;
  // 线往两端收尖：正中间最实，靠近扇区边界渐隐。
  const taper = w > 0 ? Math.min(1, Math.min(b, w - b) / (w * 0.28)) : 0;
  return on * fade * (0.35 + 0.65 * taper);
}

/**
 * 把速度线压到画面上。
 * @returns {{touched:boolean, count:number}}
 */
export function speedlines(data, width, height, opts) {
  const o = normalize(opts);
  if (o.amount < 0.5) return { touched: false, count: o.count };

  const w = Math.max(1, Math.floor(width));
  const h = Math.max(1, Math.floor(height));
  const cx = o.cx * (w - 1);
  const cy = o.cy * (h - 1);
  // 半径按「离中心最远的那个角」归一：画面任何一处都不会因为长宽比而越界。
  const span = Math.max(
    1e-6,
    Math.hypot(Math.max(cx, w - 1 - cx), Math.max(cy, h - 1 - cy)),
  );
  const k = o.amount / MAX_AMOUNT;
  const target = o.tone === "light" ? 255 : 0;
  let touched = false;

  for (let y = 0; y < h; y++) {
    const dy = y - cy;
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      if (data[i + 3] === 0) continue;
      const dx = x - cx;
      const r = Math.sqrt(dx * dx + dy * dy) / span;
      if (r < o.inner || r > 1.6) continue;
      const m = lineAt(Math.atan2(dy, dx) + Math.PI, r, o);
      if (m < 0.004) continue;
      const a = m * k;
      let hit = false;
      for (let c = 0; c < 3; c++) {
        const v = data[i + c];
        const next = v + (target - v) * a;
        if (Math.abs(next - v) >= 0.5) hit = true;
        data[i + c] = next;
      }
      if (hit) touched = true;
    }
  }
  return { touched, count: o.count };
}
