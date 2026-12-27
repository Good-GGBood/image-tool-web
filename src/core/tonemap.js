/**
 * 色调映射：把「亮得糊成一片」的高光压回能看见细节的程度，同时把暗部提起来。
 *
 * 为什么单独一个模块：现有调色工具都在 8 位空间里改数值 —— 色阶重拉端点、阴影高光拿糊过的
 * 亮度当掩膜提降、曲线是任意映射。它们做不到的是「按光量压」：一张过曝的图，天空和云在
 * 8 位里都是 255，两个 255 之间没有层次可分；只有先把它当成线性光强、用一条带肩部的曲线
 * 去压，挤在顶部的那一截才重新散开。
 *
 * 三步：
 *   1. 解码成线性光（sRGB 反传，256 项查表）
 *   2. 按亮度做映射（三种算子，见 mapLuma）
 *   3. 按亮度比例把颜色乘回去，再编码回 sRGB（4096 档查表）
 *
 * 第三步用「比例」而不是「逐通道各压一次」：逐通道各压会让高光去饱和 —— 三个通道压的
 * 程度不同，比例就变了，白墙变成灰蓝。这是很多人做 HDR 做出塑料感的根源。
 */

/** 三种算子。名字是给人看的，键是存下来的。 */
export const OPERATORS = [
  ["shoulder", "高光压平"],
  ["film", "电影胶片"],
  ["log", "对数压缩"],
];

export const DEFAULT = {
  operator: "shoulder",
  strength: 0,
  exposure: 0,
  whitePoint: 70,
  detail: 0,
};

const MAX_EXPOSURE = 100;
const MAX_DETAIL = 100;
const MIN_WHITE = 10;
/** 局部映射的基底半径按短边取比例，预览与导出才一致。 */
const BASE_RATIO = 0.06;
/** 肩部的软硬。必须是 1：`u/(1+Ku)` 的渐近线是 `1/K`，取 2 的话再亮也到不了白，整个高光被削顶。 */
const SHOULDER_K = 1;
const FILM_TOE = 1.15;
const LOG_LIFT = 6;
const LIN_STEPS = 4096;
const EPS = 1e-5;

