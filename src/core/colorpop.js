// 留色：整幅压成黑白，只把某个色相区间留在彩色里。
//
// 和"黑白 + 蒙版"不是一回事：蒙版是拿笔画一个区域，留色是按**色相**判 ——
// 一张红花绿叶的图，不用画一笔，红花自动留着、叶子自动变灰。
//
// 判据只有一个数和两条边：像素的色相离目标多少度。距离小于 range 的一律留，
// 超过 range + softness 的一律灰，中间线性过渡。过渡带不能省：色相是环，
// 硬切会在边缘切出一圈颜色突变的锯齿，尤其是渐变背景。

// strength 必须是 0：默认状态会被每张图继承，写 100 等于一打开就自动把整幅抽成灰。
export const DEFAULT = { hue: 0, range: 45, softness: 15, strength: 0, boost: 0 };

export const MAX_RANGE = 180;
export const MAX_SOFTNESS = 90;

/** 彩度低于这个值就不认它的色相：接近灰的像素色相是数值噪声，硬认会在灰面上留色斑 */
export const MIN_CHROMA = 12;

export const PRESETS = [
  { key: "none", label: "不抽", hue: 0, range: 45, softness: 15, strength: 0, boost: 0 },
  { key: "red", label: "只留红", hue: 0, range: 30, softness: 12, strength: 100, boost: 10 },
  { key: "skin", label: "只留肤色", hue: 25, range: 24, softness: 14, strength: 100, boost: 0 },
  { key: "green", label: "只留绿", hue: 120, range: 50, softness: 18, strength: 100, boost: 0 },
  { key: "sky", label: "只留蓝天", hue: 215, range: 30, softness: 16, strength: 100, boost: 8 },
  { key: "soft", label: "轻抽色", hue: 0, range: 40, softness: 10, strength: 60, boost: 0 },
];

const LUMA = (r, g, b) => r * 0.299 + g * 0.587 + b * 0.114;

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

/** 缺值一律回落：Number(null) 与 Number("") 都是 0，"没给"会变成"给了 0" */
function num(v, fallback) {
  if (v === null || v === undefined || v === "") return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

/**
 * 把参数收拾成能用的样子。
 * @param {object|null} opts
 * @returns {{hue:number, range:number, softness:number, strength:number, boost:number}}
 */
export function normalize(opts) {
  const o = opts ?? {};
  const raw = num(o.hue, DEFAULT.hue);
  // 色相是环：先取模再夹。360 与 0 是同一个方向，不能当成两种状态，
  // 否则同一套参数能出现两个高亮，撤销时看着像凭空多了一步。
  const wrapped = ((Math.round(raw) % 360) + 360) % 360;
  return {
    hue: wrapped >= 360 ? 0 : wrapped,
    range: clamp(Math.round(num(o.range, DEFAULT.range)), 0, MAX_RANGE),
    softness: clamp(Math.round(num(o.softness, DEFAULT.softness)), 0, MAX_SOFTNESS),
    strength: clamp(Math.round(num(o.strength, DEFAULT.strength)), 0, 100),
    boost: clamp(Math.round(num(o.boost, DEFAULT.boost)), 0, 100),
  };
}

/** 既不掉色也不加艳就是不动 */
export function isIdentity(opts) {
  const o = normalize(opts);
  return o.strength <= 0 && o.boost <= 0;
}

/** 按预设 key 取一份参数，取不到返回 null */
export function presetOf(key) {
  const p = PRESETS.find((x) => x.key === key);
  if (!p) return null;
  const { key: _k, label: _l, ...rest } = p;
  return { ...rest };
}

/** 色相（0–360）。只用来分区，不用精确到小数 */
export function hueOf(r, g, b, max, min, d) {
  if (d < 1e-9) return 0;
  let h;
  if (max === r) h = ((g - b) / d) % 6;
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  const x = h * 60;
  return x < 0 ? x + 360 : x;
}

/**
 * 某个色相离目标有多远（0–180 度，走环的短边）。
 * 直着减会在 350 与 10 之间算出 340，而它们其实只差 20。
 * @param {number} hue @param {number} target
 */
export function hueDistance(hue, target) {
  const d = ((hue - target) % 360 + 360) % 360;
  return d > 180 ? 360 - d : d;
}

/**
 * 这个色相留在彩色里的权重：0 灰掉，1 全留。
 * @param {number} hue @param {object} opts 已归一化的参数
 */
export function keepWeight(hue, opts) {
  const dist = hueDistance(hue, opts.hue);
  if (dist <= opts.range) return 1;
  if (opts.softness <= 0) return 0;
  const over = dist - opts.range;
  if (over >= opts.softness) return 0;
  return 1 - over / opts.softness;
}

/**
 * 留色。原地改 data 的 RGB，alpha 一个字节都不动。
 * @param {Uint8ClampedArray} data
 * @param {number} width @param {number} height
 * @param {{hue?:number, range?:number, softness?:number, strength?:number, boost?:number}} opts
 * @returns {boolean} 是否真的改了
 */
export function colorPop(data, width, height, opts) {
  const o = normalize(opts);
  if (o.strength <= 0 && o.boost <= 0) return false;
  const k = o.strength / 100;
  const b = o.boost / 100;
  const total = width * height * 4;
  for (let i = 0; i < total; i += 4) {
    if (data[i + 3] === 0) continue;
    const r = data[i];
    const g = data[i + 1];
    const bl = data[i + 2];
    const max = r > g ? (r > bl ? r : bl) : g > bl ? g : bl;
    const min = r < g ? (r < bl ? r : bl) : g < bl ? g : bl;
    const d = max - min;
    const gray = LUMA(r, g, bl);
    // 已经是灰的像素没什么可掉的：色差是 0，往灰里拉也是原地不动。
    if (d < 1) continue;
    // 彩度太低时不认它的色相（色相是数值噪声），但这类像素本来就接近灰，
    // 权重压低也只是让它更灰一点，不会出现"该灰的没灰"。
    const gate = Math.min(1, d / MIN_CHROMA);
    const w = keepWeight(hueOf(r, g, bl, max, min, d), o) * gate;
    // 先把留下的那部分往艳里推：以亮度为轴等比拉开三个通道，亮度不变。
    let pr = r;
    let pg = g;
    let pb = bl;
    if (b > 0) {
      pr = gray + (r - gray) * (1 + b);
      pg = gray + (g - gray) * (1 + b);
      pb = gray + (bl - gray) * (1 + b);
    }
    // 再按权重往灰里拉：w=1 全留（含加艳），w=0 全灰。
    const keep = 1 - (1 - w) * k;
    data[i] = gray + (pr - gray) * keep;
    data[i + 1] = gray + (pg - gray) * keep;
    data[i + 2] = gray + (pb - gray) * keep;
  }
  return true;
}
