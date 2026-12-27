/**
 * 专色工艺：只把画面里**某一段**换成专色墨 —— 金、银、荧光、局部上光，其余原样不动。
 *
 * 跟已有几项的边界（这是这个功能存在的理由）：
 *   foil          整幅烫金。`foil` 把**整张图**压成金属，是「这张图就是金箔」；
 *                 这里是「这张图上的**某一块**是金箔」，其余还是照片。做 logo 烫金、标题烫银、
 *                 局部 UV 上光，用的都是这一项，不是 fo
 *   separation    查版。它算每块版上的浓度，是给印前看「版上有没有脏点」；
 *                 这里算的是「成品长什么样」，是给客户看的工艺效果图。两者看的不是同一件事。
 *   duotonecurve  双色调。它把**全部像素**映射到暗色↔亮色这条轴上，没有「其余不动」这个概念。
 *   riso          孔版。两种墨、粗网点，整幅风格化。
 *
 * 怎么选「某一块」：两种派系，可以叠加（取并集）
 *   亮度区间 —— 暗部烫金最常见（深色 logo 压金最出效果），高光烫银次之
 *   色相区间 —— 「只把红色那块做成荧光橙」，选色相 340–20、饱和度够的
 *
 * 零 DOM：只吃 RGBA 数组。
 */

/** 专色墨。`metal` 为真时走金属高光计算，否则当普通油墨（平涂 + 轻微明暗）。 */
export const SPOTS = [
  { key: "gold", label: "烫金 871", rgb: [198, 160, 66], metal: true },
  { key: "silver", label: "烫银 877", rgb: [190, 195, 200], metal: true },
  { key: "copper", label: "烫铜 876", rgb: [184, 115, 51], metal: true },
  { key: "rosegold", label: "玫瑰金", rgb: [221, 158, 138], metal: true },
  { key: "hologram", label: "镭射", rgb: [180, 190, 230], metal: true },
  { key: "fluorpink", label: "荧光粉 806", rgb: [255, 72, 176], metal: false },
  { key: "fluororange", label: "荧光橙 811", rgb: [255, 108, 20], metal: false },
  { key: "fluorgreen", label: "荧光绿 802", rgb: [57, 255, 20], metal: false },
  { key: "matteblack", label: "哑黑", rgb: [26, 26, 28], metal: false },
  { key: "varnish", label: "局部 UV 上光", rgb: [255, 255, 255], metal: false },
];

/** 选哪一块。`lum` = 按亮度区间，`hue` = 按色相区间，`both` = 两者都满足。 */
export const RANGES = [
  { key: "lum", label: "按明暗" },
  { key: "hue", label: "按颜色" },
  { key: "both", label: "明暗和颜色都符合" },
];

export const DEFAULT = {
  amount: 0, // 0 = 关掉。这个对象会进工作区初始状态，写非零等于每张图都被上工艺
  spot: "gold",
  range: "lum",
  lumFrom: 0, // 亮度区间，0–100（相对 255）
  lumTo: 32, // 默认压暗部 —— 深色 logo 烫金最常用
  hueFrom: 340, // 色相区间，0–360，可以跨 0
  hueTo: 20,
  satMin: 25, // 色相选取要求的最低饱和度，避免把灰色也选进来
  smooth: 4, // 边缘羽化，像素。硬边会让专色看起来像贴纸
  ink: 100, // 上墨浓度，%
  gloss: 65, // 金属光泽强度（只对 metal 专色有效）
  angle: 135, // 反光方向
  grain: 35, // 金属表面颗粒 / 拉丝
  seed: 7,
};

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const num = (v, fallback) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
};

export function spotOf(key) {
  return SPOTS.find((s) => s.key === key) ?? SPOTS[0];
}

export function normalize(opts) {
  const o = opts ?? {};
  const spot = SPOTS.some((s) => s.key === o.spot) ? o.spot : DEFAULT.spot;
  const range = RANGES.some((r) => r.key === o.range) ? o.range : DEFAULT.range;
  // 区间反了就换回来，否则一个像素都选不中
  const lf = clamp(num(o.lumFrom, DEFAULT.lumFrom), 0, 100);
  const lt = clamp(num(o.lumTo, DEFAULT.lumTo), 0, 100);
  return {
    amount: clamp(num(o.amount, DEFAULT.amount), 0, 100),
    spot,
    range,
    lumFrom: Math.min(lf, lt),
    lumTo: Math.max(lf, lt),
    hueFrom: clamp(num(o.hueFrom, DEFAULT.hueFrom), 0, 360),
    hueTo: clamp(num(o.hueTo, DEFAULT.hueTo), 0, 360),
    satMin: clamp(num(o.satMin, DEFAULT.satMin), 0, 100),
    smooth: clamp(num(o.smooth, DEFAULT.smooth), 0, 40),
    ink: clamp(num(o.ink, DEFAULT.ink), 0, 100),
    gloss: clamp(num(o.gloss, DEFAULT.gloss), 0, 100),
    angle: clamp(num(o.angle, DEFAULT.angle), 0, 360),
    grain: clamp(num(o.grain, DEFAULT.grain), 0, 100),
    seed: Math.round(num(o.seed, DEFAULT.seed)),
  };
}

