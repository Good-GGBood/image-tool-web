// 渐变映射：把亮度换成颜色，而不是把颜色调亮调暗。
//
// 和调色、曲线的区别：那两样改的是"每个通道各自走一条曲线"，出来的还是同一张照片的色相；
// 渐变映射把整张图压成一条亮度轴，再按这条轴重新上色 —— 暗部一个色、中间调一个色、
// 亮部一个色。双色调、棕褐、冷蓝、日落都靠它。
//
// 实现上是先算一张 256 项的三通道查找表（LUT），再逐像素查表。查找表只建一次，
// 逐像素只剩"算一次亮度 + 三次查表 + 一次混合"，600 万像素也在百毫秒级。

export const DEFAULT = { preset: "none", stops: null, blend: 1 };

/** 位置是 0–255 的亮度，颜色是 [r,g,b]。必须按位置递增给。 */
export const PRESETS = [
  { key: "none", label: "不动", stops: null },
  {
    key: "mono",
    label: "黑白",
    stops: [[0, [0, 0, 0]], [255, [255, 255, 255]]],
  },
  {
    key: "sepia",
    label: "棕褐",
    stops: [[0, [42, 26, 12]], [128, [150, 108, 62]], [255, [255, 240, 214]]],
  },
  {
    key: "cyan",
    label: "冷蓝",
    stops: [[0, [8, 24, 48]], [128, [56, 120, 168]], [255, [226, 246, 255]]],
  },
  {
    key: "sunset",
    label: "日落",
    stops: [[0, [24, 16, 58]], [96, [138, 44, 92]], [176, [232, 120, 60]], [255, [255, 232, 170]]],
  },
  {
    key: "neon",
    label: "霓虹",
    stops: [[0, [18, 8, 46]], [110, [104, 40, 190]], [190, [232, 60, 152]], [255, [120, 250, 236]]],
  },
  {
    key: "duotone",
    label: "双色",
    stops: [[0, [16, 40, 78]], [255, [248, 196, 92]]],
  },
];

const LUMA = (r, g, b) => r * 0.299 + g * 0.587 + b * 0.114;

/** 把预设里的一串颜色压成 256 项查找表；stops 不合法返回 null。 */
export function buildLut(stops) {
  if (!Array.isArray(stops) || stops.length < 2) return null;
  const pts = stops
    .filter((s) => Array.isArray(s) && Array.isArray(s[1]) && s[1].length >= 3)
    .map(([pos, c]) => [Math.min(255, Math.max(0, Number(pos) || 0)), [+c[0], +c[1], +c[2]]])
    .sort((a, b) => a[0] - b[0]);
  if (pts.length < 2) return null;

  const lut = new Uint8ClampedArray(256 * 3);
  let seg = 0;
  for (let v = 0; v < 256; v++) {
    while (seg < pts.length - 2 && v > pts[seg + 1][0]) seg += 1;
    const [p0, c0] = pts[seg];
    const [p1, c1] = pts[seg + 1];
    const span = p1 - p0;
    // 两点重合时不除零，直接取后一个颜色
    const t = span > 0 ? Math.min(1, Math.max(0, (v - p0) / span)) : 1;
    lut[v * 3] = c0[0] + (c1[0] - c0[0]) * t;
    lut[v * 3 + 1] = c0[1] + (c1[1] - c0[1]) * t;
    lut[v * 3 + 2] = c0[2] + (c1[2] - c0[2]) * t;
  }
  return lut;
}

/**
 * 按亮度重新上色。opts = { stops, blend }，blend 是 0–1 的原图保留比例。
 * @param {Uint8ClampedArray} data
 * @param {number} width
 * @param {number} height
 * @param {{stops:number[][], blend?:number}|null} opts
 */
export function mapGradient(data, width, height, opts) {
  if (!data || width <= 0 || height <= 0 || !opts) return false;
  const lut = buildLut(opts.stops);
  if (!lut) return false;
  const blend = Number.isFinite(opts.blend) ? Math.min(1, Math.max(0, opts.blend)) : 1;
  if (blend <= 0) return false;
  const keep = 1 - blend;
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] === 0) continue; // 全透明的像素看不出颜色，别给它上色
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    const v = Math.round(LUMA(r, g, b)) * 3;
    if (keep > 0) {
      data[i] = lut[v] * blend + r * keep;
      data[i + 1] = lut[v + 1] * blend + g * keep;
      data[i + 2] = lut[v + 2] * blend + b * keep;
    } else {
      data[i] = lut[v];
      data[i + 1] = lut[v + 1];
      data[i + 2] = lut[v + 2];
    }
  }
  return true;
}

