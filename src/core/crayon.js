// 蜡笔 / 色粉：把画面画成「一支蜡笔在粗纸上涂出来」的样子。
//
// 与相邻几步的边界：
// - 转素描（sketch）走 color-dodge，出来是白底铅笔线，本质是「线条」；
// - 水彩（watercolor）是颜色顺水走、边界积一圈深色，纸纹从颜色里透出来；
// - 油画（oilpaint）是 Kuwahara，块内抹平、边留硬，是不透明的颜料块；
// - 蜡笔要的是「蜡只挂在纸的凸起上」：大片蜡色，中间全是露出来的纸孔，
//   边缘因为蜡被刮过去反而更实。
//
// 三件事必须成立，否则出来的只是一张加了噪声的图：
// 1. 颜色要真的变成「盒子里那几支蜡笔」—— 亮度量化成有限档，同一片天空必须是同一支蓝，
//    而不是每个像素各自微调出来的渐变。
// 2. 露出来的必须是纸，不是透明，也不是原图：蜡笔画的白是纸白。
// 3. 纸齿是算出来的，不是 Math.random() —— 预览、导出、撤销重做必须是同一张图。

export const DEFAULT = { amount: 0, colors: 7, grain: 45, pressure: 62, paper: 78, seed: 9 };

export const MIN_COLORS = 3;
export const MAX_COLORS = 16;
export const MIN_GRAIN = 0;
export const MAX_GRAIN = 100;
export const MIN_PRESSURE = 0;
export const MAX_PRESSURE = 100;
export const MIN_PAPER = 0;
export const MAX_PAPER = 100;

export const PRESETS = [
  { key: "none", label: "不画", amount: 0, colors: 7, grain: 45, pressure: 62, paper: 78, seed: 9 },
  { key: "kid", label: "儿童蜡笔", amount: 100, colors: 5, grain: 62, pressure: 80, paper: 96, seed: 9 },
  { key: "pastel", label: "色粉", amount: 94, colors: 12, grain: 26, pressure: 88, paper: 88, seed: 4 },
  { key: "rough", label: "粗纸重涂", amount: 100, colors: 8, grain: 84, pressure: 76, paper: 70, seed: 21 },
  { key: "old", label: "旧纸", amount: 96, colors: 9, grain: 52, pressure: 58, paper: 32, seed: 15 },
];

/** 蜡笔不是油墨：饱和度要压下来一截，不然像丝网印。 */
const SAT_KEEP = 0.74;
/** 边缘处蜡被刮过去、堆得更实，门槛要降下来。 */
const EDGE_GAIN = 0.6;
/** 多少级亮度差算「一条边」。太小整张图都被当成边。 */
const EDGE_SCALE = 18;
/** 纸齿的幅度：纸齿要真的能挡掉一大半蜡，否则涂出来是一层均匀色，看不出纸。 */
const TOOTH_SPAN = 1.35;
/** 覆盖过渡的宽度：太小是刀切的锯齿，太大边缘糊成雾。 */
const SPAN = 0.22;
/** 压力到门槛的换算：纸齿上限约 0.96，压力 0 时门槛要压过它（一点蜡都不上）。 */
const PRESSURE_K = 1.75;
/** 压力的指数：轻压几乎不上蜡，重压一下子吃满 —— 蜡笔在粗纸上是这个手感，线性太"均匀"。 */
const PRESSURE_CURVE = 1.5;
/** 满压力也留一点门槛：蜡永远填不满纸孔，最凹的地方一定透出纸色。 */
const PRESS_FLOOR = 0.06;
/** 覆盖只有「没涂 / 轻涂 / 半涂 / 涂满」四档 —— 连续的覆盖会让渐变原样透出来，等于没量化。 */
const COVER_LEVELS = 4;
/** 每一档对应的「蜡有多不透明」。涂满必须是 1：蜡压到纸里就是实色，不能还透着纸。 */
const COVER_ALPHA = [0, 0.5, 0.85, 1];

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

function num(v, fallback) {
  if (v === null || v === undefined || v === "") return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

/** 32 位整数哈希，返回 -1..1。用 Math.imul 保证 32 位乘法不丢精度。 */
function noise(x, y, seed) {
  let h = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed, 1442695041);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 2147483648 - 1;
}

