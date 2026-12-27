// 色相微调：整图旋转 + 只换某一个色相区间。
//
// 两件事用两套算法，不是偷懒：
// 整图旋转走色彩矩阵（和 CSS 的 hue-rotate 同一套系数），每像素 9 次乘加，拖滑杆也不卡；
// "只把红色换成绿色"必须进 HSL —— 得先知道这个像素**是哪个色相**，矩阵没有这个概念。
// 两者都只改 RGB，alpha 一个字节都不碰。

export const DEFAULT = { rotate: 0, band: null };
export const MAX_ROTATE = 180;

const wrapHue = (h) => {
  const x = h % 360;
  return x < 0 ? x + 360 : x;
};

/**
 * RGB(0-255) -> HSL，h 是 0-360 的度数，s / l 是 0-1。
 * @param {number} r @param {number} g @param {number} b
 * @returns {[number, number, number]}
 */
export function rgbToHsl(r, g, b) {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  const d = max - min;
  if (d < 1e-9) return [0, 0, l];
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h;
  if (max === rn) h = ((gn - bn) / d) % 6;
  else if (max === gn) h = (bn - rn) / d + 2;
  else h = (rn - gn) / d + 4;
  return [wrapHue(h * 60), s, l];
}

/**
 * HSL -> RGB(0-255 浮点，交给 Uint8ClampedArray 自己取整夹边)。
 * @param {number} h @param {number} s @param {number} l
 * @returns {[number, number, number]}
 */
export function hslToRgb(h, s, l) {
  if (s <= 0) {
    const v = l * 255;
    return [v, v, v];
  }
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const hk = wrapHue(h) / 360;
  const channel = (t) => {
    let x = t;
    if (x < 0) x += 1;
    if (x > 1) x -= 1;
    if (x < 1 / 6) return p + (q - p) * 6 * x;
    if (x < 1 / 2) return q;
    if (x < 2 / 3) return p + (q - p) * (2 / 3 - x) * 6;
    return p;
  };
  return [channel(hk + 1 / 3) * 255, channel(hk) * 255, channel(hk - 1 / 3) * 255];
}

/**
 * 整图色相旋转。0 度返回 false（没动过）。
 * 走 HSL 而不是 CSS hue-rotate 那套色彩矩阵：矩阵是在线性 RGB 上凑的近似，
 * 它的"旋转 180 度"把纯红 (255,0,0) 转成 (0,109,109) —— 亮度保住了，但饱和度掉光，
 * 成片发灰。HSL 旋转保证 s 与 l 不变，红转 180 度就是纯青，跟人眼预期一致。
 * @param {Uint8ClampedArray} data
 * @param {number} degrees
 */
export function rotateHue(data, degrees) {
  const deg = Number(degrees) || 0;
  const shift = ((deg % 360) + 360) % 360;
  if (shift < 1e-6) return false;
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] === 0) continue;
    const r = data[i] / 255;
    const g = data[i + 1] / 255;
    const b = data[i + 2] / 255;
    const mx = r > g ? (r > b ? r : b) : (g > b ? g : b);
    const mn = r < g ? (r < b ? r : b) : (g < b ? g : b);
    const l = (mx + mn) * 0.5;
    const d = mx - mn;
    if (d < 1e-9) continue; // 纯灰没有色相可转
    const s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn);
    let h;
    if (mx === r) h = ((g - b) / d) % 6;
    else if (mx === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h = h * 60 + shift;
    h %= 360;
    if (h < 0) h += 360;
    const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
    const p = 2 * l - q;
    const hk = h / 360;
    let t = hk + 1 / 3;
    if (t < 0) t += 1;
    if (t > 1) t -= 1;
    data[i] = (t < 1 / 6 ? p + (q - p) * 6 * t : t < 0.5 ? q : t < 2 / 3 ? p + (q - p) * (2 / 3 - t) * 6 : p) * 255;
    t = hk;
    data[i + 1] = (t < 1 / 6 ? p + (q - p) * 6 * t : t < 0.5 ? q : t < 2 / 3 ? p + (q - p) * (2 / 3 - t) * 6 : p) * 255;
    t = hk - 1 / 3;
    if (t < 0) t += 1;
    if (t > 1) t -= 1;
    data[i + 2] = (t < 1 / 6 ? p + (q - p) * 6 * t : t < 0.5 ? q : t < 2 / 3 ? p + (q - p) * (2 / 3 - t) * 6 : p) * 255;
  }
  return true;
}

/**
 * 只挪某个色相区间。band = { center, range, shift, feather }，都是度数。
 * @param {Uint8ClampedArray} data
 * @param {{center:number, range:number, shift:number, feather?:number}} band
 */
export function shiftBand(data, band) {
  const center = band?.center;
  const range = band?.range;
  const shift = band?.shift;
  if (!Number.isFinite(center) || !Number.isFinite(range) || !Number.isFinite(shift)) return false;
  if (range <= 0 || !shift) return false;
  const feather = Math.max(0, Number.isFinite(band.feather) ? band.feather : 0);
  const span = range + feather;
  const at = wrapHue(center);
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] === 0) continue; // 全透明的像素没有颜色可说
    const [h, s, l] = rgbToHsl(data[i], data[i + 1], data[i + 2]);
    let d = Math.abs(h - at);
    if (d > 180) d = 360 - d;
    if (d > span) continue;
    const fade = d <= range ? 1 : 1 - (d - range) / Math.max(1e-6, feather);
    // 灰的挪了也看不出来，硬挪只会把中性灰带出彩色噪点
    const weight = fade * Math.min(1, s / 0.12);
    if (weight <= 0.002) continue;
    const [r, g, b] = hslToRgb(h + shift * weight, s, l);
    data[i] = r;
    data[i + 1] = g;
    data[i + 2] = b;
  }
  return true;
}

/**
 * 两步串起来。opts = { rotate, band }。
 * @param {Uint8ClampedArray} data
 * @param {number} width
 * @param {number} height
 * @param {{rotate?:number, band?:object|null}|null} opts
 */
export function applyHue(data, width, height, opts) {
  if (!data || width <= 0 || height <= 0 || !opts) return false;
  let touched = false;
  const rotate = Number.isFinite(opts.rotate) ? opts.rotate : 0;
  if (rotate) touched = rotateHue(data, rotate) || touched;
  if (opts.band) touched = shiftBand(data, opts.band) || touched;
  return touched;
}

/** 现在这套设置会不会改像素。面板用它挡"什么都没选就点导出"。 */
export function isIdentity(opts) {
  if (!opts) return true;
  const rotate = Number.isFinite(opts.rotate) ? opts.rotate : 0;
  const band = opts.band;
  const bandOn = Boolean(band && Number.isFinite(band.range) && band.range > 0 && Number.isFinite(band.shift) && band.shift);
  return Math.abs(rotate % 360) < 0.001 && !bandOn;
}
