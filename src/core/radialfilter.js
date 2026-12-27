/**
 * 径向滤镜：在画面里圈一块椭圆，只在这块里（或者只在这块外面）改曝光、对比、饱和、冷暖。
 *
 * 它和三个「看着像」的工具不是一回事：
 *   渐变减光（ndgrad）只看一个方向上的位置，改的是一条带子铺满全幅；
 *   局部蒙版（mask）得一笔一笔画，管的是「哪些像素被别的效果碰到」；
 *   打光（lighting）是往画面里加光，只会变亮。
 * 径向滤镜是一块**位置和形状都能调**的区域，里面既能提亮也能压暗、还能改对比与饱和。
 *
 * 三件必须做对的事：
 *   1. 半径按**短边**折算，不是按各自的宽高 —— 否则同一组参数在 4:3 和 16:9 上
 *      会一个圆一个扁，拖动时手感完全不同。
 *   2. 羽化是从**边缘往里**算的：feather 越大，最外圈那层过渡越厚，圆心附近仍是满强度。
 *      写成「从圆心往外」会变成一个大光斑，圆圈边界根本看不出来。
 *   3. 权重为 0 的像素一个字节都不碰。局部调整只要在圈外留下千分之一的痕迹，
 *      整幅图就会浮出一圈脏边 —— 这是这类工具最常见的翻车方式。
 */

export const DEFAULT = {
  amount: 0, // 总强度，0–100
  x: 0.5, // 圆心，占画幅的比例
  y: 0.5,
  rx: 0.34, // 横半径，占短边的比例
  ry: 0.34,
  angle: 0, // 椭圆自身的旋转角
  feather: 50, // 边缘过渡带厚度，占半径的比例（0 = 硬边）
  invert: 0, // 1 = 改圈外
  exposure: 0, // 曝光，-100..100
  contrast: 0, // 对比
  saturation: 0, // 饱和
  warmth: 0, // 冷暖，正数偏暖
};

export const MIN_RADIUS = 0.04;
export const MAX_RADIUS = 1.2;
export const MAX_ANGLE = 359;

/** 曝光 ±100 对应 2^(±1.2) —— 差不多 ×2.3 / ÷2.3 倍。 */
export const EXPOSURE_GAIN = 1.2;

/** 对比 ±100 时斜率走 1±0.8；再大就是纯黑白翻转了。 */
export const CONTRAST_SPAN = 0.8;

/** 饱和 ±100 时走 1±1：−100 正好抽成灰。 */
export const SATURATION_SPAN = 1;

/** 冷暖 ±100 时红蓝各走 ±22%。 */
export const WARMTH_SPAN = 0.22;

export const PRESETS = [
  { key: "none", label: "不动", amount: 0, invert: 0, exposure: 0, contrast: 0, saturation: 0, warmth: 0 },
  { key: "subject", label: "提亮主体", amount: 70, x: 0.5, y: 0.48, rx: 0.36, ry: 0.42, feather: 62, invert: 0, exposure: 22, contrast: 8, saturation: 6, warmth: 4 },
  { key: "vignette", label: "压暗四周", amount: 70, x: 0.5, y: 0.5, rx: 0.44, ry: 0.46, feather: 70, invert: 1, exposure: -26, contrast: 0, saturation: -4, warmth: -4 },
  { key: "spot", label: "打亮局部", amount: 85, x: 0.34, y: 0.32, rx: 0.2, ry: 0.2, feather: 55, invert: 0, exposure: 46, contrast: 12, saturation: 8, warmth: 6 },
  { key: "mute", label: "局部去色", amount: 85, x: 0.5, y: 0.5, rx: 0.4, ry: 0.4, feather: 45, invert: 1, exposure: -4, contrast: 6, saturation: -100, warmth: 0 },
];

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

function num(v, fallback, lo, hi) {
  // Number(null) 是 0、Number("") 也是 0：缺字段必须回落，否则「没给」会变成「给了 0」
  if (v === null || v === undefined || v === "") return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? clamp(n, lo, hi) : fallback;
}