/** 参数收敛：全部夹回合法区间，坏值退回默认。 */
export function normalize(opts) {
  const o = opts ?? {};
  const d = DEFAULT;
  return {
    amount: clamp(num(o.amount, d.amount), 0, 100),
    colors: Math.round(clamp(num(o.colors, d.colors), MIN_COLORS, MAX_COLORS)),
    grain: clamp(num(o.grain, d.grain), MIN_GRAIN, MAX_GRAIN),
    pressure: clamp(num(o.pressure, d.pressure), MIN_PRESSURE, MAX_PRESSURE),
    paper: clamp(num(o.paper, d.paper), MIN_PAPER, MAX_PAPER),
    seed: Math.abs(Math.round(num(o.seed, d.seed))) % 100000,
  };
}

/** 只有强度为 0 才算没动过；颜色档数、纸色这些单独改不产生像素变化。 */
export function isIdentity(opts) {
  if (!opts) return true;
  return !(Number(opts.amount) > 0.5);
}

export function presetOf(key) {
  const hit = PRESETS.find((p) => p.key === key);
  const src = hit ?? PRESETS[0];
  return {
    amount: src.amount,
    colors: src.colors,
    grain: src.grain,
    pressure: src.pressure,
    paper: src.paper,
    seed: src.seed,
  };
}

/** 纸色：paper 0 是放久的灰纸，100 是亮白的新纸。 */
export function paperColor(paper = DEFAULT.paper) {
  const k = 0.72 + 0.28 * (clamp(num(paper, DEFAULT.paper), MIN_PAPER, MAX_PAPER) / 100);
  return [246 * k, 242 * k, 231 * k];
}

/**
 * 纸齿：一张「哪里凸、哪里凹」的地图。
 * 细齿按 grain 定格子大小（1–6 像素一颗，硬边不插值 —— 纸齿本来就是硬的），
 * 再叠一层低频不均匀（纸本身厚薄不匀）与一层每像素的高频。
 *
 * 以 0.5 为中心加减，而不是「0.12 + 若干项」—— 后者最低只能到 0.12，
 * 纸齿压不到零，满压力时纸孔就全被蜡填满，纸色一点也透不出来。
 * @returns {Float32Array} 0..1，约 0.5 上下
 */
export function toothMap(width, height, grain, seed) {
  const g = clamp(num(grain, DEFAULT.grain), MIN_GRAIN, MAX_GRAIN);
  const cell = 1 + (g / 100) * 5;
  // 齿的起伏幅度也跟着 grain 走：平纸（grain 小）齿浅、涂上去实；粗纸齿高、纸孔多。
  // 只改格子大小不改幅度的话，粗纸反而更平滑（大块同值、极端值少），纸孔变少 —— 和真纸相反。
  const amp = 0.5 + (g / 100) * 1.05;
  const sd = Math.abs(Math.round(num(seed, DEFAULT.seed))) % 100000;
  const gcols = Math.ceil(width / cell) + 1;
  const grows = Math.ceil(height / cell) + 1;
  const fine = new Float32Array(gcols * grows);
  for (let gy = 0; gy < grows; gy++) {
    for (let gx = 0; gx < gcols; gx++) fine[gy * gcols + gx] = 0.5 + noise(gx, gy, sd) * 0.5;
  }
  // 低频：一格顶 9 个细齿格，管纸的厚薄不匀
  const big = cell * 9;
  const bcols = Math.ceil(width / big) + 1;
  const brows = Math.ceil(height / big) + 1;
  const low = new Float32Array(bcols * brows);
  for (let by = 0; by < brows; by++) {
    for (let bx = 0; bx < bcols; bx++) low[by * bcols + bx] = 0.5 + noise(bx, by, sd + 77) * 0.5;
  }

  const out = new Float32Array(width * height);
  let sum = 0;
  for (let y = 0; y < height; y++) {
    const fy = (y / cell) | 0;
    const by = ((y / big) | 0) * bcols;
    for (let x = 0; x < width; x++) {
      const f = fine[fy * gcols + ((x / cell) | 0)];
      const l = low[by + ((x / big) | 0)];
      const h = noise(x, y, sd + 31) * 0.5 + 0.5;
      const v = 0.5 + ((f - 0.5) * 0.85 + (l - 0.5) * 0.3 + (h - 0.5) * 0.25) * amp;
      out[y * width + x] = v;
      sum += v;
    }
  }
  // 每一张纸齿图都重新对中到 0.5：小尺寸时格子少、随机数凑不满，
  // 均值会自己漂到 0.55 上下 —— 那等于暗地里改了一个压力档，
  // 粗纸反而比平纸实。对中之后「多少蜡上纸」只由齿的起伏幅度决定。
  const shift = 0.5 - sum / out.length;
  for (let i = 0; i < out.length; i++) out[i] = clamp(out[i] + shift, 0, 1);
  return out;
}

