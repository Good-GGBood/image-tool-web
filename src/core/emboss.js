// 浮雕 / 压印：把画面的明暗变化当成斜面，按一个方向的光照出高光与阴影。
//
// 与「贴纸描边」的区别：描边是沿着轮廓画一圈线，这里不画线 —— 是把整幅压成一块浅浮雕，
// 原来亮的地方凸、暗的地方凹，光从左上来就在斜面上留一道亮边、反方向留一道暗边。
//
// 做法只有三步：取亮度 → 按「柔化」糊一下 → 沿光照方向前后各取一次亮度做差。
// 差值就是斜面坡度，乘上强度直接加回画面上。没有卷积核，也不用求法线。

export const DEFAULT = { depth: 0, angle: 135, softness: 30, keep: 0 };

/**
 * 柔化满档糊到短边的这个比例（2%）。
 * 原来取 0.6%：短边 300 的图上满档也只挪 3 像素、糊半径 2，滑杆几乎没反应，
 * 用户会以为这个控件坏了。2% 时 300px 满档挪 7 像素、糊半径 5，看得出斜面变宽。
 */
export const SOFT_RATIO = 0.02;

/** 前后取样的最大距离（像素）。柔化很强时也只是把斜面拉宽，不该无限拉。 */
export const MAX_OFFSET = 24;

/** 差值乘这个系数再乘强度，满强度时一条硬边能到 ±230，差不多从黑翻到白。 */
const GAIN = 0.92;

export const PRESETS = [
  { key: "none", label: "不浮雕", depth: 0, angle: 135, softness: 30, keep: 0 },
  { key: "subtle", label: "轻微凸起", depth: 26, angle: 135, softness: 48, keep: 0 },
  { key: "relief", label: "浮雕", depth: 62, angle: 135, softness: 26, keep: 0 },
  { key: "carve", label: "压印", depth: 74, angle: 315, softness: 18, keep: 0 },
  { key: "color", label: "彩色浮雕", depth: 52, angle: 160, softness: 34, keep: 100 },
];

export function presetOf(key) {
  return PRESETS.find((p) => p.key === key) ?? null;
}

function num(v, fallback) {
  if (v === null || v === undefined || v === "") return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function clampInt(v, lo, hi) {
  return Math.max(lo, Math.min(hi, Math.round(v)));
}

export function normalize(opts) {
  const o = opts ?? {};
  return {
    depth: clampInt(num(o.depth, DEFAULT.depth), 0, 100),
    // 角度是环形的：−30° 就是 330°，不夹到 0
    angle: ((clampInt(num(o.angle, DEFAULT.angle), -3600, 3600) % 360) + 360) % 360,
    softness: clampInt(num(o.softness, DEFAULT.softness), 0, 100),
    keep: clampInt(num(o.keep, DEFAULT.keep), 0, 100),
  };
}

/** 只有强度是开关：柔化与角度调了但强度是 0，画面一动不动。 */
export function isIdentity(opts) {
  if (!opts) return true;
  return !(num(opts.depth, DEFAULT.depth) > 0);
}

/** 前后取样距离：按短边折算，所以同一组参数在长图和方图上凸起一样宽。 */
export function offsetOf(softness, width, height) {
  const short = Math.min(width, height);
  const want = 1 + (num(softness, DEFAULT.softness) / 100) * short * SOFT_RATIO;
  return Math.max(1, Math.min(MAX_OFFSET, Math.round(want)));
}

/** 一维滑动和的盒式糊，用于柔化亮度。边界夹取，不补零（补零会在图边留一圈假凸起）。 */
function blurPlane(src, width, height, radius) {
  if (radius < 1) return src;
  const tmp = new Float32Array(src.length);
  const dst = new Float32Array(src.length);
  const span = radius * 2 + 1;
  for (let y = 0; y < height; y++) {
    const row = y * width;
    let sum = 0;
    for (let k = -radius; k <= radius; k++) sum += src[row + Math.max(0, Math.min(width - 1, k))];
    for (let x = 0; x < width; x++) {
      tmp[row + x] = sum / span;
      const out = row + Math.max(0, x - radius);
      const inn = row + Math.min(width - 1, x + radius + 1);
      sum += src[inn] - src[out];
    }
  }
  for (let x = 0; x < width; x++) {
    let sum = 0;
    for (let k = -radius; k <= radius; k++) sum += tmp[Math.max(0, Math.min(height - 1, k)) * width + x];
    for (let y = 0; y < height; y++) {
      dst[y * width + x] = sum / span;
      const out = Math.max(0, y - radius) * width + x;
      const inn = Math.min(height - 1, y + radius + 1) * width + x;
      sum += tmp[inn] - tmp[out];
    }
  }
  return dst;
}

/**
 * @param {Uint8ClampedArray} data
 * @param {number} width
 * @param {number} height
 * @param {object} opts  { depth, angle, softness, keep }
 * @returns {{touched:boolean, offset:number}}
 */
export function emboss(data, width, height, opts) {
  if (isIdentity(opts) || width < 1 || height < 1) return { touched: false, offset: 0 };
  const o = normalize(opts);
  if (o.depth <= 0) return { touched: false, offset: 0 };

  const n = width * height;
  const luma = new Float32Array(n);
  for (let i = 0, p = 0; i < n; i++, p += 4) {
    luma[i] = data[p] * 0.299 + data[p + 1] * 0.587 + data[p + 2] * 0.114;
  }

  const off = offsetOf(o.softness, width, height);
  const blurR = Math.max(0, Math.round(off * 0.75));
  const sm = blurPlane(luma, width, height, blurR);

  const rad = (o.angle * Math.PI) / 180;
  const sx = Math.round(Math.cos(rad) * off);
  const sy = Math.round(Math.sin(rad) * off);
  if (sx === 0 && sy === 0) return { touched: false, offset: off };

  const k = (o.depth / 100) * GAIN;
  // keep = 0 时底下是中性灰（纯浮雕）；keep = 100 时底下是原色，只在斜面上压一层明暗。
  const keepK = o.keep / 100;
  let touched = false;

  for (let y = 0; y < height; y++) {
    const yA = Math.max(0, Math.min(height - 1, y + sy));
    const yB = Math.max(0, Math.min(height - 1, y - sy));
    for (let x = 0; x < width; x++) {
      const p = (y * width + x) * 4;
      if (data[p + 3] === 0) continue;
      const xA = Math.max(0, Math.min(width - 1, x + sx));
      const xB = Math.max(0, Math.min(width - 1, x - sx));
      const shade = (sm[yA * width + xA] - sm[yB * width + xB]) * k;
      const br = 128 + (data[p] - 128) * keepK;
      const bg = 128 + (data[p + 1] - 128) * keepK;
      const bb = 128 + (data[p + 2] - 128) * keepK;
      const nr = Math.round(br + shade);
      const ng = Math.round(bg + shade);
      const nb = Math.round(bb + shade);
      const orr = data[p];
      const org = data[p + 1];
      const orb = data[p + 2];
      const rr = nr < 0 ? 0 : nr > 255 ? 255 : nr;
      const gg = ng < 0 ? 0 : ng > 255 ? 255 : ng;
      const rb = nb < 0 ? 0 : nb > 255 ? 255 : nb;
      if (rr !== orr || gg !== org || rb !== orb) {
        touched = true;
        data[p] = rr;
        data[p + 1] = gg;
        data[p + 2] = rb;
      }
    }
  }

  return { touched, offset: off };
}