export function isIdentity(opts) {
  return normalize(opts).amount === 0;
}

/** RGB → 色相（0–360）与饱和度（0–1）。用 HSV 的 S，不用 HSL —— 它对「够不够艳」更直观。 */
export function hueSat(r, g, b) {
  const max = r > g ? (r > b ? r : b) : g > b ? g : b;
  const min = r < g ? (r < b ? r : b) : g < b ? g : b;
  const d = max - min;
  const s = max === 0 ? 0 : d / max;
  if (d === 0) return { h: 0, s: 0 };
  let h;
  if (max === r) h = ((g - b) / d) % 6;
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  h *= 60;
  if (h < 0) h += 360;
  return { h, s };
}

/** 色相是否落在 [from, to] 里。区间可以跨 0（比如 340 → 20）。 */
export function hueIn(h, from, to) {
  if (from <= to) return h >= from && h <= to;
  return h >= from || h <= to;
}

/**
 * 算出每个像素的「选中程度」0–1。1 = 完全是专色，0 = 原样。
 * 羽化靠把区间边界往外放宽 `smooth` 个亮度单位 / 度，中间线性过渡。
 */
export function weightMap(data, width, height, opts) {
  const o = normalize(opts);
  const n = Math.max(0, width * height);
  const w = new Float32Array(n);
  if (n === 0) return w;
  const useLum = o.range === "lum" || o.range === "both";
  const useHue = o.range === "hue" || o.range === "both";
  // 羽化半径：亮度按 0–100 的单位放宽，色相按度放宽
  const feather = o.smooth;
  const lumLo = o.lumFrom * 2.55;
  const lumHi = o.lumTo * 2.55;
  const lumF = feather * 2.55;

  for (let i = 0; i < n; i++) {
    const j = i * 4;
    // 全透明像素不上工艺
    if (data[j + 3] === 0) continue;
    const r = data[j];
    const g = data[j + 1];
    const b = data[j + 2];
    let k = 1;
    if (useLum) {
      const lum = (r * 299 + g * 587 + b * 114) / 1000;
      k *= band(lum, lumLo, lumHi, lumF);
    }
    if (useHue) {
      const { h, s } = hueSat(r, g, b);
      // 饱和度不到就不算这个色 —— 灰色没有色相，硬按色相选会把整片灰也卷进来
      const satOk = s * 100 >= o.satMin ? 1 : s * 100 >= Math.max(0, o.satMin - feather) ? (s * 100 - (o.satMin - feather)) / Math.max(1e-6, feather) : 0;
      if (satOk <= 0) {
        k = 0;
      } else {
        k *= satOk * bandHue(h, o.hueFrom, o.hueTo, feather);
      }
    }
    w[i] = k > 0 ? Math.min(1, k) : 0;
  }
  return w;
}

/** 落在 [lo, hi] 里为 1；往外 f 个单位内线性降到 0。 */
function band(v, lo, hi, f) {
  if (f <= 0) return v >= lo && v <= hi ? 1 : 0;
  if (v >= lo && v <= hi) return 1;
  if (v < lo) return v <= lo - f ? 0 : (v - (lo - f)) / f;
  return v >= hi + f ? 0 : ((hi + f) - v) / f;
}

/** 色相区间，同样带羽化。跨 0 的区间靠把 h 平移后再比。 */
function bandHue(h, from, to, f) {
  if (f <= 0) return hueIn(h, from, to) ? 1 : 0;
  // 用角度距离算，最省事也不会在跨界处出错
  const dist = hueDist(h, from, to);
  if (dist === 0) return 1;
  return dist >= f ? 0 : 1 - dist / f;
}

/** h 到区间 [from,to] 的最短色相距离（度）；在区间内为 0。 */
export function hueDist(h, from, to) {
  if (hueIn(h, from, to)) return 0;
  const d1 = angDiff(h, from);
  const d2 = angDiff(h, to);
  return Math.min(d1, d2);
}

function angDiff(a, b) {
  let d = Math.abs(a - b) % 360;
  return d > 180 ? 360 - d : d;
}

/**
 * 便宜的确定性噪声：同一个 seed 每次都一样，测试才能写死。
 *
 * 全程用 Math.imul 做 32 位乘法 —— 直接写 `x * 374761393` 会超出安全整数范围，
 * 低位被浮点舍掉，噪声就不够乱了（而且不同 seed 会撞成同一串）。
 */
