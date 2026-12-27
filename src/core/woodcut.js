/**
 * 木刻版画（woodcut）：把照片刻成一版黑白的木板印。
 *
 * 和另外几个容易混的分工：
 *   半调网点 —— 靠点的大小还原灰阶，点排成规则网屏，像印刷厂
 *   转素描   —— 铅笔那样连续调，只变亮不变黑
 *   抖动减色 —— 用噪点扩散误差，中间调是撒开的点
 *   这个     —— 靠「刻掉还是留下」还原灰阶：中间调是排线，暗部是实块，
 *               线条按木纹走，边上有油墨晕开的毛边
 */

export const DEFAULT = { ink: 0, hatch: 55, grain: 45, bleed: 30, seed: 12 };

export const PRESETS = [
  { key: "none", label: "不刻", ink: 0, hatch: 55, grain: 45, bleed: 30, seed: 12 },
  { key: "light", label: "淡印", ink: 38, hatch: 70, grain: 30, bleed: 20, seed: 12 },
  { key: "classic", label: "木板", ink: 62, hatch: 52, grain: 55, bleed: 34, seed: 7 },
  { key: "heavy", label: "重墨", ink: 82, hatch: 34, grain: 66, bleed: 52, seed: 23 },
  { key: "fine", label: "细刻", ink: 70, hatch: 92, grain: 22, bleed: 12, seed: 41 },
];

export const PAPER = [244, 238, 226];
export const INK = [26, 23, 18];

// 两组排线的方向。真实刻版里这两刀是分别走的：
// 中间调只有一组线，暗到一定程度才补上交叉的另一刀。
const ANGLE_A = -0.62;
const ANGLE_B = 0.78;

export function presetOf(key) {
  const found = PRESETS.find((p) => p.key === key);
  return found ? { ...found } : null;
}

