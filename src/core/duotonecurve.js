// 双色调曲线：把画面压进「一个暗色 ↔ 一个亮色」这条轴，但**不是线性映射** ——
// 中间调可以偏向暗色、也可以偏向亮色，对比可以从平到硬。
//
// 跟已有四项的边界（这是这个功能存在的理由）：
// - 渐变映射（gradient）是一张任意色标表，中间调的颜色由表决定，你没法「让中间调偏暗」
//   而不改表；它的控制量是色标在表里的位置，不是明暗的分配。
// - 分色调（toning）只在原有颜色上叠偏色，明暗结构和饱和度都还在 —— 它不压成两个色。
// - 索引色（indexed）降低颜色数量但保留原本的色相分布，不是两色之间的连续色阶。
// - 去色（mono）+ 渐变映射能做出双色的**结果**，但做不出「同一对锚色、四种调子」：
//   双色调曲线的控制量是那条亮度重分配曲线，这是前者没有的自由度。
//
// 数学模型借自 npm 包 `duotone` 0.1.0 的 `shapeLuminance`（MIT，Copyright (c) mosa-platform）：
//   midpoint: L = L ^ (log(0.5) / log(mid))
//   contrast: smooth = L*L*(3-2L);  L = L + (smooth - L) * contrast
// 两条都是标准参数化，照搬。不照搬的是它的 OKLCH 插值分支（需要一整套 OKLab 转换）
// 和 SVG 滤镜输出（我们跑在像素数组上）。

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const num = (v, fallback) => (Number.isFinite(v) ? v : fallback);

// sRGB 传输函数的逆：0–255 → 线性光。亮度必须在线性光下算，
// 否则中间调会整体偏亮（sRGB 的 gamma 约 2.2）。
const LIN = new Float32Array(256);
for (let i = 0; i < 256; i++) {
  const c = i / 255;
  LIN[i] = c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

// 线性光 → sRGB 字节，预计算 4097 项查找表。逐像素只查表，不做幂运算。
const SRGB = new Uint8Array(4097);
for (let i = 0; i <= 4096; i++) {
  const l = i / 4096;
  const s = l <= 0.0031308 ? l * 12.92 : 1.055 * l ** (1 / 2.4) - 0.055;
  SRGB[i] = Math.round(clamp01(s) * 255);
}

// 六组预置。**同一对锚色，曲线不同就出完全不同的调子** —— 这是这个功能的核心。
export const PRESETS = [
  ["classic", "经典", "#1b1033", "#f4c95d", 50, 0],
  ["noir", "冷黑金", "#0d1520", "#e8c97a", 42, 35],
  ["dust", "灰尘", "#3a2f28", "#cbb79a", 58, -35],
  ["mint", "薄荷", "#0f2a24", "#a8e6c8", 50, 10],
  ["ember", "余烬", "#2a0b08", "#ff9c4a", 38, 50],
  ["fog", "雾", "#232a33", "#dfe6ee", 62, -60],
];

export const DEFAULT = {
  // amount 0 表示不动：这个对象会进工作区初始状态，写非零等于每张图都被压成双色
  amount: 0, // 强度
  preset: "classic",
  shadow: "#1b1033", // 暗部锚色
  highlight: "#f4c95d", // 亮部锚色
  mid: 50, // 中间调落在哪：<50 偏暗，>50 偏亮（duotone 的 midpoint）
  contrast: 0, // 对比：负值压平，正值加硬（duotone 的 contrast，-100..100）
  invert: 0, // 反转明暗
  keep: 0, // 保留原图色相的多少（0 = 纯双色，100 = 只压明暗不改色）
};

export function parseHex(input) {
  const raw = typeof input === "string" ? input.trim() : "";
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(raw);
  if (!m) return null;
  const h = m[1].length === 3 ? m[1].replace(/./g, (c) => c + c) : m[1];
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}

export function formatHex(rgb) {
  const to = (v) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, "0");
  return `#${to(rgb[0])}${to(rgb[1])}${to(rgb[2])}`;
}

export function presetOf(key) {
  const hit = PRESETS.find(([k]) => k === key);
  if (!hit) return null;
  return { shadow: hit[2], highlight: hit[3], mid: hit[4], contrast: hit[5] };
}

export function normalize(opts) {
  const o = opts ?? {};
  const preset = PRESETS.some(([k]) => k === o.preset) ? o.preset : DEFAULT.preset;
  const base = presetOf(preset) ?? presetOf(DEFAULT.preset);
  const mid = Math.min(98, Math.max(2, num(o.mid, base.mid)));
  return {
    amount: Math.min(100, Math.max(0, num(o.amount, DEFAULT.amount))),
    preset,
    shadow: parseHex(o.shadow) ? o.shadow : base.shadow,
    highlight: parseHex(o.highlight) ? o.highlight : base.highlight,
    mid,
    contrast: Math.min(100, Math.max(-100, num(o.contrast, base.contrast))),
    invert: num(o.invert, 0) > 50 ? 1 : 0,
    keep: Math.min(100, Math.max(0, num(o.keep, DEFAULT.keep))),
  };
}

