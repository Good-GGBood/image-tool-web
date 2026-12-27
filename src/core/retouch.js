// 磨皮：导向滤波（guided filter）。零 DOM，只吃 RGBA 数组。
//
// 为什么不是中值、也不是高斯：
// 中值会把细线直接删掉（睫毛变断点、发丝消失）——它是「离群值扔掉」的算法，
// 而毛孔在 3×3 里恰好就是离群值；高斯不区分平坦与边缘，脸和背景交界会被糊成斜坡。
// 磨皮要的是「把低频斑块抹平、把边缘留住」，这需要知道局部到底平不平。
//
// 导向滤波按局部方差算一个增益 a：平坦处（皮肤）方差小 → a≈0 → 输出≈邻域均值，
// 斑块被摊平；边缘处方差大 → a≈1 → 输出≈原值，边缘原封不动。
// 代价与半径无关（只用两次盒式滑动和），半径调到 30 像素也不会变慢。
//
// 两个必须守住的地方：
// ① 算完只是「平滑结果」，最后按强度混回原图 —— 强度 0 就是原图，来回拖不累积损失。
// ② 透明像素不参与计算，也不能当黑参与 —— 先把空洞按行列用最近的实心色补上，
//    否则抠图边缘一圈会被拉暗（与散景、纹理那几个模块同一个坑）。

export const DEFAULT = {
  // 默认必须是不动：这个对象是工作区的初始状态，写非零值等于给每张图偷偷糊一遍
  strength: 0, // 0–100，平滑结果混回原图的比例
  radius: 45, // 0–100，映射成画面短边的 0–2%
  edge: 40, // 0–100，多大的局部起伏算「边缘」，越大越容易把细节也当边缘留下
};

export const MIN_RADIUS_PX = 1;
export const MAX_RADIUS_PX = 64;
/**
 * 半径按短边的比例上限 4%。
 * 这个数不是随便给的：斑点、毛孔大多是短边的 1%–2%，窗口必须比它大好几倍，
 * 局部方差才会被摊到 eps 以下、a 才会趋近 0。窗口只比斑点大一圈的时候，
 * 斑点自己占满窗口，方差仍然很高，导向滤波会把它当边缘原样留下 —— 磨了个寂寞。
 */
export const RADIUS_RATIO = 0.04;
/** 边缘阈值换算成的灰阶幅度：2–30 级。 */
export const EDGE_SPAN = [2, 30];

export const PRESETS = [
  { key: "none", label: "不磨", strength: 0, radius: 45, edge: 40 },
  { key: "soft", label: "轻磨", strength: 38, radius: 30, edge: 56 },
  { key: "portrait", label: "人像", strength: 64, radius: 50, edge: 44 },
  { key: "doll", label: "塑料感", strength: 92, radius: 70, edge: 22 },
  { key: "grain", label: "只压噪点", strength: 52, radius: 14, edge: 68 },
];

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