/** 现在这套设置会不会改像素。 */
export function isIdentity(opts) {
  if (!opts) return true;
  if (!buildLut(opts.stops)) return true;
  const blend = Number.isFinite(opts.blend) ? opts.blend : 1;
  return blend <= 0;
}

/** 预设表里那个 key 对应的 stops；找不到返回 null。 */
export function stopsOf(key) {
  return PRESETS.find((p) => p.key === key)?.stops ?? null;
}

/** 位置夹到 0–255 的整数；不是数就当 0 */
const clampPos = (v) => Math.min(255, Math.max(0, Math.round(Number.isFinite(v) ? v : 0)));

/** 颜色规整成三个 0–255 的整数 */
const clampColor = (c) =>
  [0, 1, 2].map((i) => Math.min(255, Math.max(0, Math.round((c && c[i]) || 0))));

/**
 * 按位置在色标之间线性插值。画色带、取"点这里该是什么色"都用它。
 * 只给一条色带用，不建 256 项表。
 */
export function sampleStops(stops, v) {
  if (!stops?.length) return [0, 0, 0];
  if (v <= stops[0][0]) return [...stops[0][1]];
  for (let i = 0; i < stops.length - 1; i++) {
    const [p0, c0] = stops[i];
    const [p1, c1] = stops[i + 1];
    if (v <= p1) {
      const t = p1 > p0 ? (v - p0) / (p1 - p0) : 1;
      return [c0[0] + (c1[0] - c0[0]) * t, c0[1] + (c1[1] - c0[1]) * t, c0[2] + (c1[2] - c0[2]) * t];
    }
  }
  return [...stops[stops.length - 1][1]];
}

/**
 * 在 pos 处插一个色标。不给颜色就取那里现在的颜色 —— 插进去画面不变，
 * 人看到的是"多了一个抓手"，这才是可以接着调的状态。
 * @returns {number[][]} 新的色标表（位置升序），不修改传入的数组
 */
export function addStop(stops, pos, color) {
  const at = clampPos(pos);
  const base = Array.isArray(stops) ? stops : [];
  const rgb = color ? clampColor(color) : sampleStops(base, at).map((v) => Math.round(v));
  const next = [...base.map(([p, c]) => [p, [...c]]), [at, rgb]];
  next.sort((a, b) => a[0] - b[0]);
  return next;
}

/**
 * 把第 i 个色标挪到 pos，**不许越过邻居**：越界就贴到邻居上（留 1 的间隙）。
 * 这样序号永远有效，拖动时不用一边拖一边重算"我现在在拖第几个"。
 * @returns {number[][]} 新的色标表；下标不对时原样返回
 */
export function moveStop(stops, index, pos) {
  if (!Array.isArray(stops) || index < 0 || index >= stops.length) return stops;
  const next = stops.map(([p, c]) => [p, [...c]]);
  const lo = index === 0 ? 0 : next[index - 1][0] + 1;
  const hi = index === next.length - 1 ? 255 : next[index + 1][0] - 1;
  next[index][0] = Math.min(hi, Math.max(lo, clampPos(pos)));
  return next;
}

/**
 * 删掉第 i 个色标。少于两个色标就没有"渐变"了，所以到底线就拒绝。
 * @returns {number[][]|null} 新的色标表；不能删时返回 null
 */
export function removeStop(stops, index) {
  if (!Array.isArray(stops) || stops.length <= 2) return null;
  if (index < 0 || index >= stops.length) return null;
  return stops.filter((_, i) => i !== index).map(([p, c]) => [p, [...c]]);
}

/** 换某格的颜色（位置不动） */
export function setStopColor(stops, index, color) {
  if (!Array.isArray(stops) || index < 0 || index >= stops.length) return stops;
  const next = stops.map(([p, c]) => [p, [...c]]);
  next[index][1] = clampColor(color);
  return next;
}