export function isIdentity(opts) {
  return normalize(opts).amount <= 0.5;
}

/**
 * 亮度重分配。整个功能的核心，单独抽出来是为了能测。
 *
 * 两条形状都过 (0,0) 和 (1,1)：纯黑永远是暗锚色，纯白永远是亮锚色。
 *
 * @param L 线性光亮度，0–1
 * @param mid 中间调位置，0–1（0.5 = 不动）
 * @param contrast -1–1
 */
export function shapeLuminance(L, mid = 0.5, contrast = 0) {
  let r = clamp01(L);
  // 中间调：幂曲线，让输入 0.5 落到输出 `mid` 上。
  // duotone 原包的参数叫 midpoint，语义是「输入 0.5 会被压到哪」；
  // 直接用它的话 mid=0.2 反而把中间调**提亮**到 0.74（实测），跟滑杆名字相反。
  // 所以这里取反：mid 是「中间调在结果里落在哪」，mid 小 = 中间调暗。
  // 求解 r^(log(mid)/log(0.5)) = 0.5  ⇔  指数 = log(0.5)/log(mid)。
  if (mid > 0 && mid < 1 && mid !== 0.5) {
    r = r ** (Math.log(mid) / Math.log(0.5));
  }
  // 对比：正值往 smoothstep 靠（加硬），负值往恒等线塌陷（压平）。
  if (contrast !== 0) {
    const c = Math.min(1, Math.abs(contrast));
    if (contrast > 0) {
      const smooth = r * r * (3 - 2 * r);
      r = clamp01(r + (smooth - r) * c);
    } else {
      // 负对比 = 压平：把 r 向 0.5 收拢。端点要保住，所以收拢量乘以 4r(1-r) ——
      // 这个因子在 r=0 和 r=1 处为 0，在 0.5 处最大。
      // 直接用「向 L 靠」在 mid=0.5 时是恒等操作，实测 spread 一动不动，等于没实现。
      r = clamp01(r + (0.5 - r) * c * 4 * r * (1 - r));
    }
  }
  return clamp01(r);
}

/**
 * 双色调曲线主函数。原地改 data。
 *
 * @returns {{touched:number, spread:number, midLum:number, lo:number[], hi:number[]}}
 */
export function duotoneCurve(data, width, height, opts) {
  const o = normalize(opts);
  const lo = parseHex(o.shadow) ?? [27, 16, 51];
  const hi = parseHex(o.highlight) ?? [244, 201, 93];
  const out = { touched: 0, spread: 0, midLum: 0, lo, hi };
  if (o.amount <= 0.5 || width < 1 || height < 1) return out;
  if (!data || data.length < width * height * 4) return out;

  const k = o.amount / 100;
  const keep = o.keep / 100;
  const mid = o.mid / 100;
  const contrast = o.contrast / 100;
  const invert = o.invert === 1;
  const span = [hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]];

  const hist = new Int32Array(256);
  let touched = 0;

  for (let i = 0, j = 0; i < width * height; i++, j += 4) {
    if (data[j + 3] === 0) continue;
    const r = data[j];
    const g = data[j + 1];
    const b = data[j + 2];

    // 亮度在线性光下算：0.2126/0.7152/0.0722 是**线性光**的系数，
    // 直接拿 sRGB 字节加权是错的（蓝通道会被严重低估）。
    const L = 0.2126 * LIN[r] + 0.7152 * LIN[g] + 0.0722 * LIN[b];
    let t = shapeLuminance(L, mid, contrast);
    if (invert) t = 1 - t;

    let cr = lo[0] + span[0] * t;
    let cg = lo[1] + span[1] * t;
    let cb = lo[2] + span[2] * t;

    // keep：把原色按比例掺回来。0 是纯双色，1 是几乎不改色。
    // 掺的必须是**原 sRGB 值**，不是 LIN[r]*255 —— 后者是线性光分量，
    // 经 gamma 反变换后跟原值差一大截（实测 keep=100 时输出离原图还有半个量程）。
    if (keep > 0) {
      cr += (r - cr) * keep;
      cg += (g - cg) * keep;
      cb += (b - cb) * keep;
    }

    data[j] = r + (cr - r) * k;
    data[j + 1] = g + (cg - g) * k;
    data[j + 2] = b + (cb - b) * k;

    const oL = 0.2126 * LIN[data[j]] + 0.7152 * LIN[data[j + 1]] + 0.0722 * LIN[data[j + 2]];
    hist[(oL * 255 + 0.5) | 0] += 1;
    touched += 1;
  }

  out.touched = touched;
  if (touched === 0) return out;

  // 中间调位置：输出亮度的加权中位数
  const pick = (frac) => {
    let acc = 0;
    const target = touched * frac;
    for (let i = 0; i < 256; i++) {
      acc += hist[i];
      if (acc >= target) return i;
    }
    return 255;
  };
  out.midLum = pick(0.5) / 255;
  // 铺开多宽：5% 到 95% 分位的亮度跨度。压平会变窄，加硬会变宽。
  out.spread = (pick(0.95) - pick(0.05)) / 255;
  return out;
}

export { SRGB };