/** 缺值回落。`Number(null)` 与 `Number("")` 都是 0，"没给"会变成"给了 0"。 */
function num(v, fallback) {
  if (v === null || v === undefined || v === "") return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

/** 参数归一：三项都夹 0–100，坏值回落 DEFAULT 的对应项。 */
export function normalize(opts) {
  const o = opts ?? {};
  return {
    strength: clamp(Math.round(num(o.strength, DEFAULT.strength)), 0, 100),
    radius: clamp(Math.round(num(o.radius, DEFAULT.radius)), 0, 100),
    edge: clamp(Math.round(num(o.edge, DEFAULT.edge)), 0, 100),
  };
}

/** 什么都不做的判据。必须用原始参数 —— 先 normalize 会把"没给"变成默认值再判。 */
export function isIdentity(opts) {
  if (!opts) return true;
  return num(opts.strength, DEFAULT.strength) <= 0 || num(opts.radius, DEFAULT.radius) <= 0;
}

/** 半径换算成像素：按画面短边的百分比，最细 1 像素，不超过短边一半。 */
export function radiusPx(radius, width, height) {
  const short = Math.max(1, Math.min(width, height));
  const r = Math.round((clamp(radius, 0, 100) / 100) * short * RADIUS_RATIO);
  return clamp(r, MIN_RADIUS_PX, Math.min(MAX_RADIUS_PX, Math.max(1, Math.floor(short / 2))));
}

/** 边缘阈值：滑杆 0–100 映射成 2–30 级灰阶，平方成方差门限（导向滤波的 eps）。 */
export function epsFor(edge) {
  const k = EDGE_SPAN[0] + (clamp(edge, 0, 100) / 100) * (EDGE_SPAN[1] - EDGE_SPAN[0]);
  return k * k;
}

/** 按 key 取预设，找不到返回 null。 */
export function presetOf(key) {
  return PRESETS.find((p) => p.key === key) ?? null;
}

/**
 * 单通道平面，透明像素用最近的实心色补上。返回 null 表示整张全透明，没什么可磨的。
 * 先按行左右各扫一遍，剩下的整行空洞再把最近的非空行搬过来。
 */
function planeOf(data, width, height, ch) {
  const n = width * height;
  const src = new Float64Array(n);
  const solid = new Uint8Array(n);
  let count = 0;
  for (let i = 0; i < n; i++) {
    if (data[i * 4 + 3] !== 0) {
      src[i] = data[i * 4 + ch];
      solid[i] = 1;
      count++;
    }
  }
  if (!count) return null;
  for (let y = 0; y < height; y++) {
    const row = y * width;
    let first = -1;
    let last = -1;
    for (let x = 0; x < width; x++) {
      if (solid[row + x]) {
        if (first < 0) first = x;
        last = x;
      }
    }
    if (last < 0) continue;
    let v = src[row + first];
    for (let x = 0; x < width; x++) {
      if (solid[row + x]) v = src[row + x];
      else src[row + x] = v;
    }
    v = src[row + last];
    for (let x = last; x >= 0; x--) {
      if (solid[row + x]) v = src[row + x];
      else src[row + x] = v;
    }
  }
  for (let y = 0; y < height; y++) {
    let filled = false;
    for (let x = 0; x < width; x++) if (solid[y * width + x]) { filled = true; break; }
    if (filled) continue;
    let up = -1;
    for (let k = y - 1; k >= 0 && up < 0; k--) {
      for (let x = 0; x < width; x++) if (solid[k * width + x]) { up = k; break; }
    }
    if (up < 0) continue;
    src.copyWithin(y * width, up * width, up * width + width);
  }
  return src;
}

/**
 * 盒式均值：横向一趟滑动和写进 tmp，纵向一趟从 tmp 读到 dst。
 * 先横后竖意味着 dst 可以和 src 是同一块缓冲（横趟只读 src、只写 tmp）。
 */
function boxMean(src, dst, tmp, width, height, r) {
  const norm = 1 / (2 * r + 1);
  for (let y = 0; y < height; y++) {
    const row = y * width;
    let sum = 0;
    for (let k = -r; k <= r; k++) sum += src[row + clamp(k, 0, width - 1)];
    for (let x = 0; x < width; x++) {
      tmp[row + x] = sum * norm;
      sum += src[row + clamp(x + r + 1, 0, width - 1)] - src[row + clamp(x - r, 0, width - 1)];
    }
  }
  for (let x = 0; x < width; x++) {
    let sum = 0;
    for (let k = -r; k <= r; k++) sum += tmp[clamp(k, 0, height - 1) * width + x];
    for (let y = 0; y < height; y++) {
      dst[y * width + x] = sum * norm;
      sum += tmp[clamp(y + r + 1, 0, height - 1) * width + x] - tmp[clamp(y - r, 0, height - 1) * width + x];
    }
  }
}

let bufA = null;
let bufB = null;
let bufC = null;
function buffers(n) {
  if (!bufA || bufA.length < n) {
    bufA = new Float64Array(n);
    bufB = new Float64Array(n);
    bufC = new Float64Array(n);
  }
  return [bufA.subarray(0, n), bufB.subarray(0, n), bufC.subarray(0, n)];
}

/**
 * 磨皮。返回是否真的动过像素。
 * @param {Uint8ClampedArray} data
 * @param {number} width
 * @param {number} height
 * @param {{strength?:number, radius?:number, edge?:number}} [opts]
 * @returns {{touched:boolean, radius:number, eps:number}}
 */
export function retouch(data, width, height, opts) {
  const w = width | 0;
  const h = height | 0;
  if (isIdentity(opts) || w < 1 || h < 1) return { touched: false, radius: 0, eps: 0 };
  const o = normalize(opts);
  const r = radiusPx(o.radius, w, h);
  const eps = epsFor(o.edge);
  const n = w * h;
  const k = o.strength / 100;
  const [meanI, meanII, tmp] = buffers(n);
  const aPlane = new Float32Array(n);
  const bPlane = new Float32Array(n);
  const q = new Float32Array(n);
  let touched = false;

  for (let ch = 0; ch < 3; ch++) {
    const src = planeOf(data, w, h, ch);
    if (!src) return { touched: false, radius: r, eps };
    for (let i = 0; i < n; i++) meanII[i] = src[i] * src[i];
    boxMean(src, meanI, tmp, w, h, r);
    boxMean(meanII, meanII, tmp, w, h, r);
    for (let i = 0; i < n; i++) {
      const m = meanI[i];
      const v = meanII[i] - m * m;
      const a = v > 0 ? v / (v + eps) : 0;
      aPlane[i] = a;
      bPlane[i] = m * (1 - a);
    }
    boxMean(aPlane, aPlane, tmp, w, h, r);
    boxMean(bPlane, bPlane, tmp, w, h, r);
    for (let i = 0; i < n; i++) q[i] = aPlane[i] * src[i] + bPlane[i];
    for (let i = 0; i < n; i++) {
      const idx = i * 4 + ch;
      if (data[i * 4 + 3] === 0) continue;
      const now = data[idx];
      const v = clamp(Math.round(now + (q[i] - now) * k), 0, 255);
      if (v !== now) {
        data[idx] = v;
        touched = true;
      }
    }
  }
  return { touched, radius: r, eps };
}
