/**
 * 多帧合成：同一场景拍了两张，合成一张。
 *
 * 两种用法：
 *   average 多帧平均 —— 两张对准了平均，随机噪声按 1/√2 掉下去，画面结构不动。
 *           夜里手持拍两张再合成，比单张降噪干净得多，因为噪声是真的随机的。
 *   blend   按亮度取最佳 —— 每像素选「曝光最合适」的那帧：暗部用亮帧、亮部用暗帧。
 *           这就是 HDR 的核心动作，只是不做色调映射，出来的仍是 8 位画面。
 *
 * 两张的曝光往往不同，所以先按亮度均值算一个增益把第二帧拉到第一帧的曝光上，再合成。
 * 增益夹在 0.25–4 之间：再大就不是曝光差而是内容差（换过场景），硬拉只会把另一张拉爆。
 *
 * 不做对齐：两张如果错开几十像素，平均出来是拖影。摄影里这叫「重影」，
 * 需要真正的特征点对齐才能治，那是另一个量级的活。
 */

export const MODES = [
  ["average", "多帧平均"],
  ["blend", "按亮度取最佳"],
];

export const DEFAULT = { mode: "average", strength: 100, gain: null };

export const MIN_GAIN = 0.25;
export const MAX_GAIN = 4;

/** 按亮度取最佳时，离中灰多远算「不好」。70 是柔和的落差，不会在明暗交界切出硬边。 */
const TOLERANCE = 70;

function num(v, fallback) {
  if (v === null || v === undefined || v === "") return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function clampByte(v) {
  return v < 0 ? 0 : v > 255 ? 255 : v;
}

function luma(r, g, b) {
  return r * 0.299 + g * 0.587 + b * 0.114;
}

export function normalize(opts) {
  const o = opts ?? {};
  const mode = MODES.some(([key]) => key === o.mode) ? o.mode : "average";
  const strength = Math.max(0, Math.min(100, num(o.strength, DEFAULT.strength)));
  const gain = o.gain === null || o.gain === undefined || o.gain === ""
    ? null
    : Math.max(MIN_GAIN, Math.min(MAX_GAIN, num(o.gain, 1)));
  return { mode, strength, gain };
}

export function isIdentity(opts) {
  if (!opts) return true;
  if (!(num(opts.strength, 0) > 0.5)) return true;
  return !(Array.isArray(opts.frames) && opts.frames.length);
}

/** 亮度均值（Rec.601 权重，跟其它模块一致）。 */
export function meanLuma(data, width, height) {
  const w = Math.max(1, Math.floor(width));
  const h = Math.max(1, Math.floor(height));
  let sum = 0;
  let count = 0;
  const limit = Math.min(data.length, w * h * 4);
  for (let i = 0; i < limit; i += 4) {
    if (data[i + 3] === 0) continue;
    sum += luma(data[i], data[i + 1], data[i + 2]);
    count += 1;
  }
  return count ? sum / count : 0;
}

/** 把第二帧拉到第一帧的曝光上：基图均值 ÷ 第二帧均值。 */
export function autoGain(baseMean, frameMean) {
  if (!(frameMean > 0.5) || !(baseMean > 0.5)) return 1;
  return Math.max(MIN_GAIN, Math.min(MAX_GAIN, baseMean / frameMean));
}

/**
 * 合成。就地改 base.data。
 * @param {{data: Uint8ClampedArray, width: number, height: number}} base
 * @param {Array<{data: Uint8ClampedArray, width: number, height: number}>} frames
 * @param {{mode?: string, strength?: number, gain?: number|null}} opts
 * @returns {{touched: boolean, gains: number[], count?: number}}
 */
export function mergeFrames(base, frames, opts = {}) {
  const list = Array.isArray(frames) ? frames : [];
  const o = normalize(opts);
  if (!(o.strength > 0.5) || !list.length) return { touched: false, gains: [] };
  const width = Math.max(1, Math.floor(base.width));
  const height = Math.max(1, Math.floor(base.height));
  const size = width * height * 4;

  // 尺寸不一致的帧直接不要：拉伸对齐出来的结果没法当真，宁可少一帧
  const usable = list.filter((f) => f && f.data && f.data.length >= size
    && Math.floor(f.width) === width && Math.floor(f.height) === height);
  if (!usable.length) return { touched: false, gains: [] };

  const baseMean = meanLuma(base.data, width, height);
  const gains = usable.map((f) => (o.gain === null ? autoGain(baseMean, meanLuma(f.data, width, height)) : o.gain));
  // 从基图拷一份再覆盖：透明像素原本存着什么颜色就留着，别被清成黑的
  const out = new Uint8ClampedArray(base.data);
  const k = o.strength / 100;
  const n = usable.length;
  const ws = new Float64Array(n + 1);

  for (let i = 0; i < size; i += 4) {
    const a = base.data[i + 3];
    out[i + 3] = a;
    if (a === 0) continue;

    if (o.mode === "average") {
      for (let c = 0; c < 3; c += 1) {
        let acc = base.data[i + c];
        for (let f = 0; f < n; f += 1) acc += usable[f].data[i + c] * gains[f];
        const to = clampByte(acc / (n + 1));
        const from = base.data[i + c];
        out[i + c] = k >= 1 ? to : Math.round(from + (to - from) * k);
      }
      continue;
    }

    // 按亮度取最佳：越接近中灰的帧越可信，暗到黑、亮到糊都给低权重
    const lb = luma(base.data[i], base.data[i + 1], base.data[i + 2]);
    let total = 0;
    const db = (lb - 128) / TOLERANCE;
    ws[0] = Math.exp(-db * db);
    total += ws[0];
    for (let f = 0; f < n; f += 1) {
      const d = usable[f].data;
      const lf = luma(d[i], d[i + 1], d[i + 2]) * gains[f];
      const df = (lf - 128) / TOLERANCE;
      ws[f + 1] = Math.exp(-df * df) * gains[f];
      total += ws[f + 1];
    }
    if (!(total > 1e-6)) {
      for (let c = 0; c < 3; c += 1) out[i + c] = base.data[i + c];
      continue;
    }
    for (let c = 0; c < 3; c += 1) {
      let acc = base.data[i + c] * ws[0];
      for (let f = 0; f < n; f += 1) acc += clampByte(usable[f].data[i + c] * gains[f]) * ws[f + 1];
      const to = clampByte(acc / total);
      const from = base.data[i + c];
      out[i + c] = k >= 1 ? to : Math.round(from + (to - from) * k);
    }
  }

  base.data.set(out);
  return { touched: true, gains, count: n };
}
