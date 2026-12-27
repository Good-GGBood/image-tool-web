/**
 * 频率分离：把画面拆成「大块的颜色与明暗」和「细节纹理」两层，各自调，再合回去。
 *
 * 专业修图里这套叫频率分离。为什么要拆：磨皮这类操作一糊就把毛孔、发丝一起糊掉，
 * 而真正该动的是大块的东西 —— 一块肤色不均、一片暗影、一片已经偏色的反光。
 * 拆开之后可以把大块抹平、细节一个像素都不动；反过来也能只加细节不动调子。
 *
 * 实现：
 *   low  = blur(原图, r)          —— 「这一带平均是多少」，cutoff 落在 r 这个尺度
 *   wide = blur(low, r × 5)       —— 推到更大的尺度上去，只剩大块起伏
 *   high = 原图 − low             —— 细节层（有正有负）
 *   out  = low + (wide − low) × 平滑 + high × 增益
 *
 * 平滑必须推到「更大的尺度」才有意义：只把 low 换成 blur(low, r) 等于什么都没做，
 * 因为再糊一次的结果与 low 差得太小（实测把一圈色斑只压掉 6%）。要压掉大块起伏，
 * 得让目标尺度比 cutoff 大一个量级，所以 wide 用 5 倍半径。
 *
 * 逐通道算，不算亮度：色斑是各通道各自的事，只按亮度算会把彩色斑和明暗斑混在一起。
 */

export const DEFAULT = { smooth: 0, texture: 0, radius: 25 };

/** 半径按短边换算的比例（radius 100% 时占短边的份额）。 */
export const RADIUS_RATIO = 0.08;

/** 平滑目标的尺度是 cutoff 半径的多少倍。 */
export const SMOOTH_SPAN = 5;

/** 细节增益的最大跨度：texture 100% 时细节放大到 1.4 倍，-100% 时归零。 */
export const TEXTURE_GAIN = 1.4;

export const MAX_RADIUS = 240;

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

function num(v, fallback) {
  if (v === null || v === undefined || v === "") return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

export function normalize(opts) {
  const o = opts ?? {};
  return {
    smooth: clamp(num(o.smooth, DEFAULT.smooth), 0, 100),
    texture: clamp(num(o.texture, DEFAULT.texture), -100, 100),
    radius: clamp(num(o.radius, DEFAULT.radius), 0, 100),
  };
}

export function isIdentity(opts) {
  const o = normalize(opts);
  return !(o.smooth > 0.5) && !(Math.abs(o.texture) > 0.5);
}

/** 半径滑杆 → 像素半径（按短边换算，横竖构图观感一致）。 */
export function radiusOf(radius, width, height) {
  const short = Math.min(Math.max(1, width | 0), Math.max(1, height | 0));
  const r = Math.round(short * RADIUS_RATIO * (clamp(num(radius, DEFAULT.radius), 0, 100) / 100));
  return clamp(r < 1 ? 1 : r, 1, MAX_RADIUS);
}

// 四块复用的浮点缓冲：2000×1500 每块 12MB，每次重建等于每帧白扔 48MB 给 GC。
let PLANE = null;
let LOW = null;
let WIDE = null;
let SCRATCH = null;

function ensureBuffers(n) {
  if (!PLANE || PLANE.length < n) {
    PLANE = new Float32Array(n);
    LOW = new Float32Array(n);
    WIDE = new Float32Array(n);
  }
  if (!SCRATCH || SCRATCH.length < n) SCRATCH = new Float32Array(n);
}

/** 横竖两趟滑动求和，边缘按夹取复制。dst 可与 src 不同。 */
function boxBlur(src, dst, width, height, radius) {
  const n = width * height;
  if (!SCRATCH || SCRATCH.length < n) SCRATCH = new Float32Array(n);
  const tmp = SCRATCH;
  const span = radius * 2 + 1;

  for (let y = 0; y < height; y++) {
    const row = y * width;
    let sum = 0;
    for (let i = -radius; i <= radius; i++) sum += src[row + clamp(i, 0, width - 1)];
    for (let x = 0; x < width; x++) {
      tmp[row + x] = sum / span;
      sum += src[row + Math.min(width - 1, x + radius + 1)] - src[row + Math.max(0, x - radius)];
    }
  }

  for (let x = 0; x < width; x++) {
    let sum = 0;
    for (let i = -radius; i <= radius; i++) sum += tmp[clamp(i, 0, height - 1) * width + x];
    for (let y = 0; y < height; y++) {
      dst[y * width + x] = sum / span;
      sum += tmp[Math.min(height - 1, y + radius + 1) * width + x] - tmp[Math.max(0, y - radius) * width + x];
    }
  }
  return dst;
}

/**
 * @param {Uint8ClampedArray} data
 * @param {number} width
 * @param {number} height
 * @param {{smooth?:number, texture?:number, radius?:number}} opts
 * @returns {{touched:boolean, radius:number, wide:number}}
 */
export function freqsep(data, width, height, opts) {
  const o = normalize(opts);
  if (isIdentity(o) || !(width > 0) || !(height > 0)) return { touched: false, radius: 0, wide: 0 };
  if (data.length < width * height * 4) return { touched: false, radius: 0, wide: 0 };

  const r = radiusOf(o.radius, width, height);
  const wideR = r * SMOOTH_SPAN;
  const n = width * height;
  const s = o.smooth / 100;
  const gain = Math.max(0, 1 + (o.texture / 100) * TEXTURE_GAIN);
  ensureBuffers(n);

  for (let c = 0; c < 3; c++) {
    for (let i = 0; i < n; i++) PLANE[i] = data[i * 4 + c];
    boxBlur(PLANE, LOW, width, height, r);
    if (s > 0) boxBlur(LOW, WIDE, width, height, wideR);
    for (let i = 0; i < n; i++) {
      const p = i * 4;
      if (data[p + 3] === 0) continue;
      const lo = LOW[i];
      const base = s > 0 ? lo + (WIDE[i] - lo) * s : lo;
      data[p + c] = base + (PLANE[i] - lo) * gain;
    }
  }
  return { touched: true, radius: r, wide: s > 0 ? wideR : 0 };
}
