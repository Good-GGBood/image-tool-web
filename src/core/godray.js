// 丁达尔光束（god rays / 体积光）：光从画面里的一个亮点出发，
// 穿过树隙、窗棂、云缝，在空气里被灰尘和水汽散射成一条条看得见的柱子。
//
// 这里用屏幕空间的径向散射近似，不追真实光路：把亮的地方挑成一张遮罩，
// 然后让每个像素沿着指向光源的方向往回采样这张遮罩，累加起来就是
// 「从那儿一路散过来的光」。角向再乘一层噪声，柱子的边界就有了。
//
// 几个必须知道的约束：
//   1. 光源只有一个（取最亮区域的中心）。真实场景里多个光源会各自散射，
//      屏幕空间近似做不到分离，会糊成一团。
//   2. 光束是低频率的东西，先缩图再算，放大回原尺寸。否则 12MP 上
//      每像素三十几次采样，导出要好几秒。
//   3. 缩放比例必须从图片尺寸算、不能从小样算，否则预览与导出的柱子粗细不一致。

export const DEFAULT = {
  // 默认必须是不动：这个对象是工作区的初始状态，写非零值等于给每张图偷偷加一层雾光
  strength: 0, // 0–100，光束的亮度
  length: 60, // 0–100，柱子能伸多长（相对画面短边）
  threshold: 78, // 0–100，多亮才算光源
  scatter: 45, // 0–100，柱子有多「散」——越高越糊、越低越像刀切
  seed: 12, // 柱子形状的随机种子
};

export const MIN_THRESHOLD = 40;
export const MAX_THRESHOLD = 99;
export const SAMPLES = 28;
/** 计算尺度上限：短边超过这个值就先缩图。 */
export const WORK_SHORT = 720;

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