function noise(x, y, seed) {
  let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263) ^ Math.imul(seed | 0, 2246822519);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/**
 * 上工艺。返回新的数组，不动传入的 data。
 *
 * 金属专色的算法：把被选中的像素先压成「专色墨的灰度版」（用专色自身的亮度），
 * 再按光泽方向加一道反光带，最后叠原图的明暗起伏 —— 这样金属上有形，不是一块死色。
 */
export function applySpot(data, width, height, opts, weights) {
  const o = normalize(opts);
  const n = Math.max(0, width * height);
  const out = new Uint8ClampedArray(data.length);
  out.set(data);
  if (n === 0 || o.amount === 0) return out;

  const w = weights ?? weightMap(data, width, height, o);
  const spot = spotOf(o.spot);
  const [sr, sg, sb] = spot.rgb;
  const global = o.amount / 100;
  const ink = o.ink / 100;
  const gloss = spot.metal ? o.gloss / 100 : 0;
  const grain = spot.metal ? o.grain / 100 : 0;
  // 反光方向
  const rad = (o.angle * Math.PI) / 180;
  const dx = Math.cos(rad);
  const dy = Math.sin(rad);
  // 归一化坐标跨度的倒数，用来把 (x,y) 投到反光方向上
  const spanX = Math.max(1, width - 1);
  const spanY = Math.max(1, height - 1);

  for (let i = 0; i < n; i++) {
    const k = w[i] * global;
    if (k <= 0) continue;
    const j = i * 4;
    const r = data[j];
    const g = data[j + 1];
    const b = data[j + 2];
    const lum = (r * 299 + g * 587 + b * 114) / 1000;

    // 专色墨的色调：以专色自身亮度为基准，跟着原图明暗走，但幅度压过 ——
    // 完全跟着走就成了「染色的照片」，完全不跟就成了一块平涂，都不像真印上去的。
    const base = lum / 255;
    const shade = 0.35 + base * 0.9;
    let R = sr * shade;
    let G = sg * shade;
    let B = sb * shade;

    if (gloss > 0) {
      // 反光带：沿 angle 方向的投影，取一条窄带；带的中心随图的宽高走对角线
      const x = i % width;
      const y = (i / width) | 0;
      const t = (x / spanX) * dx + (y / spanY) * dy;
      // t 落在 0–1.41，映射到 0–1 后取一条 band
      const u = t / (Math.abs(dx) + Math.abs(dy) || 1);
      const bandPos = 1 - Math.abs(u - 0.42) / 0.42; // 带心在 0.42 处
      const sheen = bandPos > 0 ? Math.pow(bandPos, 3) : 0;
      const gain = gloss * sheen * 0.55;
      R += (255 - R) * gain;
      G += (255 - G) * gain;
      B += (255 - B) * gain;

      // 颗粒：金属表面不平，微观上到处有细小的明暗
      if (grain > 0) {
        const nz = noise(x, y, o.seed) - 0.5;
        const amt = nz * grain * 34;
        R += amt;
        G += amt;
        B += amt;
      }
    }

    // 墨量：上墨不足时露出更多原色，像印薄了
    const tr = R * ink;
    const tg = G * ink;
    const tb = B * ink;

    out[j] = r + (tr - r) * k;
    out[j + 1] = g + (tg - g) * k;
    out[j + 2] = b + (tb - b) * k;
  }
  return out;
}

/** 选中了多少。面板显示「这块占 12.3%」，也用来判断是不是一个都没选中。 */
export function coverage(weights) {
  if (!weights || !weights.length) return 0;
  let sum = 0;
  for (let i = 0; i < weights.length; i++) sum += weights[i];
  return sum / weights.length;
}

/** 一次做完。 */
export function spotFinish(data, width, height, opts) {
  const o = normalize(opts);
  const w = weightMap(data, width, height, o);
  return { data: applySpot(data, width, height, o, w), weights: w, cover: coverage(w) };
}

/** 给面板一句话用的。 */
export function describe(opts) {
  const o = normalize(opts);
  const spot = spotOf(o.spot);
  if (o.amount === 0) return "还没上工艺 —— 整张图保持原样";
  const where =
    o.range === "lum"
      ? `亮度 ${o.lumFrom}–${o.lumTo}`
      : o.range === "hue"
        ? `色相 ${o.hueFrom}°–${o.hueTo}°`
        : `亮度 ${o.lumFrom}–${o.lumTo} 且色相 ${o.hueFrom}°–${o.hueTo}°`;
  return `${spot.label}，${where}，强度 ${o.amount}%`;
}
