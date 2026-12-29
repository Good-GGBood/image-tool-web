// 明度蒙版：按「像素自己的亮度落在哪一档」选区，只改这一档。
//
// 和径向滤镜、渐变减光不一样：那两个按「画在哪里」选，这个按「有多亮」选。
// 和阴影高光也不一样：那个的三段边界是写死的，这里的区间中心、宽度、羽化都能挪。
// 零 DOM：只吃数字和数组。

export const DEFAULT = {
  amount: 0,
  center: 50,
  width: 30,
  feather: 40,
  invert: 0,
  exposure: 0,
  contrast: 0,
  saturation: 0,
  warmth: 0,
};

export const MIN_CENTER = 0;
export const MAX_CENTER = 100;
export const MIN_WIDTH = 2;
export const MAX_WIDTH = 100;
export const MIN_FEATHER = 0;
export const MAX_FEATHER = 100;

// 四个调整的力度上限：和径向滤镜同一套量级，同一个数字在两个面板里看起来一样强
export const EXPOSURE_GAIN = 1.2;
export const CONTRAST_SPAN = 0.8;
export const SATURATION_SPAN = 1;
export const WARMTH_SPAN = 0.22;

// 羽化按亮度单位算：满羽化 = 64 级（约四分之一动态范围），够软但不至于糊掉整幅
const FEATHER_SPAN = 64;