/** 缺值回落。`Number(null)` 与 `Number("")` 都是 0，"没给"会变成"给了 0"。 */
function num(v, fallback) {
  if (v === null || v === undefined || v === "") return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

export function normalize(opts) {
  const o = opts ?? {};
  return {
    strength: clamp(Math.round(num(o.strength, DEFAULT.strength)), 0, 100),
    length: clamp(Math.round(num(o.length, DEFAULT.length)), 0, 100),
    threshold: clamp(Math.round(num(o.threshold, DEFAULT.threshold)), MIN_THRESHOLD, MAX_THRESHOLD),
    scatter: clamp(Math.round(num(o.scatter, DEFAULT.scatter)), 0, 100),
    seed: Math.round(num(o.seed, DEFAULT.seed)),
  };
}

export function isIdentity(opts) {
  const o = opts ?? {};
  return num(o.strength, DEFAULT.strength) <= 0 || num(o.length, DEFAULT.length) <= 0;
}

export const PRESETS = [
  { key: "none", label: "不发光", strength: 0, length: 60, threshold: 78, scatter: 45, seed: 12 },
  { key: "soft", label: "薄雾", strength: 34, length: 45, threshold: 86, scatter: 62, seed: 12 },
  { key: "forest", label: "林间", strength: 62, length: 72, threshold: 80, scatter: 38, seed: 7 },
  { key: "window", label: "窗光", strength: 74, length: 58, threshold: 74, scatter: 24, seed: 21 },
  { key: "drama", label: "戏剧光", strength: 92, length: 88, threshold: 68, scatter: 16, seed: 33 },
];

export function presetOf(key) {
  return PRESETS.find((p) => p.key === key) ?? null;
}

/** 计算尺度：短边超过 WORK_SHORT 就按整数倍缩。 */
export function workScale(width, height) {
  const short = Math.min(width, height);
  if (!(short > 0)) return 1;
  return Math.max(1, Math.round(short / WORK_SHORT));
}

/** 柱子能伸多长（输出坐标像素）。按短边折算，跟导出尺寸成比例。 */
export function reachOf(length, width, height) {
  if (!(width > 0) || !(height > 0)) return 0;
  return (clamp(length, 0, 100) / 100) * Math.min(width, height) * 0.9;
}

/**
 * 找光源：把画面切成 4×4 的粗格，取「格内最亮值 × 格内亮度占比」最高的那一格，
 * 再在这一格里算亮部重心。用格子是为了让一片均匀的亮天空不至于把中心拉到画面正中
 * （那样所有柱子都会从中间放射，假得离谱）。
 */
export function centerOf(data, width, height, threshold) {
  const cut = (clamp(threshold, MIN_THRESHOLD, MAX_THRESHOLD) / 100) * 255;
  const gx = 4;
  const gy = 4;
  let best = -1;
  let bestCell = 0;
  const sum = new Float64Array(gx * gy);
  const count = new Float64Array(gx * gy);
  const peak = new Float64Array(gx * gy);
  for (let y = 0; y < height; y++) {
    const cy = Math.min(gy - 1, ((y / height) * gy) | 0);
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      if (data[i + 3] === 0) continue;
      const l = data[i] * 0.299 + data[i + 1] * 0.587 + data[i + 2] * 0.114;
      const c = cy * gx + Math.min(gx - 1, ((x / width) * gx) | 0);
      sum[c] += l;
      count[c] += 1;
      if (l > peak[c]) peak[c] = l;
    }
  }
  for (let c = 0; c < gx * gy; c++) {
    if (!count[c]) continue;
    const share = sum[c] / count[c] / 255;
    const hot = peak[c] / 255;
    if (hot < cut / 255) continue;
    const score = hot * hot * share;
    if (score > best) {
      best = score;
      bestCell = c;
    }
  }
  if (best < 0) return null;
  const bx = bestCell % gx;
  const by = (bestCell / gx) | 0;
  const x0 = Math.floor((bx * width) / gx);
  const x1 = Math.min(width, Math.floor(((bx + 1) * width) / gx));
  const y0 = Math.floor((by * height) / gy);
  const y1 = Math.min(height, Math.floor(((by + 1) * height) / gy));
  let sw = 0;
  let sx = 0;
  let sy = 0;
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const i = (y * width + x) * 4;
      if (data[i + 3] === 0) continue;
      const l = data[i] * 0.299 + data[i + 1] * 0.587 + data[i + 2] * 0.114;
      if (l < cut) continue;
      const w = l - cut + 1;
      sw += w;
      sx += x * w;
      sy += y * w;
    }
  }
  if (!(sw > 0)) return null;
  return { x: sx / sw, y: sy / sw };
}

function hash(x, y, seed) {
  let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263) ^ Math.imul(seed | 0, 2246822519);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** 一维平滑噪声：柱子粗细由角度分桶决定，桶与桶之间线性插值，免得出现硬扇区边界。 */
function angleNoise(t, seed, buckets) {
  const n = Math.max(8, buckets);
  const f = t * n;
  const i = Math.floor(f);
  const k = f - i;
  const s = k * k * (3 - 2 * k);
  const a = hash(((i % n) + n) % n, 1, seed);
  const b = hash((((i + 1) % n) + n) % n, 1, seed);
  return a + (b - a) * s;
}

function shrink(data, width, height, k) {
  if (k <= 1) return { data: new Uint8ClampedArray(data), width, height };
  const w = Math.max(1, Math.floor(width / k));
  const h = Math.max(1, Math.floor(height / k));
  const out = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      let solid = 0;
      for (let yy = 0; yy < k; yy++) {
        const sy = y * k + yy;
        if (sy >= height) break;
        for (let xx = 0; xx < k; xx++) {
          const sx = x * k + xx;
          if (sx >= width) break;
          const i = (sy * width + sx) * 4;
          a += data[i + 3];
          if (data[i + 3] === 0) continue;
          r += data[i];
          g += data[i + 1];
          b += data[i + 2];
          solid++;
        }
      }
      const n = k * k;
      const o = (y * w + x) * 4;
      // 颜色只按不透明像素平均：把透明当黑会把柱子的根部拖灰
      out[o] = solid ? r / solid : 0;
      out[o + 1] = solid ? g / solid : 0;
      out[o + 2] = solid ? b / solid : 0;
      out[o + 3] = a / n;
    }
  }
  return { data: out, width: w, height: h };
}