const BYTE_TO_LIN = new Float32Array(256);
for (let i = 0; i < 256; i += 1) {
  const s = i / 255;
  BYTE_TO_LIN[i] = s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

const LIN_TO_BYTE = new Uint8Array(LIN_STEPS + 1);
for (let i = 0; i <= LIN_STEPS; i += 1) {
  const v = i / LIN_STEPS;
  const s = v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055;
  LIN_TO_BYTE[i] = Math.max(0, Math.min(255, Math.round(s * 255)));
}

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function num(v, fallback) {
  if (v === null || v === undefined || v === "") return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function operatorOf(name) {
  return OPERATORS.some(([key]) => key === name) ? name : DEFAULT.operator;
}

export function normalize(opts = {}) {
  const o = opts ?? {};
  return {
    operator: operatorOf(o.operator),
    strength: clamp(num(o.strength, DEFAULT.strength), 0, 100),
    exposure: clamp(num(o.exposure, DEFAULT.exposure), -MAX_EXPOSURE, MAX_EXPOSURE),
    whitePoint: clamp(num(o.whitePoint, DEFAULT.whitePoint), MIN_WHITE, 100),
    detail: clamp(num(o.detail, DEFAULT.detail), 0, MAX_DETAIL),
  };
}

export function isIdentity(opts) {
  const o = opts ?? {};
  return !(num(o.strength, DEFAULT.strength) > 0.5);
}

/** 白点：从多亮开始压高光。50% → 0.5（线性光里约 sRGB 188）。 */
export function startOf(whitePoint) {
  return clamp(num(whitePoint, DEFAULT.whitePoint), MIN_WHITE, 100) / 100;
}

/** 曝光的增益：0 → 1 倍，100 → 4 倍（+2 档），−100 → 0.25 倍。 */
export function gainOf(exposure) {
  return Math.pow(2, (clamp(num(exposure, -MAX_EXPOSURE), -MAX_EXPOSURE, MAX_EXPOSURE) / 100) * 2);
}

/** 肩部：白点以下保持原样，以上按双曲曲线压进剩下的那段 —— 极亮处渐近到 1。 */
function shoulder(x, start) {
  if (x <= start) return x;
  const span = 1 - start;
  if (span <= EPS) return 1;
  const u = (x - start) / span;
  return start + span * (u / (1 + SHOULDER_K * u));
}

/**
 * 三种算子，输入是曝光后的线性亮度，白点以下决定「暗部怎么对待」、以上决定「高光怎么收」。
 *   - shoulder：白点以下原样不动，以上按双曲肩部压进剩下的那段 —— 只收高光。
 *   - film：白点以下走趾部（暗部压一点让黑更实），以上走肩部 —— 两头收、中间陡。
 *   - log：白点以下按对数抬起暗部（这是它的用处：背光的暗部能看见），以上同样走肩部。
 * 三条都保证 `mapLuma(start) === start`：不连续的话会在画面上拉出一条假边。
 */
export function mapLuma(x, operator, start) {
  const v = Math.max(0, x);
  const t = clamp(num(start, 0.7), 0.01, 1);
  if (v > t) return clamp(shoulder(v, t), 0, 1);
  if (operator === "film") return clamp(t * Math.pow(v / t, FILM_TOE), 0, 1);
  if (operator === "log") return clamp((t * Math.log(1 + LOG_LIFT * (v / t))) / Math.log(1 + LOG_LIFT), 0, 1);
  return clamp(v, 0, 1);
}

function boxBlurPlane(src, dst, width, height, radius, horizontal) {
  const span = horizontal ? width : height;
  const other = horizontal ? height : width;
  const step = horizontal ? 1 : width;
  const win = radius * 2 + 1;
  for (let j = 0; j < other; j += 1) {
    const base = horizontal ? j * width : j;
    let sum = 0;
    for (let i = -radius; i <= radius; i += 1) sum += src[base + clamp(i, 0, span - 1) * step];
    for (let i = 0; i < span; i += 1) {
      dst[base + i * step] = sum / win;
      sum += src[base + clamp(i + radius + 1, 0, span - 1) * step] - src[base + clamp(i - radius, 0, span - 1) * step];
    }
  }
}

/** 亮度平面的两趟盒式模糊（横一趟竖一趟，近似高斯）。结果写进 out。 */
function blurPlane(plane, out, tmp, width, height, radius) {
  boxBlurPlane(plane, tmp, width, height, radius, true);
  boxBlurPlane(tmp, out, width, height, radius, false);
}

// 预览每帧都会跑一次，四块浮点缓冲按需长大、之后一直复用 —— 2000×1500 时每块 12MB，
// 每次重新分配等于每帧白扔 48MB 给 GC。
let bufLuma = new Float32Array(0);
let bufGlobal = new Float32Array(0);
let bufBase = new Float32Array(0);
let bufTmp = new Float32Array(0);

function ensure(n) {
  if (bufLuma.length < n) {
    bufLuma = new Float32Array(n);
    bufGlobal = new Float32Array(n);
    bufBase = new Float32Array(n);
    bufTmp = new Float32Array(n);
  }
}

/**
 * @param {Uint8ClampedArray} data RGBA
 * @returns {{touched:boolean, px:number, gain:number, start:number}}
 */
export function tonemap(data, width, height, opts) {
  const info = { touched: false, px: 0, gain: 1, start: DEFAULT.whitePoint / 100 };
  if (isIdentity(opts)) return info;
  if (!(width > 0) || !(height > 0)) return info;
  if (!data || data.length < width * height * 4) return info;

  const o = normalize(opts);
  const gain = gainOf(o.exposure);
  const start = startOf(o.whitePoint);
  const k = o.strength / 100;
  const detailW = o.detail / 100;
  info.gain = gain;
  info.start = start;

  const count = width * height;
  ensure(count);
  const luma = bufLuma;
  for (let i = 0, p = 0; i < count; i += 1, p += 4) {
    if (data[p + 3] === 0) {
      luma[i] = 0;
      continue;
    }
    luma[i] =
      BYTE_TO_LIN[data[p]] * 0.2126 + BYTE_TO_LIN[data[p + 1]] * 0.7152 + BYTE_TO_LIN[data[p + 2]] * 0.0722;
  }

  const globalMap = bufGlobal;
  for (let i = 0; i < count; i += 1) globalMap[i] = mapLuma(luma[i] * gain, o.operator, start);

  // 局部映射：先把基底（大半径糊过的亮度）压掉，再按「原亮度 / 基底」把细节还回去。
  // 这一步是 HDR 味的来源：压的是光量的分布，不是每个像素各自压一次 —— 所以压完细节还在。
  if (detailW > 0.001) {
    const radius = Math.max(2, Math.round(Math.min(width, height) * BASE_RATIO));
    const base = bufBase;
    blurPlane(luma, base, bufTmp, width, height, radius);
    for (let i = 0; i < count; i += 1) {
      const b = base[i];
      const t = mapLuma(b * gain, o.operator, start);
      const ratio = b > EPS ? luma[i] / b : 1;
      const local = clamp(t * ratio, 0, 1);
      globalMap[i] = globalMap[i] * (1 - detailW) + local * detailW;
    }
  }

  for (let i = 0, p = 0; i < count; i += 1, p += 4) {
    if (data[p + 3] === 0) continue;
    const L = luma[i];
    const ratio = L > EPS ? globalMap[i] / L : 1;
    let moved = false;
    for (let c = 0; c < 3; c += 1) {
      const before = data[p + c];
      const mapped = LIN_TO_BYTE[Math.round(clamp(BYTE_TO_LIN[before] * ratio, 0, 1) * LIN_STEPS)];
      const out = Math.round(before + (mapped - before) * k);
      if (out !== before) moved = true;
      data[p + c] = out;
    }
    if (moved) info.px += 1;
  }

  info.touched = info.px > 0;
  return info;
}