export const PRESETS = [
  { key: "none", label: "不动", rest: {} },
  { key: "sky", label: "压天空", rest: { center: 82, width: 26, feather: 30, exposure: -32, saturation: 8 } },
  { key: "mid", label: "提中间调", rest: { center: 50, width: 40, feather: 45, exposure: 22, contrast: 14 } },
  { key: "shadow", label: "抬暗部", rest: { center: 16, width: 28, feather: 40, exposure: 30, saturation: -10 } },
  { key: "warm", label: "暖高光", rest: { center: 76, width: 34, feather: 40, warmth: 45, saturation: 6 } },
];

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function num(v, fallback) {
  // Number(null) 是 0、Number("") 也是 0：缺字段必须回落，否则「没给」会变成「给了 0」
  if (v === null || v === undefined || v === "") return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

export function normalize(opts) {
  const src = opts ?? {};
  return {
    amount: clamp(num(src.amount, DEFAULT.amount), 0, 100),
    center: clamp(num(src.center, DEFAULT.center), MIN_CENTER, MAX_CENTER),
    width: clamp(num(src.width, DEFAULT.width), MIN_WIDTH, MAX_WIDTH),
    feather: clamp(num(src.feather, DEFAULT.feather), MIN_FEATHER, MAX_FEATHER),
    invert: num(src.invert, 0) ? 1 : 0,
    exposure: clamp(num(src.exposure, 0), -100, 100),
    contrast: clamp(num(src.contrast, 0), -100, 100),
    saturation: clamp(num(src.saturation, 0), -100, 100),
    warmth: clamp(num(src.warmth, 0), -100, 100),
  };
}

export function isIdentity(opts) {
  const o = normalize(opts);
  if (o.amount <= 0.5) return true;
  return o.exposure === 0 && o.contrast === 0 && o.saturation === 0 && o.warmth === 0;
}

// 参数模板本身不启用效果；在面板主动点选时才应用强度。
export function presetOf(key, amount = 0) {
  const hit = PRESETS.find((p) => p.key === key);
  if (!hit || hit.key === "none") return { ...DEFAULT };
  return normalize({ ...DEFAULT, ...hit.rest, amount });
}

/**
 * 亮度 0–255 落在区间里就有权重。区间中心、半宽、羽化全按亮度算：
 * `center` 与 `width` 是 0–100 的百分比，乘 255 换成实际的级数。
 */
export function bandOf(opts) {
  const o = normalize(opts);
  const center = (o.center / 100) * 255;
  const half = Math.max(0.5, ((o.width / 100) * 255) / 2);
  const soft = (o.feather / 100) * FEATHER_SPAN;
  return { center, half, soft };
}

/**
 * 单个亮度值的权重。0 在区间外、1 在区间心。
 *
 * 硬边（羽化 0）必须先判「在外面」再判「在里面」：反过来的话 `d <= 0` 之外
 * 一律走除零，`d/0` 得 Infinity 再夹成 1，整幅都会被选中 —— 半径类参数在
 * 羽化 0 时都会踩这个坑，径向滤镜的圆圈消失就是这么来的。
 */
export function weightAt(luma, opts) {
  const o = normalize(opts);
  const { center, half, soft } = bandOf(o);
  const d = Math.abs(clamp(luma, 0, 255) - center) - half;
  let w;
  if (d <= 0) w = 1;
  else if (soft < 1e-9) w = 0;
  else if (d >= soft) w = 0;
  else {
    const t = d / soft;
    w = 1 - t * t * (3 - 2 * t);
  }
  return o.invert ? 1 - w : w;
}

/**
 * @param {Uint8ClampedArray} data RGBA
 * @returns {{touched:number, coverage:number, meanWeight:number}}
 *   coverage 是被选中（权重过半）的像素比例，meanWeight 是全图平均权重
 */
export function luminosityMask(data, width, height, opts) {
  const w = Math.max(1, Math.floor(width));
  const h = Math.max(1, Math.floor(height));
  const o = normalize(opts);
  // 尺寸和像素数组对不上就直接交白卷：不然会在 undefined 上算出一堆 NaN，
  // 再把 touched 数成 1，看起来像「改过」。
  if (!data || data.length < w * h * 4) return { touched: 0, coverage: 0, meanWeight: 0 };
  if (isIdentity(o)) return { touched: 0, coverage: 0, meanWeight: 0 };

  const amount = o.amount / 100;
  const exposure = Math.pow(2, (o.exposure / 100) * EXPOSURE_GAIN);
  const cK = 1 + (o.contrast / 100) * CONTRAST_SPAN;
  const sK = 1 + (o.saturation / 100) * SATURATION_SPAN;
  const wK = (o.warmth / 100) * WARMTH_SPAN;
  const flat = o.exposure === 0 && o.contrast === 0 && o.saturation === 0 && o.warmth === 0;
  const total = w * h;
  let touched = 0;
  let picked = 0;
  let sum = 0;

  for (let y = 0; y < h; y++) {
    const row = y * w * 4;
    for (let x = 0; x < w; x++) {
      const p = row + x * 4;
      if (data[p + 3] === 0) continue;
      const r0 = data[p];
      const g0 = data[p + 1];
      const b0 = data[p + 2];
      const y0 = 0.299 * r0 + 0.587 * g0 + 0.114 * b0;
      const wgt = weightAt(y0, o);
      sum += wgt;
      if (wgt > 0.5) picked++;
      if (flat) continue;
      const k = wgt * amount;
      if (k < 1 / 512) continue;

      let r = r0;
      let g = g0;
      let b = b0;
      if (o.exposure !== 0) {
        const e = 1 + (exposure - 1) * k;
        r *= e;
        g *= e;
        b *= e;
      }
      if (o.contrast !== 0) {
        const c = 1 + (cK - 1) * k;
        r = 128 + (r - 128) * c;
        g = 128 + (g - 128) * c;
        b = 128 + (b - 128) * c;
      }
      if (o.saturation !== 0) {
        const l = 0.299 * r + 0.587 * g + 0.114 * b;
        const s = 1 + (sK - 1) * k;
        r = l + (r - l) * s;
        g = l + (g - l) * s;
        b = l + (b - l) * s;
      }
      if (o.warmth !== 0) {
        // 冷暖只推红蓝两端，绿一个数不动 —— 绿一动整片就往黄绿跑
        const ww = 1 + wK * k;
        r *= ww;
        b *= 1 / ww;
      }
      const nr = r < 0 ? 0 : r > 255 ? 255 : r;
      const ng = g < 0 ? 0 : g > 255 ? 255 : g;
      const nb = b < 0 ? 0 : b > 255 ? 255 : b;
      if (nr === r0 && ng === g0 && nb === b0) continue;
      touched++;
      data[p] = nr;
      data[p + 1] = ng;
      data[p + 2] = nb;
    }
  }
  return { touched, coverage: total ? picked / total : 0, meanWeight: total ? sum / total : 0 };
}