export function normalize(opts) {
  const o = opts ?? {};
  // 先取模再夹：360° 与 0° 是同一朝向，别把它当两种状态（否则撤销会凭空多一步）
  const rawAngle = typeof o.angle === "number" && Number.isFinite(o.angle) ? o.angle : DEFAULT.angle;
  const angle = ((rawAngle % 360) + 360) % 360;
  return {
    amount: num(o.amount, DEFAULT.amount, 0, 100),
    x: num(o.x, DEFAULT.x, -0.5, 1.5),
    y: num(o.y, DEFAULT.y, -0.5, 1.5),
    rx: num(o.rx, DEFAULT.rx, MIN_RADIUS, MAX_RADIUS),
    ry: num(o.ry, DEFAULT.ry, MIN_RADIUS, MAX_RADIUS),
    angle: angle >= MAX_ANGLE ? 0 : Math.round(angle),
    feather: num(o.feather, DEFAULT.feather, 0, 100),
    invert: num(o.invert, DEFAULT.invert, 0, 1) >= 0.5 ? 1 : 0,
    exposure: num(o.exposure, DEFAULT.exposure, -100, 100),
    contrast: num(o.contrast, DEFAULT.contrast, -100, 100),
    saturation: num(o.saturation, DEFAULT.saturation, -100, 100),
    warmth: num(o.warmth, DEFAULT.warmth, -100, 100),
  };
}

export function isIdentity(opts) {
  return !(normalize(opts).amount > 0.5);
}

export function presetOf(key) {
  const p = PRESETS.find((x) => x.key === key) ?? PRESETS[0];
  const { key: _k, label: _l, ...rest } = p;
  return { ...DEFAULT, ...rest };
}

/**
 * 椭圆的形状权重（还没算 invert）：圆心 1、边缘 0，过渡带厚 `feather`。
 * x/y 是归一化坐标 0–1；width/height 只用来把「占短边的比例」换算成实际形状。
 */
