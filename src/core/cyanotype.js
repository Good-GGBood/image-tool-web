/**
 * 蓝晒印相（cyanotype）：把照片做成一张 1842 年的铁氰印相。
 *
 * 这个工艺的化学是真的：柠檬酸铁铵 + 铁氰化钾涂在纸上，紫外光一照，三价铁被还原，
 * 和铁氰根络合成**普鲁士蓝** `Fe4[Fe(CN)6]3`，水洗掉没反应的盐，蓝色就留在纸纤维里。
 * 成品的样子也由这套化学决定，不是随便染个蓝：
 *   1. **纸是白的、蓝只在线条里** —— 没照到光的地方盐被水洗走了，纸本身是白的；
 *   2. **深蓝会「堵」** —— 曝光量过了某条线之后密度上不去，最暗处是发黑的藏青，
 *      而不是纯黑，也不是饱和的宝蓝；
 *   3. **淡的地方分得开** —— 高光区（薄薄一层蓝）层次最长，这是铁盐印相最好看的地方；
 *   4. **纸纤维会露出来** —— 蓝是沉在纤维里的，浅色调处能看到纸的颗粒；
 *   5. **边是手涂的** —— 刷子刷到哪儿蓝就到哪儿，边界是不规则的，外面还是白纸。
 *
 * 和另外几个容易混的分工：
 *   分色调   —— 按亮度给整幅染一个偏色，颜色均匀、随时能反悔，是「调色」
 *   老照片做旧 —— 褪色 + 泛黄 + 划痕，是「放了三十年的照片」
 *   木刻版画 —— 靠刻掉还是留下还原灰阶，中间调是排线，是「黑墨」
 *   这个     —— 一条铁盐印相的密度曲线，加纸纤维和手涂边，是「一整道工艺」
 */

export const DEFAULT = {
  amount: 0,
  exposure: 0,
  contrast: 55,
  paper: 40,
  fiber: 35,
  brush: 30,
  seed: 12,
};

export const PRESETS = [
  { key: "none", label: "不印", amount: 0, exposure: 0, contrast: 55, paper: 40, fiber: 35, brush: 30, seed: 12 },
  { key: "pale", label: "淡印", amount: 100, exposure: -22, contrast: 30, paper: 52, fiber: 46, brush: 34, seed: 12 },
  { key: "classic", label: "标准", amount: 100, exposure: 0, contrast: 55, paper: 40, fiber: 35, brush: 30, seed: 7 },
  { key: "deep", label: "深蓝", amount: 100, exposure: 26, contrast: 72, paper: 32, fiber: 26, brush: 26, seed: 21 },
  { key: "sun", label: "晒过了", amount: 100, exposure: 58, contrast: 92, paper: 22, fiber: 18, brush: 44, seed: 33 },
];

export const MIN_EXPOSURE = -100;
export const MAX_EXPOSURE = 100;
export const MIN_CONTRAST = 0;
export const MAX_CONTRAST = 100;
export const MIN_PAPER = 0;
export const MAX_PAPER = 100;
export const MIN_FIBER = 0;
export const MAX_FIBER = 100;
export const MIN_BRUSH = 0;
export const MAX_BRUSH = 100;
export const MAX_SEED = 99;

/** 生纸的底色：没用过的蓝晒纸是暖白，不是 255。 */
export const PAPER_BASE = [247, 245, 238];

/**
 * 普鲁士蓝的密度条：从「纸」到「晒过头的藏青」。
 *
 * 六个停靠点是拿真的蓝晒印相取色定的。中间那几档偏青绿一点点 ——
 * 普鲁士蓝在薄层时透出纸的黄，看起来是灰蓝；厚了才发红发黑。
 * 直接按「越暗越蓝」插值会得到一根饱和的宝蓝色带，那不是这个工艺的颜色。
 */
export const RAMP = [
  [0.0, 247, 245, 238],
  [0.14, 213, 227, 237],
  [0.32, 141, 178, 202],
  [0.53, 66, 116, 158],
  [0.76, 26, 62, 105],
  [1.0, 10, 22, 43],
];

/** 涂层里最低的一点蓝：涂过药的纸就算没曝光也不是纯白。 */
const STAIN = 0.045;

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

