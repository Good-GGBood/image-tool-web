// 转素描：颜色减淡（color dodge）法。
// 灰度 → 反相 → 模糊 → 拿模糊结果当"减淡的力度"除回原灰度。
// 平坦处算出来是纯白（纸），明暗交界处算出深色（铅笔线），暗部整片压深（涂满）。
// 零 DOM：只吃 RGBA 数组。

export const DEFAULT = {
  radius: 0, // 默认不许动像素：模糊半径，管线条粗细
  strength: 100, // 混合强度百分比
  detail: 1, // 线条浓度：大于 1 更浓，小于 1 更淡
  color: false, // 彩色铅笔：线条保留原色，背景仍是白的
};

export const MIN_RADIUS = 1;
export const MAX_RADIUS = 10;
export const MIN_DETAIL = 0.3;
export const MAX_DETAIL = 2.5;

const clampByte = (v) => (v < 0 ? 0 : v > 255 ? 255 : v);
const clampIdx = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

/** 数值兜底：null / undefined / 空串都当"没给"，否则 Number("") === 0 会静默夹到下限 */
function num(v, fallback) {
  if (v === null || v === undefined || v === "") return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

/**
 * 归一化参数。半径取整夹 1–10，detail 夹 0.3–2.5，
 * strength 夹 0–100，color 转布尔。
 * @param {object|null|undefined} opts
 */
export function normalize(opts) {
  const o = opts ?? {};
  return {
    radius: Math.round(clampIdx(num(o.radius, 0), 0, MAX_RADIUS)),
    strength: clampIdx(num(o.strength, 100), 0, 100),
    detail: clampIdx(num(o.detail, 1), MIN_DETAIL, MAX_DETAIL),
    color: Boolean(o.color),
  };
}

/** 半径不足或强度为 0 就是"不画" */
export function isIdentity(opts) {
  const o = normalize(opts);
  return o.radius < MIN_RADIUS || o.strength <= 0;
}

/**
 * 单通道盒式模糊，横竖各一趟。浮点缓冲，不需要夹值。
 * 不复用 glow.js 的 blurAxis：那个是四通道 RGBA、alpha 也跟着搬，
 * 这里是单通道灰度，省掉三倍的内存带宽。
 */
function blurLine(src, dst, width, height, radius, horizontal) {
  const win = radius * 2 + 1;

  if (horizontal) {
    for (let y = 0; y < height; y++) {
      const row = y * width;
      let sum = 0;
      for (let i = -radius; i <= radius; i++) sum += src[row + clampIdx(i, 0, width - 1)];
      for (let x = 0; x < width; x++) {
        dst[row + x] = sum / win;
        const add = clampIdx(x + radius + 1, 0, width - 1);
        const sub = clampIdx(x - radius, 0, width - 1);
        sum += src[row + add] - src[row + sub];
      }
    }
    return;
  }

  for (let x = 0; x < width; x++) {
    let sum = 0;
    for (let i = -radius; i <= radius; i++) sum += src[clampIdx(i, 0, height - 1) * width + x];
    for (let y = 0; y < height; y++) {
      dst[y * width + x] = sum / win;
      const add = clampIdx(y + radius + 1, 0, height - 1);
      const sub = clampIdx(y - radius, 0, height - 1);
      sum += src[add * width + x] - src[sub * width + x];
    }
  }
}

/**
 * 三趟盒式 ≈ 高斯。一趟出来的核是方的，线条会有方块角。
 */
function blurGray(buf, tmp, width, height, radius) {
  for (let i = 0; i < 3; i++) {
    blurLine(buf, tmp, width, height, radius, true);
    blurLine(tmp, buf, width, height, radius, false);
  }
}

/**
 * 转素描。
 * @param {Uint8ClampedArray} data RGBA
 * @param {number} width
 * @param {number} height
 * @param {object|null} opts
 * @returns {{touched:boolean, radius:number, meanDark:number}}
 */
export function sketch(data, width, height, opts) {
  const o = normalize(opts);
  const out = { touched: false, radius: o.radius, meanDark: 255 };
  if (isIdentity(o)) return out;

  const w = Math.max(1, Math.floor(width));
  const h = Math.max(1, Math.floor(height));
  const count = w * h;
  const src = new Uint8ClampedArray(data);

  const gray = new Float32Array(count);
  const inv = new Float32Array(count);
  const tmp = new Float32Array(count);

  for (let i = 0; i < count; i++) {
    const p = i * 4;
    if (src[p + 3] === 0) {
      gray[i] = 255; // 透明处当白纸，不参与画线
      inv[i] = 0;
      continue;
    }
    const g = src[p] * 0.299 + src[p + 1] * 0.587 + src[p + 2] * 0.114;
    gray[i] = g;
    inv[i] = 255 - g;
  }

  blurGray(inv, tmp, w, h, o.radius);

  const k = o.strength / 100;
  const boost = o.detail;
  let darkSum = 0;

  for (let i = 0; i < count; i++) {
    const p = i * 4;
    if (src[p + 3] === 0) continue;

    // 颜色减淡：灰度 / (1 − 反相模糊 / 255)。
    // 注意 255 − blur(反相) 恒等于 blur(灰度)，所以这式子实际是「本像素灰度 ÷ 邻域平均灰度」：
    // 平坦处一比一 → 255（白纸），比周围暗的像素比值小于 1 → 深色（铅笔线）。
    // 分母夹到 1 是为了让「整片纯黑」收敛到 0 而不是 0/0 —— 纯黑处分子也是 0，结果自然是黑。
    const den = Math.max(1, 255 - inv[i]);
    const dodge = Math.min(255, (gray[i] * 255) / den);

    // detail 把"离白多远"再拉一遍：大于 1 更浓，小于 1 更淡
    let tone = 255 - (255 - dodge) * boost;
    tone = tone < 0 ? 0 : tone > 255 ? 255 : tone;
    darkSum += tone;

    if (o.color) {
      // 线条保留原色：背景（tone=255）推到白，线条（tone 小）回到原色
      const keep = (255 - tone) / 255;
      for (let c = 0; c < 3; c++) {
        const v = 255 - (255 - src[p + c]) * keep;
        data[p + c] = clampByte(src[p + c] + (v - src[p + c]) * k);
      }
    } else {
      data[p] = clampByte(src[p] + (tone - src[p]) * k);
      data[p + 1] = clampByte(src[p + 1] + (tone - src[p + 1]) * k);
      data[p + 2] = clampByte(src[p + 2] + (tone - src[p + 2]) * k);
    }
  }

  out.touched = true;
  out.meanDark = darkSum / count;
  return out;
}
