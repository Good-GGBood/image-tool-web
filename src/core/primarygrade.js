// 一级调色（三色轮 lift / gamma / gain）：暗、中、亮三段各给一个色轮和一个亮度推子。
// 与色彩平衡的分别：色彩平衡给三段各一个「加法偏移」，三段用的是同一个算子，只是被整体推开；
// 这里的三个轮子是三种**不同的算子** ——
//   暗部是抬黑位（`x = l + t*(1-l)`，白点不动，只决定底有多黑）；
//   中间调是幂（`x = t^(1/e)`，两端不动，只决定过渡曲线有多弯）；
//   亮部是乘（`x = t*(1 + g*t)`，黑位不动，只决定顶有多亮）。
// 同一段推同样多的数，出来的是三件不同的事，这正是一级调色要的东西。

export const DEFAULT = {
  amount: 0,
  liftY: 0,
  liftHue: 210,
  liftSat: 0,
  gammaY: 0,
  gammaHue: 120,
  gammaSat: 0,
  gainY: 0,
  gainHue: 40,
  gainSat: 0,
  contrast: 0,
  saturation: 0,
};

export const MIN_AMOUNT = 0;
export const MAX_AMOUNT = 100;
export const MIN_Y = -100;
export const MAX_Y = 100;
export const MIN_SAT = 0;
export const MAX_SAT = 100;
export const MIN_HUE = 0;
export const MAX_HUE = 359;
export const LIFT_SPAN = 0.34;
export const GAMMA_SPAN = 0.85;
export const GAIN_SPAN = 0.55;
export const CONTRAST_SPAN = 0.8;
export const SATURATION_SPAN = 1;

export const WHEELS = [
  { key: "lift", label: "暗部", y: "liftY", hue: "liftHue", sat: "liftSat", hint: "抬黑位：白点不动，只把底抬起来" },
  { key: "gamma", label: "中间调", y: "gammaY", hue: "gammaHue", sat: "gammaSat", hint: "幂曲线：两头不动，只掰中间的过渡" },
  { key: "gain", label: "亮部", y: "gainY", hue: "gainHue", sat: "gainSat", hint: "乘法：黑位不动，只把顶推高" },
];

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