function grow(src, sw, sh, width, height) {
  const out = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    const fy = Math.min(sh - 1, Math.max(0, (y + 0.5) * (sh / height) - 0.5));
    const y0 = Math.floor(fy);
    const y1 = Math.min(sh - 1, y0 + 1);
    const wy = fy - y0;
    for (let x = 0; x < width; x++) {
      const fx = Math.min(sw - 1, Math.max(0, (x + 0.5) * (sw / width) - 0.5));
      const x0 = Math.floor(fx);
      const x1 = Math.min(sw - 1, x0 + 1);
      const wx = fx - x0;
      const o = (y * width + x) * 4;
      for (let c = 0; c < 4; c++) {
        const a = src[(y0 * sw + x0) * 4 + c];
        const b = src[(y0 * sw + x1) * 4 + c];
        const d = src[(y1 * sw + x0) * 4 + c];
        const e = src[(y1 * sw + x1) * 4 + c];
        out[o + c] = (a + (b - a) * wx) * (1 - wy) + (d + (e - d) * wx) * wy;
      }
    }
  }
  return out;
}

/**
 * 主函数。就地改 `data`（RGBA 的 Uint8ClampedArray）。
 * @returns {{touched:boolean, center:{x:number,y:number}|null, samples:number, scale:number}}
 */
