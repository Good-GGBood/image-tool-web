// 色差：镜头把红绿蓝三个波长折射到不同位置，画面越靠边错得越多，边缘出现红/青边。
// 这里按「通道各自缩小/放大」模拟：绿不动，红往外拉、蓝往里收（或反过来）。

export const DEFAULT = { amount: 0 };

export const MAX_AMOUNT = 100;

// 满强度时红/蓝相对green的缩放偏差。5% 已经是很夸张的紫边了。
export const MAX_SHIFT = 0.05;

export const PRESETS = [
  { key: "off", label: "不加不修", amount: 0 },
  { key: "hint", label: "轻微", amount: 12 },
  { key: "visible", label: "看得见", amount: 35 },
  { key: "strong", label: "很强", amount: 70 },
  { key: "undo", label: "反向抵消", amount: -35 },
];

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

// Number(null) 与 Number("") 都是 0，"没给"会被当成"给了 0"，所以要先回落。
function num(v, fallback) {
  if (v === null || v === undefined || v === "") return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

export function normalize(opts) {
  const o = opts ?? {};
  return { amount: clamp(Math.round(num(o.amount, 0)), -MAX_AMOUNT, MAX_AMOUNT) };
}

export function isIdentity(opts) {
  return normalize(opts).amount === 0;
}

export function presetOf(key) {
  const hit = PRESETS.find((p) => p.key === key);
  return hit ? normalize(hit) : { ...DEFAULT };
}

/** amount → 实际缩放偏差，测试和面板文案都用它换算。 */
export function ratioOf(opts) {
  return (normalize(opts).amount / MAX_AMOUNT) * MAX_SHIFT;
}

/**
 * 双线性取单通道。
 * 越界时按夹取处理：fx=-0.3 时 x0=-1、x1=0，两个角点都指向第 0 列，插值自然退化成边界值。
 */
function sampleChannel(src, width, height, fx, fy, offset) {
  const x0 = Math.floor(fx);
  const y0 = Math.floor(fy);
  const tx = fx - x0;
  const ty = fy - y0;
  const xa = clamp(x0, 0, width - 1);
  const xb = clamp(x0 + 1, 0, width - 1);
  const ya = clamp(y0, 0, height - 1);
  const yb = clamp(y0 + 1, 0, height - 1);
  const ra = ya * width;
  const rb = yb * width;
  const a = src[(ra + xa) * 4 + offset];
  const b = src[(ra + xb) * 4 + offset];
  const c = src[(rb + xa) * 4 + offset];
  const d = src[(rb + xb) * 4 + offset];
  return a + (b - a) * tx + (c - a) * ty + (a - b - c + d) * tx * ty;
}

/**
 * 逐像素把红蓝通道按不同倍率从原图重采样。
 * 绿通道不动（倍率正好是 1），所以它一个像素都不用重算 —— 三分之一的活省掉了。
 * @returns {{touched:boolean, k:number}}
 */
export function chromaticAberration(data, width, height, opts) {
  const { amount } = normalize(opts);
  const k = (amount / MAX_AMOUNT) * MAX_SHIFT;
  if (!data || !width || !height || k === 0) return { touched: false, k };

  const src = new Uint8ClampedArray(data);
  const cx = (width - 1) / 2;
  const cy = (height - 1) / 2;
  // 特征在源图半径 r 处，到输出里会落在 r*(1+k) 处：所以反着采样时除它。
  const invR = 1 / (1 + k);
  const invB = 1 / (1 - k);

  for (let y = 0; y < height; y++) {
    const dy = y - cy;
    const row = y * width;
    for (let x = 0; x < width; x++) {
      const i = (row + x) * 4;
      if (src[i + 3] === 0) continue;
      const dx = x - cx;
      data[i] = sampleChannel(src, width, height, cx + dx * invR, cy + dy * invR, 0);
      data[i + 2] = sampleChannel(src, width, height, cx + dx * invB, cy + dy * invB, 2);
    }
  }
  return { touched: true, k };
}
