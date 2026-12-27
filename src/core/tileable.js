/**
 * 无缝平铺：把一张图变成左右上下都能接上的贴图。
 *
 * 为什么用「镜像掺一半」而不是「错位半幅再修」：
 * 错位法要人手动糊接缝，糊完接缝是虚的，缩小看还行，放大看一圈软；镜像法有确定结果和确定代价：
 * 只在两边各留一条过渡带，带内把像素按距离往镜像像素上掺，掺到边界时两边掺的是同一对像素，
 * 所以边界必然相等。代价是过渡带里会有一点对称感，窄带能压到几乎看不见。
 *
 * 掺的权重要在边界处正好是 0.5：左边界掺 0.5 得 (a0 + a1)/2，右边界也掺 0.5 得 (a1 + a0)/2，
 * 两边同一个值，接缝就不存在了。这是这个算法唯一必须记住的一点。
 */

/** 默认不生效：强度 0。选中预设或手动拖滑杆才动手，免得一进面板图就变了。 */
export const DEFAULT = { band: 18, strength: 0 };

/** 过渡带宽度的上限（占短边百分比）。再宽整个画面都在掺，图会糊。 */
export const MAX_BAND = 45;

/** 单边过渡带最少留几个像素。太窄会让边界之外的台阶变成一条硬线。 */
const MIN_BAND_PX = 2;

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function num(v, fallback) {
  if (v === null || v === undefined || v === "") return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

export function normalize(opts = {}) {
  const o = opts ?? {};
  return {
    band: clamp(num(o.band, DEFAULT.band), 0, MAX_BAND),
    strength: clamp(num(o.strength, DEFAULT.strength), 0, 100),
  };
}

/** 强度是 0 或者不带宽度，就什么都不用做。 */
export function isIdentity(opts) {
  const o = opts ?? {};
  const s = num(o.strength, DEFAULT.strength);
  const b = num(o.band, DEFAULT.band);
  return !(s > 0.5) || !(b > 0.5);
}

/** 过渡带实际占几个像素：按短边算，横图竖图观感一致。 */
export function bandPx(width, height, opts) {
  const o = normalize(opts);
  const short = Math.min(width, height);
  return Math.round(clamp((o.band / 100) * short, MIN_BAND_PX, short * 0.49));
}

/** 接缝有多明显：左边一列和右边一列、上面一行和下面一行的平均差。 */
export function seamScore(data, width, height) {
  if (!(width > 1) || !(height > 1) || data.length < width * height * 4) return 0;
  let hSum = 0;
  let vSum = 0;
  for (let y = 0; y < height; y++) {
    const l = (y * width) * 4;
    const r = (y * width + width - 1) * 4;
    for (let c = 0; c < 3; c++) hSum += Math.abs(data[l + c] - data[r + c]);
  }
  for (let x = 0; x < width; x++) {
    const t = x * 4;
    const b = ((height - 1) * width + x) * 4;
    for (let c = 0; c < 3; c++) vSum += Math.abs(data[t + c] - data[b + c]);
  }
  return (hSum / (height * 3) + vSum / (width * 3)) / 2;
}

/** 沿一条轴把两侧往镜像像素上掺。horizontal 为真时处理左右边。 */
function blendAxis(src, dst, width, height, px, k, horizontal) {
  const span = horizontal ? width : height;
  if (span < 3) {
    dst.set(src);
    return;
  }
  const limit = Math.min(px, (span - 1) / 2);
  for (let i = 0; i < span; i++) {
    // 离两端越近掺得越多，边界处正好 0.5，两端掺的是同一对像素
    const edge = i < limit ? limit - i : i > span - 1 - limit ? i - (span - 1 - limit) : 0;
    const t = edge > 0 ? (edge / (2 * limit)) * k : 0;
    if (t <= 0) {
      if (horizontal) {
        for (let y = 0; y < height; y++) {
          const p = (y * width + i) * 4;
          const q = (y * width + i) * 4;
          dst[q] = src[p];
          dst[q + 1] = src[p + 1];
          dst[q + 2] = src[p + 2];
          dst[q + 3] = src[p + 3];
        }
      } else {
        for (let x = 0; x < width; x++) {
          const p = (i * width + x) * 4;
          dst[p] = src[p];
          dst[p + 1] = src[p + 1];
          dst[p + 2] = src[p + 2];
          dst[p + 3] = src[p + 3];
        }
      }
      continue;
    }
    const mirror = span - 1 - i;
    if (horizontal) {
      for (let y = 0; y < height; y++) {
        const p = (y * width + i) * 4;
        const m = (y * width + mirror) * 4;
        const q = (y * width + i) * 4;
        for (let c = 0; c < 3; c++) dst[q + c] = src[p + c] + (src[m + c] - src[p + c]) * t;
        dst[q + 3] = src[p + 3];
      }
    } else {
      for (let x = 0; x < width; x++) {
        const p = (i * width + x) * 4;
        const m = (mirror * width + x) * 4;
        for (let c = 0; c < 3; c++) dst[p + c] = src[p + c] + (src[m + c] - src[p + c]) * t;
        dst[p + 3] = src[p + 3];
      }
    }
  }
}

/**
 * @param {Uint8ClampedArray} data 直接就地改
 * @returns {{touched:boolean, px:number, seam:number}}
 */
export function tileable(data, width, height, opts) {
  const o = normalize(opts);
  const w = Math.floor(width);
  const h = Math.floor(height);
  if (isIdentity(o) || !(w > 2) || !(h > 2) || data.length < w * h * 4) {
    return { touched: false, px: 0, seam: seamScore(data, w, h) };
  }
  const px = bandPx(w, h, o);
  const k = o.strength / 100;
  const src = new Uint8ClampedArray(data);
  const mid = new Uint8ClampedArray(data.length);
  blendAxis(src, mid, w, h, px, k, true);
  blendAxis(mid, data, w, h, px, k, false);
  return { touched: true, px, seam: seamScore(data, w, h) };
}