/**
 * 画成蜡笔。
 * @param {Uint8ClampedArray} data
 * @param {number} width
 * @param {number} height
 * @param {object} [opts]
 * @returns {{touched:number, colors:number, holes:number, paper:number[]}}
 */
export function crayon(data, width, height, opts) {
  const o = normalize(opts);
  const paperArr = paperColor(o.paper);
  const result = { touched: 0, colors: o.colors, holes: 0, paper: paperArr };
  if (o.amount <= 0.5 || width < 1 || height < 1) return result;
  if (!data || data.length < width * height * 4) return result;

  const tooth = toothMap(width, height, o.grain, o.seed);
  const k = o.amount / 100;
  const steps = o.colors - 1;
  const level = 255 / steps;
  const thrBase = PRESS_FLOOR + Math.pow(1 - o.pressure / 100, PRESSURE_CURVE) * PRESSURE_K;

  // 亮度先整幅算一遍：量化与找边都要用，逐像素重算会翻倍
  const luma = new Float32Array(width * height);
  for (let i = 0, j = 0; i < luma.length; i++, j += 4) {
    luma[i] = data[j] * 0.299 + data[j + 1] * 0.587 + data[j + 2] * 0.114;
  }

  for (let y = 0; y < height; y++) {
    const up = y > 0 ? y - 1 : 0;
    const dn = y < height - 1 ? y + 1 : height - 1;
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      const j = i * 4;
      if (data[j + 3] === 0) continue;

      const L = luma[i];
      // 量化：同一档亮度落成同一支蜡笔，天空才不会碎成一片颗粒渐变。
      // 注意基准换成 q（不是 gain 缩放）：灰阶图上 data[j] 就等于 L，
      // 只乘一个系数的话色相项是 0，量化根本落不到颜色上。
      const q = Math.round(L / level) * level;

      const lf = x > 0 ? luma[i - 1] : L;
      const rt = x < width - 1 ? luma[i + 1] : L;
      const grad = (Math.abs(rt - lf) + Math.abs(luma[dn * width + x] - luma[up * width + x])) * 0.5;
      const edge = clamp(grad / EDGE_SCALE, 0, 1);

      const thr = thrBase * (1 - edge * EDGE_GAIN);
      // 覆盖量化成四档：纸孔（0）、轻涂（半透一半）、半涂、涂满（实色）。
      // 连续覆盖会把原图的渐变原样印出来，那就不叫蜡笔了。
      const raw = clamp((tooth[i] * TOOTH_SPAN - thr) / SPAN, 0, 1);
      const step = raw <= 0.02 ? 0 : Math.max(1, Math.round(raw * (COVER_LEVELS - 1)));
      const m = COVER_ALPHA[step];
      if (step > 0) result.touched++;
      else result.holes++;

      // 蜡色：以量化亮度为基准，只保留（压过饱和度的）色相偏差。
      // 用 q 而不是 L 当底色，同一档的所有像素算出完全相同的蜡色 —— 这才是「有限几支蜡笔」。
      const r = clamp(q + (data[j] - L) * SAT_KEEP, 0, 255);
      const g = clamp(q + (data[j + 1] - L) * SAT_KEEP, 0, 255);
      const b = clamp(q + (data[j + 2] - L) * SAT_KEEP, 0, 255);

      // 蜡层 = 纸色打底、蜡色按这一档的不透明度盖上去。涂满就是纯蜡色，不掺纸。
      // 再整体按强度 k 跟原图混。顺序不能反：先把原图当底的话，step = 0 的纸孔会退回原图，
      // 露出来的就成了照片本身 —— 那不是蜡笔，是加了噪声的图。
      const cr = paperArr[0] + (r - paperArr[0]) * m;
      const cg = paperArr[1] + (g - paperArr[1]) * m;
      const cb = paperArr[2] + (b - paperArr[2]) * m;
      data[j] = data[j] + (cr - data[j]) * k;
      data[j + 1] = data[j + 1] + (cg - data[j + 1]) * k;
      data[j + 2] = data[j + 2] + (cb - data[j + 2]) * k;
    }
  }

  result.holes = result.holes / (width * height);
  return result;
}