function num(v, fallback) {
  if (v === null || v === undefined || v === "") return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

export function normalize(opts) {
  const src = opts ?? {};
  return {
    amount: clamp(num(src.amount, 0), 0, 100),
    exposure: clamp(num(src.exposure, 0), MIN_EXPOSURE, MAX_EXPOSURE),
    contrast: clamp(num(src.contrast, 55), MIN_CONTRAST, MAX_CONTRAST),
    paper: clamp(num(src.paper, 40), MIN_PAPER, MAX_PAPER),
    fiber: clamp(num(src.fiber, 35), MIN_FIBER, MAX_FIBER),
    brush: clamp(num(src.brush, 30), MIN_BRUSH, MAX_BRUSH),
    seed: clamp(Math.round(num(src.seed, 12)), 0, MAX_SEED),
  };
}

export function isIdentity(opts) {
  return !(normalize(opts).amount > 0.5);
}

export function presetOf(key) {
  const found = PRESETS.find((p) => p.key === key);
  return found ? { ...found } : null;
}

/** 密度条的插值。`d` 在 0（纸）到 1（晒透）之间。 */
export function rampAt(d) {
  const t = clamp(Number(d) || 0, 0, 1);
  for (let i = 1; i < RAMP.length; i++) {
    const hi = RAMP[i];
    if (t <= hi[0]) {
      const lo = RAMP[i - 1];
      const span = hi[0] - lo[0] || 1;
      const k = (t - lo[0]) / span;
      return [
        lo[1] + (hi[1] - lo[1]) * k,
        lo[2] + (hi[2] - lo[2]) * k,
        lo[3] + (hi[3] - lo[3]) * k,
      ];
    }
  }
  const last = RAMP[RAMP.length - 1];
  return [last[1], last[2], last[3]];
}

/**
 * 密度曲线：把亮度换成「沉下去多少蓝」。
 *
 * `t = 1 - luma/255`，白纸是 0、全黑是 1。
 * 曝光整体推 t；反差是 `t^gamma`，gamma 越小中间调越沉（反差越大）。
 * **gamma 只有 0.6–1.9 这一段**：再小整幅就糊成一块藏青，再大高光就一点蓝都不剩，
 * 那已经不是蓝晒，是「灰度图染蓝」。
 */
export function gammaOf(contrast) {
  return 1.9 - clamp(num(contrast, 55), MIN_CONTRAST, MAX_CONTRAST) * 0.013;
}

export function densityAt(luma, opts) {
  const o = normalize(opts);
  const y = clamp(num(luma, 0), 0, 255) / 255;
  let t = 1 - y + (o.exposure / 100) * 0.42;
  t = clamp(t, 0, 1);
  const d = Math.pow(t, gammaOf(o.contrast));
  return clamp(STAIN + (1 - STAIN) * d, 0, 1);
}

function hash2(x, y, seed) {
  let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263) ^ Math.imul(seed | 0, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}

function noise2(x, y, cell, seed) {
  const fx = x / cell;
  const fy = y / cell;
  const x0 = Math.floor(fx);
  const y0 = Math.floor(fy);
  const tx = fx - x0;
  const ty = fy - y0;
  const sx = tx * tx * (3 - 2 * tx);
  const sy = ty * ty * (3 - 2 * ty);
  const a = hash2(x0, y0, seed);
  const b = hash2(x0 + 1, y0, seed);
  const c = hash2(x0, y0 + 1, seed);
  const e = hash2(x0 + 1, y0 + 1, seed);
  return a + (b - a) * sx + (c - a) * sy + (a - b - c + e) * sx * sy;
}

/**
 * 蓝晒。
 *
 * `data` 是 RGBA 的 `Uint8ClampedArray`，就地改写，返回 `{ touched, ink, edge }`：
 * - `touched` 实际改过的像素数；
 * - `ink` 平均密度（0–1），面板拿它显示「墨有多深」；
 * - `edge` 手涂边占画面宽度的比例（0–1），没开手涂边就是 0。
 */
export function cyanotype(data, width, height, opts) {
  const o = normalize(opts);
  const w = Math.max(0, width | 0);
  const h = Math.max(0, height | 0);
  if (!data || w < 1 || h < 1 || data.length < w * h * 4) {
    return { touched: 0, ink: 0, edge: 0 };
  }
  if (!(o.amount > 0.5)) return { touched: 0, ink: 0, edge: 0 };

  const short = Math.min(w, h);
  const gain = o.amount / 100;
  const gamma = gammaOf(o.contrast);
  const shift = (o.exposure / 100) * 0.42;
  const paperWarm = o.paper / 100;
  const fiberAmp = (o.fiber / 100) * 26;
  const wantFiber = fiberAmp > 0.5;
  const brushBand = (o.brush / 100) * short * 0.085;
  const wantBrush = brushBand > 0.5;
  const mottleAmp = (o.brush / 100) * 0.32;
  const seed = o.seed;

  // 纸基色：paper 拉高时更暖、更低时更冷（纸厂不同，色调不一样）
  const pr = PAPER_BASE[0] + paperWarm * 6;
  const pg = PAPER_BASE[1] + paperWarm * 1;
  const pb = PAPER_BASE[2] - paperWarm * 12;

  let touched = 0;
  let inkSum = 0;

  for (let y = 0; y < h; y++) {
    const rowBase = y * w;
    for (let x = 0; x < w; x++) {
      const p = (rowBase + x) << 2;
      const a = data[p + 3];
      if (a === 0) continue;

      const r0 = data[p];
      const g0 = data[p + 1];
      const b0 = data[p + 2];
      const luma = r0 * 0.299 + g0 * 0.587 + b0 * 0.114;

      let t = 1 - luma / 255 + shift;
      t = t < 0 ? 0 : t > 1 ? 1 : t;
      let d = Math.pow(t, gamma);
      d = STAIN + (1 - STAIN) * d;

      // 刷子涂不匀：低频起伏乘在密度上，只在大片平涂的地方看得出来
      if (mottleAmp > 0.5) {
        d *= 1 + (noise2(x, y, short * 0.11 + 6, seed + 17) - 0.5) * mottleAmp;
        if (d < 0) d = 0;
        else if (d > 1) d = 1;
      }

      const base = rampAt(d);
      let nr = base[0];
      let ng = base[1];
      let nb = base[2];

      // 纸色：亮部薄薄一层蓝下面透出的是纸，纸是暖白还是冷白，亮部就跟着偏
      if (paperWarm > 0.001) {
        const k = paperWarm * Math.pow(1 - d, 1.6);
        nr += (pr - PAPER_BASE[0]) * k;
        ng += (pg - PAPER_BASE[1]) * k;
        nb += (pb - PAPER_BASE[2]) * k;
      }

      // 纸纤维：蓝沉在纤维里，浅色调处露出来；深蓝处纤维被盖住
      if (wantFiber) {
        const n1 = noise2(x, y, 2.6, seed);
        const n2 = noise2(x, y, 11.3, seed + 5);
        const amp = fiberAmp * (1 - d) * (1 - d);
        const fiber = (n1 * 0.62 + n2 * 0.38 - 0.5) * amp;
        nr += fiber;
        ng += fiber;
        nb += fiber * 0.8;
      }

      // 手涂边：涂层边界不规则，外面还是生纸
      let keep = 1;
      if (wantBrush) {
        const dist = Math.min(x, y, w - 1 - x, h - 1 - y);
        if (dist < brushBand * 1.9) {
          const wob = (noise2(x, y, short * 0.05 + 4, seed + 31) - 0.5) * brushBand * 0.95
            + (noise2(x, y, 6.5, seed + 41) - 0.5) * brushBand * 0.22;
          const edge = dist - brushBand + wob;
          keep = edge <= 0 ? 0 : edge >= brushBand * 0.55 ? 1 : 1 - Math.pow(1 - edge / (brushBand * 0.55), 2);
          if (keep < 1) {
            const paperEdge = 1 - Math.min(1, d * 1.6);
            nr = nr * keep + (pr + (nr - pr) * 0.12 * paperEdge) * (1 - keep);
            ng = ng * keep + (pg + (ng - pg) * 0.12 * paperEdge) * (1 - keep);
            nb = nb * keep + (pb + (nb - pb) * 0.12 * paperEdge) * (1 - keep);
          }
        }
      }

      nr = nr < 0 ? 0 : nr > 255 ? 255 : nr;
      ng = ng < 0 ? 0 : ng > 255 ? 255 : ng;
      nb = nb < 0 ? 0 : nb > 255 ? 255 : nb;

      const vr = Math.round(r0 + (nr - r0) * gain);
      const vg = Math.round(g0 + (ng - g0) * gain);
      const vb = Math.round(b0 + (nb - b0) * gain);
      if (vr !== r0 || vg !== g0 || vb !== b0) {
        data[p] = vr;
        data[p + 1] = vg;
        data[p + 2] = vb;
        touched++;
      }
      inkSum += d;
    }
  }

  const total = w * h;
  return {
    touched,
    ink: total > 0 ? inkSum / total : 0,
    edge: wantBrush ? clamp((brushBand * 1.9) / Math.max(1, short / 2), 0, 1) : 0,
  };
}