export function godray(data, width, height, opts) {
  if (isIdentity(opts) || !(width > 0) || !(height > 0)) return { touched: false, center: null, samples: 0, scale: 1 };
  const o = normalize(opts);
  const scale = workScale(width, height);
  const small = shrink(data, width, height, scale);
  const sw = small.width;
  const sh = small.height;
  const src = small.data;
  const center = centerOf(src, sw, sh, o.threshold);
  if (!center) return { touched: false, center: null, samples: 0, scale };

  const cut = (o.threshold / 100) * 255;
  const span = Math.max(1, 255 - cut);
  // 光源颜色：从中心那一小块里取平均色，柱子跟着光源的色温走
  let cr = 0;
  let cg = 0;
  let cb = 0;
  let cn = 0;
  const rr = Math.max(1, Math.round(Math.min(sw, sh) * 0.03));
  for (let y = Math.max(0, Math.round(center.y) - rr); y < Math.min(sh, Math.round(center.y) + rr); y++) {
    for (let x = Math.max(0, Math.round(center.x) - rr); x < Math.min(sw, Math.round(center.x) + rr); x++) {
      const i = (y * sw + x) * 4;
      const l = src[i] * 0.299 + src[i + 1] * 0.587 + src[i + 2] * 0.114;
      if (l < cut) continue;
      cr += src[i];
      cg += src[i + 1];
      cb += src[i + 2];
      cn++;
    }
  }
  if (cn) {
    cr /= cn;
    cg /= cn;
    cb /= cn;
  } else {
    cr = 255;
    cg = 244;
    cb = 214;
  }

  // 遮罩：过线的亮部按 smoothstep 起坡，勉强过线的几乎不出柱子
  const mask = new Float32Array(sw * sh);
  for (let p = 0; p < sw * sh; p++) {
    const i = p * 4;
    const l = src[i] * 0.299 + src[i + 1] * 0.587 + src[i + 2] * 0.114;
    const k = clamp((l - cut) / span, 0, 1);
    mask[p] = k * k * (3 - 2 * k);
  }

  const reach = reachOf(o.length, sw, sh);
  const kAmount = o.strength / 100;
  // 散射：步长越大越糊。0 时几乎是硬边扇区，100 时能糊成一团雾
  const stepLen = reach / SAMPLES;
  const decay = 0.35 + (o.scatter / 100) * 1.25;
  const buckets = Math.round(160 - (o.scatter / 100) * 130);

  const add = new Float32Array(sw * sh);
  // 衰减按「柱子长度」算，不按画面对角线：按对角线算的话，柱子长度设 60
  // 而画面很宽时，光走到一半就没了，参数与观感对不上号
  const farRef = Math.max(1, reach);
  const twoPi = Math.PI * 2;
  for (let y = 0; y < sh; y++) {
    for (let x = 0; x < sw; x++) {
      const p = y * sw + x;
      if (src[p * 4 + 3] === 0) continue;
      const dx = center.x - (x + 0.5);
      const dy = center.y - (y + 0.5);
      // 用 sqrt 不用 hypot：两个参数的 hypot 走了防溢出的慢路径，这里坐标范围小用不上
      const dist = Math.sqrt(dx * dx + dy * dy);
      if (dist < 1) continue;
      // 离光源越远，柱子越淡（光走的路越长）。用 1/(1+t²) 而不是线性截断：
      // 线性截断会在「刚好走到头」的地方出现一圈硬边，看着像套了个圆环
      const ft = dist / farRef;
      const far = 1 / (1 + ft * ft);
      let acc = 0;
      let norm = 0;
      for (let s = 1; s <= SAMPLES; s++) {
        const t = (s / SAMPLES) * decay;
        // 沿指向光源的方向走 stepLen × s，走到哪读到哪（夹取，越界按边缘算）
        const px = clamp(Math.round(x + (dx / dist) * stepLen * s), 0, sw - 1);
        const py = clamp(Math.round(y + (dy / dist) * stepLen * s), 0, sh - 1);
        const w = 1 - t * 0.45;
        acc += mask[py * sw + px] * w;
        norm += w;
      }
      const lit = norm > 0 ? acc / norm : 0;
      // 角向噪声：柱子沿角度分桶，加一点半径方向的变化，免得每根柱子从头到尾一样粗
      const ang = (Math.atan2(dy, dx) + Math.PI) / twoPi;
      const n1 = angleNoise(ang, o.seed, buckets);
      const n2 = angleNoise(ang, o.seed + 71, Math.max(10, Math.round(buckets * 0.4)));
      const mixed = clamp(n1 * 0.72 + n2 * 0.28, 0, 1);
      // 柱子的明暗差得拉开：直接拿噪声当系数（0.12–1.9 倍）才看得见一道一道，
      // 否则整片只是一团均匀的雾 —— 那跟「光晕」就分不出来了。
      const beam = 0.12 + 1.9 * Math.pow(mixed, 1.35);
      const soft = 1 - o.scatter / 100;
      const shaped = beam * soft + (0.12 + 1.9 * 0.5) * (1 - soft) * 0.55;
      add[p] = Math.pow(lit, 0.75) * far * shaped * kAmount;
    }
  }

  const smallOut = new Uint8ClampedArray(sw * sh * 4);
  for (let p = 0; p < sw * sh; p++) {
    const i = p * 4;
    const k = add[p];
    if (k <= 0.001) {
      smallOut[i] = src[i];
      smallOut[i + 1] = src[i + 1];
      smallOut[i + 2] = src[i + 2];
      smallOut[i + 3] = src[i + 3];
      continue;
    }
    // 光是加在画面上的，不是替换：柱子落在暗处才看得见，落在亮处几乎不增
    const lift = k * 255;
    smallOut[i] = Math.min(255, src[i] + lift * (cr / 255));
    smallOut[i + 1] = Math.min(255, src[i + 1] + lift * (cg / 255));
    smallOut[i + 2] = Math.min(255, src[i + 2] + lift * (cb / 255));
    smallOut[i + 3] = src[i + 3];
  }

  const full = grow(smallOut, sw, sh, width, height);
  let changed = 0;
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] === 0) continue;
    const dr = full[i] - data[i];
    const dg = full[i + 1] - data[i + 1];
    const db = full[i + 2] - data[i + 2];
    if (dr || dg || db) {
      data[i] = full[i];
      data[i + 1] = full[i + 1];
      data[i + 2] = full[i + 2];
      changed++;
    }
  }
  return { touched: changed > 0, center: { x: center.x / sw, y: center.y / sh }, samples: SAMPLES, scale };
}