function num(v, fallback) {
  if (v === null || v === undefined || v === "") return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function clamp01(v) {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function smoothstep(x, lo, hi) {
  const t = clamp01((x - lo) / Math.max(1e-6, hi - lo));
  return t * t * (3 - 2 * t);
}

export function normalize(opts) {
  const o = opts ?? {};
  return {
    ink: Math.round(clamp(num(o.ink, 0), 0, 100)),
    hatch: Math.round(clamp(num(o.hatch, DEFAULT.hatch), 0, 100)),
    grain: Math.round(clamp(num(o.grain, DEFAULT.grain), 0, 100)),
    bleed: Math.round(clamp(num(o.bleed, DEFAULT.bleed), 0, 100)),
    seed: Math.round(num(o.seed, DEFAULT.seed)),
  };
}

export function isIdentity(opts) {
  return normalize(opts).ink <= 0;
}

/** 整数哈希：同一个 seed 每次一样，预览与导出对得上。 */
function hash(x, y, seed) {
  let h = Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263) + Math.imul(seed | 0, 2246822519);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}

/** 一维平滑噪声：沿某个方向缓慢起伏，把直线排线推成手刻的样子。 */
function wave(t, seed) {
  const i = Math.floor(t);
  const f = t - i;
  const a = hash(i, 0, seed);
  const b = hash(i + 1, 0, seed);
  const s = f * f * (3 - 2 * f);
  return a + (b - a) * s;
}

/**
 * @param {Uint8ClampedArray} data RGBA
 * @param {number} width
 * @param {number} height
 * @param {object} opts
 * @returns {{touched:boolean}}
 */
export function woodcut(data, width, height, opts) {
  if (isIdentity(opts) || width < 1 || height < 1) return { touched: false };
  const o = normalize(opts);
  const kInk = o.ink / 100;
  const kHatch = o.hatch / 100;
  const kGrain = o.grain / 100;
  const kBleed = o.bleed / 100;

  // 墨量只改中间调往哪偏：纯黑永远是满墨、纯白永远不沾墨。
  // 直接拿亮度当覆盖率，指数 <1 时中间调更黑（墨重），>1 时更白（墨淡）。
  const gamma = 1 / (0.45 + 1.25 * kInk);

  // 排线间距：刻得越细线越密（3 像素一道到 15 像素一道）
  const gapA = 15 - 12 * kHatch;
  const gapB = gapA * 1.34;
  const ca = Math.cos(ANGLE_A);
  const sa = Math.sin(ANGLE_A);
  const cb = Math.cos(ANGLE_B);
  const sb = Math.sin(ANGLE_B);

  const total = width * height;
  const cov = new Float32Array(total);

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = y * width + x;
      const i = idx * 4;
      if (data[i + 3] === 0) continue;

      const dark = 1 - (data[i] * 0.299 + data[i + 1] * 0.587 + data[i + 2] * 0.114) / 255;
      // 目标覆盖率：这一块该盖多少墨
      const c = Math.pow(clamp01(dark), gamma);

      // 主排线：周期里 c 这一段留墨，其余刻掉
      const wobA = (wave(y * 0.05 + x * 0.008, o.seed) - 0.5) * 1.6;
      const ua = (x * ca + y * sa) / gapA + wobA;
      const dutyA = ua - Math.floor(ua) < c ? 1 : 0;

      // 交叉线：暗到六成以上才补第二刀，越暗补得越多
      let line = dutyA;
      if (c > 0.6) {
        const cB = ((c - 0.6) / 0.4) * 0.5;
        const wobB = (wave(y * 0.043 - x * 0.011, o.seed + 61) - 0.5) * 1.6;
        const ub = (x * cb + y * sb) / gapB + wobB;
        if (ub - Math.floor(ub) < cB) line = 1;
      }

      // 浓到八九成就不再是线，整块留墨
      const solid = smoothstep(c, 0.86, 0.97);
      const v = solid + (1 - solid) * line;

      cov[idx] = clamp01(v);
    }
  }

  let field = cov;
  if (kBleed > 0) {
    // 晕墨：先糊一遍覆盖率，再按噪声切一刀 —— 得到毛边，而不是糊成一片灰
    const r = 1 + Math.round(kBleed * 3);
    const tmp = new Float32Array(total);
    const out = new Float32Array(total);
    const denom = r * 2 + 1;
    // 横竖两趟盒式，边界夹取（补零会在画面边上留一圈白框）
    for (let y = 0; y < height; y++) {
      const row = y * width;
      for (let x = 0; x < width; x++) {
        let s = 0;
        for (let k = -r; k <= r; k++) {
          const xx = x + k < 0 ? 0 : x + k >= width ? width - 1 : x + k;
          s += cov[row + xx];
        }
        tmp[row + x] = s / denom;
      }
    }
    for (let x = 0; x < width; x++) {
      for (let y = 0; y < height; y++) {
        let s = 0;
        for (let k = -r; k <= r; k++) {
          const yy = y + k < 0 ? 0 : y + k >= height ? height - 1 : y + k;
          s += tmp[yy * width + x];
        }
        out[y * width + x] = s / denom;
      }
    }
    field = out;
  }

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = y * width + x;
      const i = idx * 4;
      if (data[i + 3] === 0) continue;

      let v = field[idx];

      if (kBleed > 0) {
        // 纸纤维吸墨不匀：阈值上加噪声，边缘就毛了。
        // 全墨与全白的地方不加 —— 实块中央不该长出白点。
        const n = (hash(x, y, o.seed + 211) - 0.5) * kBleed * 0.55;
        v = clamp01(v + n * (v > 0.04 && v < 0.96 ? 1 : 0.15));
      }

      // 木纹：顺着年轮刻出的细沟，从墨里挖白
      if (kGrain > 0) {
        const gu = (x * 0.55 + y * 0.83) * 0.09 + wave(y * 0.02 + x * 0.004, o.seed + 137) * 2.2;
        const gv = gu - Math.floor(gu);
        const groove = gv < 0.12 ? 1 - gv / 0.12 : 0;
        v *= 1 - groove * kGrain * 0.8;
      }

      // 纸面本身有纤维，不是纯色
      const fiber = (hash(x, y, o.seed + 307) - 0.5) * 6;
      const pr = PAPER[0] + fiber;
      const pg = PAPER[1] + fiber * 0.94;
      const pb = PAPER[2] + fiber * 0.86;

      data[i] = pr + (INK[0] - pr) * v;
      data[i + 1] = pg + (INK[1] - pg) * v;
      data[i + 2] = pb + (INK[2] - pb) * v;
    }
  }

  return { touched: true };
}