function num(v, fallback) {
  if (v === null || v === undefined || v === "") return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function wrapHue(v) {
  const h = Math.round(num(v, 0));
  return ((h % 360) + 360) % 360;
}

export function normalize(opts) {
  const o = opts ?? {};
  const spec = (y, hue, sat, dy, dh) => [
    clamp(num(o[y], dy), MIN_Y, MAX_Y),
    clamp(wrapHue(o[hue] ?? dh), MIN_HUE, MAX_HUE),
    clamp(num(o[sat], 0), MIN_SAT, MAX_SAT),
  ];
  const [liftY, liftHue, liftSat] = spec("liftY", "liftHue", "liftSat", 0, DEFAULT.liftHue);
  const [gammaY, gammaHue, gammaSat] = spec("gammaY", "gammaHue", "gammaSat", 0, DEFAULT.gammaHue);
  const [gainY, gainHue, gainSat] = spec("gainY", "gainHue", "gainSat", 0, DEFAULT.gainHue);
  return {
    amount: clamp(num(o.amount, DEFAULT.amount), MIN_AMOUNT, MAX_AMOUNT),
    liftY,
    liftHue,
    liftSat,
    gammaY,
    gammaHue,
    gammaSat,
    gainY,
    gainHue,
    gainSat,
    contrast: clamp(num(o.contrast, DEFAULT.contrast), -100, 100),
    saturation: clamp(num(o.saturation, DEFAULT.saturation), -100, 100),
  };
}

export function isIdentity(opts) {
  const o = normalize(opts);
  if (o.amount <= 0.5) return true;
  return (
    o.liftY === 0 &&
    o.liftSat === 0 &&
    o.gammaY === 0 &&
    o.gammaSat === 0 &&
    o.gainY === 0 &&
    o.gainSat === 0 &&
    o.contrast === 0 &&
    o.saturation === 0
  );
}

// 色轮上的一个点 → 三通道的相对偏移（各自 −1..1，已乘上饱和度）。
// 用 HSL 纯色减 0.5 再乘 2，所以任何一个方向推同样远，出来的偏移大小都一样。
export function tintOf(hue, sat) {
  const s = clamp(num(sat, 0), MIN_SAT, MAX_SAT) / 100;
  if (s < 0.001) return { r: 0, g: 0, b: 0 };
  const h = wrapHue(hue) / 60;
  const x = 1 - Math.abs((h % 2) - 1);
  let r = 0;
  let g = 0;
  let b = 0;
  if (h < 1) {
    r = 1;
    g = x;
  } else if (h < 2) {
    r = x;
    g = 1;
  } else if (h < 3) {
    g = 1;
    b = x;
  } else if (h < 4) {
    g = x;
    b = 1;
  } else if (h < 5) {
    r = x;
    b = 1;
  } else {
    r = 1;
    b = x;
  }
  return { r: (r - 0.5) * 2 * s, g: (g - 0.5) * 2 * s, b: (b - 0.5) * 2 * s };
}

// 三条 256 项查找表。顺序：lift（抬黑）→ gamma（幂）→ gain（乘）→ contrast（绕中灰）
export function buildLuts(opts) {
  const o = normalize(opts);
  const tl = tintOf(o.liftHue, o.liftSat);
  const tg = tintOf(o.gammaHue, o.gammaSat);
  const th = tintOf(o.gainHue, o.gainSat);
  const lY = (o.liftY / 100) * LIFT_SPAN;
  const gY = (o.gammaY / 100) * GAMMA_SPAN;
  const hY = (o.gainY / 100) * GAIN_SPAN;
  const cK = 1 + (o.contrast / 100) * CONTRAST_SPAN;

  const table = (li, gi, hi) => {
    const out = new Uint8ClampedArray(256);
    for (let v = 0; v < 256; v += 1) {
      let t = v / 255;
      // 暗部：lift 走 lerp，白点钉在 1。
      // 色轮的偏移必须和亮度推子乘同一个 span，否则轮子推到底的力度是推子的三倍 ——
      // 实测过：色轮推到边缘把中间调红通道压到 19，而亮度推满只压到 91。
      const l = lY + li * LIFT_SPAN;
      t = l + t * (1 - l);
      // 中间调：幂
      const ex = 1 + gY + gi * GAMMA_SPAN;
      if (Math.abs(ex - 1) > 0.002) t = Math.pow(clamp(t, 0, 1), 1 / Math.max(0.2, ex));
      // 亮部：乘，权重跟着亮度走，黑位不动
      t *= 1 + (hY + hi * GAIN_SPAN) * clamp(t, 0, 1.4);
      // 对比：绕中灰拉伸
      t = 0.5 + (t - 0.5) * cK;
      out[v] = t * 255;
    }
    return out;
  };

  return {
    r: table(tl.r, tg.r, th.r),
    g: table(tl.g, tg.g, th.g),
    b: table(tl.b, tg.b, th.b),
  };
}

export function primaryGrade(data, width, height, opts) {
  const o = normalize(opts);
  const n = width * height;
  if (!n) return { touched: 0, amount: o.amount };
  if (isIdentity(o)) return { touched: 0, amount: o.amount };
  const lut = buildLuts(o);
  const a = o.amount / 100;
  const satK = 1 + (o.saturation / 100) * SATURATION_SPAN;
  const doSat = Math.abs(satK - 1) > 0.002;
  let touched = 0;

  for (let i = 0; i < n; i += 1) {
    const p = i * 4;
    if (data[p + 3] === 0) continue;
    const or = data[p];
    const og = data[p + 1];
    const ob = data[p + 2];
    let nr = lut.r[or];
    let ng = lut.g[og];
    let nb = lut.b[ob];
    if (doSat) {
      const l = 0.299 * nr + 0.587 * ng + 0.114 * nb;
      nr = l + (nr - l) * satK;
      ng = l + (ng - l) * satK;
      nb = l + (nb - l) * satK;
    }
    if (nr === or && ng === og && nb === ob) continue;
    data[p] = or + (nr - or) * a;
    data[p + 1] = og + (ng - og) * a;
    data[p + 2] = ob + (nb - ob) * a;
    touched += 1;
  }
  return { touched, amount: o.amount };
}
