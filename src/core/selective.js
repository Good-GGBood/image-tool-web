/**
 * 可选颜色：按「哪一个颜色范围」分别增减青、品、黄、黑四色墨量。
 *
 * 与几个近邻的分工：
 * - `colorbalance` 按明暗三段（阴影/中间调/高光）推 RGB —— 判据是亮度，不是颜色；
 * - `replace` 把一整片颜色换成另一种 —— 是替换，不是「单独把红里的黄调少一点」；
 * - `hue` / `hsl` 整体转色相 —— 一动全图一起动。
 *
 * 这里做的是印刷厂校色那件事：九个范围（红、黄、绿、青、蓝、洋红、白、中性色、黑）
 * 各自有四条滑杆，只动落在这个范围里的像素。红色太闷就把「红」里的黄压 20，
 * 天空偏紫就把「蓝」里的洋红减 15，脸的暗部发青就单独调「黑」的品红 —— 互不牵连。
 *
 * 三条必须成立：
 * 1. 范围是**软权重**不是硬切。硬切会在两种颜色的交界上切出一条锯齿，看起来像
 *    8 位色的色阶断裂；这里每个范围都按色相距离做钟形衰减，相邻范围自然重叠。
 * 2. **加墨没有物理限制，减墨受「本来有多少墨」限制**。纯红的青版本来就是 0，
 *    再减也减不出东西来 —— 所以减墨时按现有量缩放，加墨时照加。反过来的话，
 *    往纯红上加青会把整块压暗成脏红，那不叫调色。
 * 3. 亮度**一个数都不改**。CMYK 四色动完之后按原来的亮度反推回去 —— 印刷校色只
 *    调墨量，明暗是另一根轴（那是色阶、曲线的事）。
 *
 * 零 DOM 依赖，可在 Node 里直接跑。
 */

/** 九个颜色范围，顺序就是面板上的顺序 */
export const RANGES = [
  ["red", "红"],
  ["yellow", "黄"],
  ["green", "绿"],
  ["cyan", "青"],
  ["blue", "蓝"],
  ["magenta", "洋红"],
  ["white", "白"],
  ["neutral", "中性色"],
  ["black", "黑"],
];

/** 六条 CMYK 轴的标签，面板里当滑杆名 */
export const INKS = [
  ["cyan", "青"],
  ["magenta", "品"],
  ["yellow", "黄"],
  ["black", "黑"],
];

const ZERO4 = () => [0, 0, 0, 0];

export const DEFAULT = {
  amount: 0,
  red: ZERO4(),
  yellow: ZERO4(),
  green: ZERO4(),
  cyan: ZERO4(),
  blue: ZERO4(),
  magenta: ZERO4(),
  white: ZERO4(),
  neutral: ZERO4(),
  black: ZERO4(),
};

export const MAX_SHIFT = 100;

/** 色相权重衰减到零的地方（度）。60 让相邻两个范围刚好在中点交接 */
const HUE_HALF = 60;

/** 低于这个饱和度基本是灰的，六个彩色范围就不该认领它 */
const SAT_FLOOR = 0.06;
const SAT_FULL = 0.26;

/** 减墨时「本来有多少墨」的参考量：低于它按比例少减 */
const INK_REF = 0.35;

const EPS = 1e-6;

function clamp(v, lo, hi) {
  return Math.min(hi, Math.max(lo, v));
}

