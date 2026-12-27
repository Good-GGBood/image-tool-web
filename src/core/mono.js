// 黑白转换：六个色区的滑块决定"这种颜色拍成黑白后有多亮"。
//
// 和"去饱和"不是一回事：去饱和把每个像素按亮度公式压成灰度，红和蓝只要亮度相同就一样灰。
// 黑白照片的玩法恰恰相反 —— 加红滤镜让红变亮、天空变暗，这是摄影师换滤镜片的选择。
// 所以这里先按色相把像素分到六个色区（红黄绿青蓝品红），色区权重乘上滑块值再定灰度。
//
// 中性灰不参与分区：它的色相是数值噪声，硬按色区算会带出色块。

export const DEFAULT = { channels: null, amount: 1 };

/** 六个色区的色相中心（度） */
export const BANDS = [
  ["red", "红", 0],
  ["yellow", "黄", 60],
  ["green", "绿", 120],
  ["cyan", "青", 180],
  ["blue", "蓝", 240],
  ["magenta", "品红", 300],
];

export const NEUTRAL = { red: 100, yellow: 100, green: 100, cyan: 100, blue: 100, magenta: 100 };

/** 传统滤镜片的效果：加什么颜色的滤镜，什么颜色就变亮，补色变暗 */
export const PRESETS = [
  { key: "none", label: "不转", channels: null },
  { key: "flat", label: "均等", channels: { ...NEUTRAL } },
  { key: "red", label: "红滤镜", channels: { red: 180, yellow: 130, green: 60, cyan: 40, blue: 30, magenta: 90 } },
  { key: "yellow", label: "黄滤镜", channels: { red: 140, yellow: 170, green: 90, cyan: 60, blue: 40, magenta: 100 } },
  { key: "green", label: "绿滤镜", channels: { red: 50, yellow: 90, green: 170, cyan: 120, blue: 60, magenta: 60 } },
  { key: "blue", label: "蓝滤镜", channels: { red: 30, yellow: 50, green: 80, cyan: 150, blue: 180, magenta: 120 } },
  { key: "contrast", label: "高反差", channels: { red: 190, yellow: 150, green: 70, cyan: 50, blue: 40, magenta: 110 } },
];

const LUMA = (r, g, b) => r * 0.299 + g * 0.587 + b * 0.114;

/**
 * 色相 -> 六个色区的权重，加起来正好是 1。
 * 相邻两个色区中心之间线性过渡（相距 60°），所以每个像素只会落在两个色区里，别的都是 0。
 * @param {number} hue 0–360
 * @returns {number[]} 长度 6，顺序同 BANDS
 */
export function bandWeights(hue) {
  const h = ((hue % 360) + 360) % 360;
  const out = [0, 0, 0, 0, 0, 0];
  const slot = h / 60;
  const lo = Math.floor(slot) % 6;
  const hi = (lo + 1) % 6;
  const t = slot - Math.floor(slot);
  out[lo] = 1 - t;
  out[hi] = t;
  return out;
}

/** 色相的近似算法：只用来分区，不需要精确到小数 */
function hueOf(r, g, b, max, min, d) {
  if (d < 1e-9) return 0;
  let h;
  if (max === r) h = ((g - b) / d) % 6;
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  const x = h * 60;
  return x < 0 ? x + 360 : x;
}

/**
 * 按色区滑块把图转成黑白。原地改 data 的 RGB，alpha 不动。
 * @param {Uint8ClampedArray} data
 * @param {number} width @param {number} height
 * @param {{channels?:object|null, amount?:number}} opts
 * @returns {boolean} 是否真的改了
 */
export function toMono(data, width, height, opts = {}) {
  const { channels = null, amount = 1 } = opts;
  if (!channels || amount <= 0) return false;
  const w = channels;
  // 每个色区的倍率：100 = 原亮度，0 = 全黑，200 = 亮一倍
  const k = [w.red, w.yellow, w.green, w.cyan, w.blue, w.magenta].map((v) => {
    const n = Number(v);
    return Number.isFinite(n) ? Math.max(0, Math.min(300, n)) / 100 : 1;
  });
  const a = Math.max(0, Math.min(1, amount));
  const keep = 1 - a;
  const total = width * height * 4;
  for (let i = 0; i < total; i += 4) {
    if (data[i + 3] === 0) continue;
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    const max = r > g ? (r > b ? r : b) : g > b ? g : b;
    const min = r < g ? (r < b ? r : b) : g < b ? g : b;
    const d = max - min;
    const luma = LUMA(r, g, b);
    let gray = luma;
    if (d > 2) {
      // 有彩色才分区。d 越小色相越是噪声，按 d 淡入，避免中性灰被染色。
      const hue = hueOf(r, g, b, max, min, d);
      const wts = bandWeights(hue);
      let factor = 0;
      for (let s = 0; s < 6; s++) factor += wts[s] * k[s];
      const t = Math.min(1, d / 24);
      factor = 1 + (factor - 1) * t;
      gray = luma * factor;
    }
    const v = Math.max(0, Math.min(255, gray));
    data[i] = keep * r + a * v;
    data[i + 1] = keep * g + a * v;
    data[i + 2] = keep * b + a * v;
  }
  return true;
}

/** 没选色区或强度为 0 就是不动像素 */
export function isIdentity(opts = {}) {
  if (!opts || !opts.channels) return true;
  return !(opts.amount > 0);
}

/** 按预设 key 取色区表，取不到返回 null */
export function channelsOf(key) {
  const p = PRESETS.find((x) => x.key === key);
  return p?.channels ? { ...p.channels } : null;
}