export function shapeAt(x, y, opts, width = 1, height = 1) {
  const o = normalize(opts);
  const short = Math.min(width, height) || 1;
  const rad = (o.angle * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const dx = ((x - o.x) * width) / short;
  const dy = ((y - o.y) * height) / short;
  const u = (dx * cos + dy * sin) / o.rx;
  const v = (-dx * sin + dy * cos) / o.ry;
  return weightFromRadius(Math.sqrt(u * u + v * v), o.feather / 100);
}

/** 算上 invert 之后，这个点上滤镜下多重（0 = 一点不改，1 = 全套参数照做）。 */
export function weightAt(x, y, opts, width = 1, height = 1) {
  const o = normalize(opts);
  const w = shapeAt(x, y, o, width, height);
  return o.invert === 1 ? 1 - w : w;
}

/** 半径 r（椭圆内 0–1，边缘正好 1）→ 权重。单独拆出来便于测试硬边与软边。 */
export function weightFromRadius(r, feather) {
  if (r >= 1) return 0;
  const f = clamp(feather, 0, 1);
  // f === 0 是硬边：r < 1 全是 1，不能写成 r <= 1 - f（那样边缘也归 1，圆圈消失）
  if (f < 1e-9) return 1;
  const inner = 1 - f;
  if (r <= inner) return 1;
  const t = (r - inner) / f;
  return 1 - t * t * (3 - 2 * t);
}

/**
 * 主过程。`src` 是 RGBA 缓冲，原地改。
 * @returns {{touched:boolean, coverage:number, meanWeight:number}}
 */
export function radialFilter(data, width, height, opts) {
  const out = { touched: false, coverage: 0, meanWeight: 0 };
  const o = normalize(opts);
  if (!data || data.length < 4) return out;
  if (isIdentity(o)) return out;

  const W = Math.max(1, Math.round(width));
  const H = Math.max(1, Math.round(height));
  if (W * H * 4 > data.length) return out;

  const rad = (o.angle * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const short = Math.min(W, H) || 1;
  const f = o.feather / 100;
  const inner = 1 - f;
  const invF = f > 1e-6 ? 1 / f : 0;
  const k0 = o.amount / 100;

  const me = Math.pow(2, (o.exposure / 100) * EXPOSURE_GAIN);
  const cf = 1 + (o.contrast / 100) * CONTRAST_SPAN;
  const sf = 1 + (o.saturation / 100) * SATURATION_SPAN;
  const wm = (o.warmth / 100) * WARMTH_SPAN;
  const wr = 1 + wm;
  const wb = 1 - wm;
  // 四个参数都还是原值时没必要跑一遍（面板拖圆心就会碰上）
  const flat = Math.abs(me - 1) < 1e-6 && Math.abs(cf - 1) < 1e-6 && Math.abs(sf - 1) < 1e-6 && Math.abs(wm) < 1e-6;
  if (flat) return out;

  // 旋转椭圆的包围盒：ax/ay 是它在横竖两个方向上的半轴投影
  const ax = Math.hypot(o.rx * short * cos, o.ry * short * sin);
  const ay = Math.hypot(o.rx * short * sin, o.ry * short * cos);
  const bx0 = Math.max(0, Math.floor(o.x * W - ax));
  const bx1 = Math.min(W - 1, Math.ceil(o.x * W + ax));
  const by0 = Math.max(0, Math.floor(o.y * H - ay));
  const by1 = Math.min(H - 1, Math.ceil(o.y * H + ay));
  const inverted = o.invert === 1;

  // 归一化坐标统一用像素中心（x + 0.5）/ W，和面板的 weightAt 打到同一处
  const nx = 1 / W;
  const ny = 1 / H;
  const kx = W / short;
  const ky = H / short;

  let sum = 0;
  for (let y = 0; y < H; y++) {
    const dy = ((y + 0.5) * ny - o.y) * ky;
    const rowU = dy * sin;
    const rowV = dy * cos;
    const inRow = y >= by0 && y <= by1;
    for (let x = 0; x < W; x++) {
      let w = 0;
      if (inverted || (inRow && x >= bx0 && x <= bx1)) {
        const dx = ((x + 0.5) * nx - o.x) * kx;
        const u = (dx * cos + rowU) / o.rx;
        const v = (-dx * sin + rowV) / o.ry;
        const r = Math.sqrt(u * u + v * v);
        if (r >= 1) w = 0;
        else if (r <= inner) w = 1;
        else {
          const t = (r - inner) * invF;
          w = 1 - t * t * (3 - 2 * t);
        }
        if (inverted) w = 1 - w;
      }
      sum += w;
      const k = w * k0;
      if (k < 1 / 512) continue;
      const i = (y * W + x) * 4;
      if (data[i + 3] === 0) continue; // 透明处不动：导出成 PNG 时才不会出现一圈灰

      const r0 = data[i];
      const g0 = data[i + 1];
      const b0 = data[i + 2];
      let r = r0;
      let g = g0;
      let b = b0;
      if (me !== 1) {
        r *= me;
        g *= me;
        b *= me;
      }
      if (cf !== 1) {
        r = (r - 128) * cf + 128;
        g = (g - 128) * cf + 128;
        b = (b - 128) * cf + 128;
      }
      if (sf !== 1) {
        const l = 0.299 * r + 0.587 * g + 0.114 * b;
        r = l + (r - l) * sf;
        g = l + (g - l) * sf;
        b = l + (b - l) * sf;
      }
      if (wm !== 0) {
        // 冷暖只推红蓝两端，绿几乎不动 —— 绿一动整片会发黄绿，像蒙了脏玻璃
        r *= wr;
        b *= wb;
      }
      data[i] = r0 + (r - r0) * k;
      data[i + 1] = g0 + (g - g0) * k;
      data[i + 2] = b0 + (b - b0) * k;
      out.touched = true;
    }
  }
  const total = W * H;
  out.meanWeight = sum / total;
  // coverage 是「有多少比例的像素被真的改到」（乘过总强度），coverage 用不到 k0 归一
  out.coverage = sum / total;
  return out;
}