function clamp01(v) {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function num(v, fallback) {
  if (v === null || v === undefined || v === "") return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function smoothstep(v, a, b) {
  if (a === b) return v < a ? 0 : 1;
  const t = clamp01((v - a) / (b - a));
  return t * t * (3 - 2 * t);
}

function pair(src) {
  if (!Array.isArray(src) || src.length < 4) return ZERO4();
  return [
    Math.round(clamp(num(src[0], 0), -MAX_SHIFT, MAX_SHIFT)),
    Math.round(clamp(num(src[1], 0), -MAX_SHIFT, MAX_SHIFT)),
    Math.round(clamp(num(src[2], 0), -MAX_SHIFT, MAX_SHIFT)),
    Math.round(clamp(num(src[3], 0), -MAX_SHIFT, MAX_SHIFT)),
  ];
}

export function normalize(opts) {
  const src = opts && typeof opts === "object" ? opts : {};
  const out = { amount: Math.round(clamp(num(src.amount, DEFAULT.amount), 0, 100)) };
  for (const [key] of RANGES) out[key] = pair(src[key]);
  return out;
}

/** 九组四色全是 0（或强度 0）时是原样 */
export function isIdentity(opts) {
  const o = normalize(opts);
  if (o.amount <= 0) return true;
  for (const [key] of RANGES) {
    for (const v of o[key]) if (v !== 0) return false;
  }
  return true;
}

/** 这一组是不是全零 —— 面板上用来画「改过」小圆点 */
export function isRangeTouched(opts, range) {
  const o = normalize(opts);
  const arr = o[range];
  if (!arr) return false;
  return arr.some((v) => v !== 0);
}

/** 一共动了多少组 */
export function touchedCount(opts) {
  const o = normalize(opts);
  let n = 0;
  for (const [key] of RANGES) if (o[key].some((v) => v !== 0)) n++;
  return n;
}

/* ---------- 颜色 → 权重 ---------- */

/**
 * 六个色相范围的中心角。
 * 红放在 0°，黄 60°，绿 120°，青 180°，蓝 240°，洋红 300° —— 就是色轮六等分。
 */
const HUE_CENTER = [0, 60, 120, 180, 240, 300];

/**
 * 一个像素落在六个彩色范围里各占多少。
 *
 * 用「色相差 → 余弦钟形」而不是硬区间：`cos(d/60 × π/2)` 在 d=0 时为 1、
 * d=60 时正好为 0，平方之后两侧更陡、峰顶更平。相邻两个范围在 30° 处各占
 * 一半 —— 这正是我们要的，红与黄的交界既不属于红也不属于黄，是两家各一半。
 *
 * 结果会被饱和度整体压低：灰色的像素不该被任何彩色范围认领，否则调「红」
 * 会把整张灰调子一起拽动。
 */
export function hueWeights(hue, sat) {
  const gate = smoothstep(sat, SAT_FLOOR, SAT_FULL);
  if (gate <= 0) return [0, 0, 0, 0, 0, 0];
  const out = new Array(6);
  for (let i = 0; i < 6; i++) {
    // 环形距离：红在 0° 与 360° 是同一个点，直线差会把它劈开
    let d = Math.abs(hue - HUE_CENTER[i]);
    if (d > 180) d = 360 - d;
    if (d >= HUE_HALF) {
      out[i] = 0;
      continue;
    }
    const t = Math.cos((d / HUE_HALF) * (Math.PI / 2));
    out[i] = t * t * gate;
  }
  return out;
}

/**
 * 三个灰阶范围的权重：白、中性、黑。
 *
 * 判据是「饱和低 + 落在某个亮度带」。三个带在亮度上用钟形相接：
 * 白偏亮、黑偏暗、中性在中间 —— 一个 50% 灰三个都沾一点，这是对的，
 * 因为真实图片里的「中性灰」本来就在这几个带之间过渡。
 */
export function toneWeights(luma, sat) {
  const gate = 1 - smoothstep(sat, SAT_FLOOR * 1.6, SAT_FULL * 1.9);
  if (gate <= 0) return [0, 0, 0];
  const white = smoothstep(luma, 0.58, 0.94);
  const black = 1 - smoothstep(luma, 0.06, 0.42);
  // 中性的钟形：两端都被白与黑吃掉，中间留一个平台
  const mid = 1 - Math.abs(luma - 0.5) / 0.42;
  const neutral = mid > 0 ? mid : 0;
  return [white * gate, neutral * gate, black * gate];
}

/** 九组权重，顺序与 RANGES 一致 */
export function weightsAt(r, g, b) {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const luma = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  const denom = max - min;
  // 饱和度用 HSL 那一套（chroma / (1 - |2L-1|)），比 max-min 更符合直觉
  const l = (max + min) / 510;
  const sat = denom < EPS ? 0 : denom / 255 / Math.max(EPS, 1 - Math.abs(2 * l - 1));

  let hue = 0;
  if (denom >= EPS) {
    const rn = r / 255;
    const gn = g / 255;
    const bn = b / 255;
    if (max === r) hue = ((gn - bn) / (denom / 255)) * 60;
    else if (max === g) hue = (2 + (bn - rn) / (denom / 255)) * 60;
    else hue = (4 + (rn - gn) / (denom / 255)) * 60;
    if (hue < 0) hue += 360;
  }

  const hw = hueWeights(hue, sat);
  const tw = toneWeights(luma, sat);
  return [hw[0], hw[1], hw[2], hw[3], hw[4], hw[5], tw[0], tw[1], tw[2]];
}

/* ---------- 墨量 ---------- */

/**
 * 一个墨量分量该怎么走这一步。
 *
 * 加墨（d>0）直接加：想让红色更浓，青版本来 0 也能加上去。
 * 减墨（d<0）按现有量缩放：本来只有 0.05 的青，减 50% 也只减掉 0.025，
 * 否则会把「几乎没墨」的地方减成负值再夹回 0，白白浪费一次调整。
 */
export function inkStep(v, d) {
  if (d >= 0) return d;
  const step = d * Math.min(1, v / INK_REF);
  // 本来一点墨都没有时乘出的是 −0，返回它会让调用方拿到一个「负零」，
  // 比较与序列化都会出怪事（Object.is(-0, 0) 为 false）
  return step === 0 ? 0 : step;
}

/** RGB（0..255）→ CMYK（0..1），标准 GCR 分解 */
export function rgbToCmyk(r, g, b) {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const k = 1 - Math.max(rn, gn, bn);
  const denom = 1 - k;
  if (denom < EPS) return [0, 0, 0, 1];
  return [(1 - rn - k) / denom, (1 - gn - k) / denom, (1 - bn - k) / denom, k];
}

/** CMYK（0..1）→ RGB（0..255） */
export function cmykToRgb(c, m, y, k) {
  const ik = 1 - k;
  return [(1 - c) * ik * 255, (1 - m) * ik * 255, (1 - y) * ik * 255];
}

/**
 * 主入口。
 *
 * `amount` 是总强度（0..100），各组滑杆的单位是「百分比」：-100 表示把这一版
 * 的墨量减到 0、+100 表示加满一整版。乘以 amount 之后才是实际用量，所以
 * 强度拉到 0 时整件事不生效 —— 面板上滑杆还在，画面纹丝不动。
 */
export function selectiveColor(data, width, height, opts) {
  const o = normalize(opts);
  const result = { touched: 0, groups: 0, amount: o.amount };
  if (o.amount <= 0 || width < 1 || height < 1) return result;

  const shifts = RANGES.map(([key]) => o[key]);
  const active = shifts.map((arr) => arr.some((v) => v !== 0));
  result.groups = active.filter(Boolean).length;
  if (result.groups === 0) return result;

  const k = o.amount / 100;
  const n = width * height;

  for (let i = 0; i < n; i++) {
    const p = i * 4;
    const a = data[p + 3];
    if (a === 0) continue;

    const r = data[p];
    const g = data[p + 1];
    const b = data[p + 2];

    const w = weightsAt(r, g, b);

    // 权重和可能超过 1（相邻范围重叠 + 灰阶与彩色也可能同时沾边），
    // 超过时按比例缩回去，免得一组像素被连着调两遍、冲出画外
    let sum = 0;
    let any = false;
    for (let j = 0; j < 9; j++) {
      if (!active[j]) continue;
      sum += w[j];
      if (w[j] > 0.004) any = true;
    }
    if (!any || sum <= EPS) continue;
    const scale = sum > 1 ? 1 / sum : 1;

    let dc = 0;
    let dm = 0;
    let dy = 0;
    let dk = 0;
    for (let j = 0; j < 9; j++) {
      if (!active[j]) continue;
      const wj = w[j] * scale;
      if (wj <= 0.004) continue;
      const s = shifts[j];
      if (s[0]) dc += (s[0] / 100) * wj;
      if (s[1]) dm += (s[1] / 100) * wj;
      if (s[2]) dy += (s[2] / 100) * wj;
      if (s[3]) dk += (s[3] / 100) * wj;
    }

    if (Math.abs(dc) + Math.abs(dm) + Math.abs(dy) + Math.abs(dk) < 0.002) continue;

    const before = rgbToCmyk(r, g, b);
    const c1 = clamp01(before[0] + inkStep(before[0], dc * k));
    const m1 = clamp01(before[1] + inkStep(before[1], dm * k));
    const y1 = clamp01(before[2] + inkStep(before[2], dy * k));
    const k1 = clamp01(before[3] + inkStep(before[3], dk * k));

    const rgb = cmykToRgb(c1, m1, y1, k1);

    // 亮度守住 —— 但要按「这一笔里黑版占多少」放松。
    // 青品黄三版调的是色彩，明暗不该跟着动；黑版调的就是明暗本身
    // （灰阶的 CMYK 只有 K）。一刀切地守，等于让「调黑的墨量」永远无效：
    // 140 灰减 40% 黑墨本来该亮到 242，按 140/242 缩回去又变回 140。
    const shiftCmy = Math.abs(dc) + Math.abs(dm) + Math.abs(dy);
    const shiftAll = shiftCmy + Math.abs(dk);
    const guard = shiftAll > EPS ? shiftCmy / shiftAll : 1;
    let gain = 1;
    if (guard > 0.01) {
      const lumaBefore = 0.299 * r + 0.587 * g + 0.114 * b;
      const lumaAfter = 0.299 * rgb[0] + 0.587 * rgb[1] + 0.114 * rgb[2];
      if (Math.abs(lumaAfter) > EPS) {
        const fix = clamp(lumaBefore / lumaAfter, 0.55, 1.8);
        gain = Math.abs(fix - 1) < 0.002 ? 1 : 1 + (fix - 1) * guard;
      }
    }

    data[p] = clamp(rgb[0] * gain, 0, 255);
    data[p + 1] = clamp(rgb[1] * gain, 0, 255);
    data[p + 2] = clamp(rgb[2] * gain, 0, 255);
    result.touched++;
  }

  return result;
}
