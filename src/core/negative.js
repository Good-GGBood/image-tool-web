// 负片转正：把扫出来的底片翻回正像，同时把橙色片基去掉。
//
// 跟「反相」不是一回事。反相是 255 - v，只把灰度翻过来，橙色片基还在 ——
// 一条反转的曲线出来是一片青蓝色的天空和发紫的肤色。
// 底片是「密度」成像：曝光越多越密、扫出来越暗，而且片基本身带一层橙色，
// 相当于整幅叠了一个固定的彩色偏移。所以正确的做法是分通道各算各的：
//
//   t = (片基 - v) / (片基 - 最暗)
//
// 「片基」取最亮的那一头（没曝光的胶卷 = 最透明 = 扫出来最亮 = 橙色最明显），
// 「最暗」取密度最高处（正像里最亮的地方）。两个端点都是逐通道取的，
// 橙色偏移就被吸收进各自的端点里，翻完不会剩一层色罩。
//
// 而且这一步得在**线性光**里做：sRGB 编码过的值不是线性的，直接在编码值上
// 做除法，中间调会整体偏暗、暗部塌成一团。所以先反传到线性、算完再编码回去。
//
// 零 DOM：只吃 {data,width,height} 这种 ImageData 结构。

export const DEFAULT = { strength: 0, gamma: 100, contrast: 50, balance: 0 };

export const GAMMA_MIN = 40;
export const GAMMA_MAX = 220;

/** 片基取 99.5% 分位、最暗取 0.5% 分位：躲开灰尘与漏光的一两个极端像素。 */
export const STAT_HI = 0.995;
export const STAT_LO = 0.005;

/** 偏色滑杆满档时红/蓝通道的增益偏差。 */
export const MAX_GAIN_SHIFT = 0.3;

/** 线性光查表：sRGB 编码值 → 线性光量。 */
const LIN = new Float32Array(256);
for (let i = 0; i < 256; i++) {
  const v = i / 255;
  LIN[i] = v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
}

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

// Number(null) 与 Number("") 都是 0，"没给"会被当成"给了 0"，所以先回落。
function num(v, fallback) {
  if (v === null || v === undefined || v === "") return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

export function normalize(opts) {
  const o = opts ?? {};
  return {
    strength: clamp(Math.round(num(o.strength, DEFAULT.strength)), 0, 100),
    gamma: clamp(Math.round(num(o.gamma, DEFAULT.gamma)), GAMMA_MIN, GAMMA_MAX),
    contrast: clamp(Math.round(num(o.contrast, DEFAULT.contrast)), 0, 100),
    balance: clamp(Math.round(num(o.balance, DEFAULT.balance)), -100, 100),
  };
}

export function isIdentity(opts) {
  return normalize(opts).strength <= 0.5;
}

/** 线性光量 → sRGB 编码值（0–1）。 */
function encode(t) {
  return t <= 0.0031308 ? t * 12.92 : 1.055 * Math.pow(t, 1 / 2.4) - 0.055;
}

function histogram(data, width, height) {
  const hists = [new Uint32Array(256), new Uint32Array(256), new Uint32Array(256)];
  const end = width * height * 4;
  for (let p = 0; p < end; p += 4) {
    if (data[p + 3] === 0) continue; // 透明像素不参与统计，否则抠过边的图端点全错
    hists[0][data[p]]++;
    hists[1][data[p + 1]]++;
    hists[2][data[p + 2]]++;
  }
  return hists;
}

function percentile(hist, p) {
  let total = 0;
  for (let i = 0; i < 256; i++) total += hist[i];
  if (total === 0) return p < 0.5 ? 0 : 255;
  const want = total * p;
  let acc = 0;
  for (let i = 0; i < 256; i++) {
    acc += hist[i];
    if (acc >= want) return i;
  }
  return 255;
}

/**
 * 从图像本身估片基与最暗点。
 * 两个都逐通道给：橙色片基在三个通道上的偏移不一样，共用一个值就吸不干净。
 */
export function analyze(data, width, height) {
  const hists = histogram(data, width, height);
  const base = [0, 0, 0];
  const floor = [0, 0, 0];
  for (let c = 0; c < 3; c++) {
    base[c] = percentile(hists[c], STAT_HI);
    floor[c] = percentile(hists[c], STAT_LO);
  }
  return { base, floor };
}

/**
 * 一个通道的 256 项映射表。
 * 端点相等（整幅一个颜色）时给恒等表：那种通道没有信息，硬翻只会把它抹平。
 */
export function buildChannelLut(base, floor, contrast, gamma, gain = 1) {
  const lut = new Uint8ClampedArray(256);
  const b = LIN[clamp(Math.round(base), 0, 255)];
  const f = LIN[clamp(Math.round(floor), 0, 255)];
  const span = b - f;
  if (!(span > 1e-4)) {
    for (let v = 0; v < 256; v++) lut[v] = v;
    return lut;
  }
  const k = (clamp(contrast, 0, 100) - 50) / 50; // -1 塌平 … +1 拉成 S
  const g = 100 / clamp(gamma, GAMMA_MIN, GAMMA_MAX);
  for (let v = 0; v < 256; v++) {
    // 线性光里做减法：编码值上做除法会把中间调压暗
    let t = clamp((b - LIN[v]) / span, 0, 1);
    if (k > 0) {
      // 往 smoothstep 靠：两端更陡、中间更平，就是 S 曲线
      const s = t * t * (3 - 2 * t);
      t = t + (s - t) * k;
    } else if (k < 0) {
      // 往中间塌：反差调低不该把两端也一起挤掉，所以围绕 0.5 缩
      t = 0.5 + (t - 0.5) * (1 + k * 0.85);
    }
    t = clamp(t, 0, 1);
    t = Math.pow(t, g);
    lut[v] = Math.round(clamp(encode(clamp(t * gain, 0, 1)), 0, 1) * 255);
  }
  return lut;
}

/** 三条通道的映射表。面板要用它画曲线，所以单独导出。 */
export function lutsFor(data, width, height, opts) {
  const o = normalize(opts);
  const { base, floor } = analyze(data, width, height);
  const b = o.balance / 100;
  const gR = 1 + b * MAX_GAIN_SHIFT;
  const gB = 1 - b * MAX_GAIN_SHIFT;
  return {
    stats: { base, floor },
    luts: [
      buildChannelLut(base[0], floor[0], o.contrast, o.gamma, gR),
      buildChannelLut(base[1], floor[1], o.contrast, o.gamma, 1),
      buildChannelLut(base[2], floor[2], o.contrast, o.gamma, gB),
    ],
  };
}

/**
 * 负片转正。
 * 强度是「和原样混」：留一点强度回来能压住翻过头的感觉，也方便对照。
 */
export function negative(data, width, height, opts) {
  const o = normalize(opts);
  if (!(width > 0) || !(height > 0) || data.length < width * height * 4) {
    return { touched: false, stats: null };
  }
  if (o.strength <= 0.5) {
    return { touched: false, stats: analyze(data, width, height) };
  }
  const { stats, luts } = lutsFor(data, width, height, o);
  const k = o.strength / 100;
  const keep = 1 - k;
  const lr = luts[0];
  const lg = luts[1];
  const lb = luts[2];
  const end = width * height * 4;
  for (let p = 0; p < end; p += 4) {
    if (data[p + 3] === 0) continue;
    data[p] = data[p] * keep + lr[data[p]] * k;
    data[p + 1] = data[p + 1] * keep + lg[data[p + 1]] * k;
    data[p + 2] = data[p + 2] * keep + lb[data[p + 2]] * k;
  }
  return { touched: true, stats };
}
