// 阴影高光：把挤在暗部与亮部里的细节救回来，中间调尽量不动。
//
// 跟已有的几个不是一回事：
//   色阶是把黑场白场切正 —— 整幅一条映射；
//   曲线是手画任意映射            —— 也是整幅一条；
//   局部对比（CLAHE）是拉开相邻像素的差 —— 连噪点一起拉开；
//   这里做的是「按区域算一张亮度偏移」：暗部提、亮部压，中间调几乎不动。
//
// 三条必须成立：
// 1. 掩膜取低频亮度（糊过一道），不取像素自己的亮度。逐像素按自己亮度算增益，等于给每颗噪点
//    单独算一次，暗部会从「有颗粒」变成「有麻点」，硬边两侧还会各算各的、出现一圈光晕。
// 2. 结果按比例缩 RGB，不往三个通道加同一个数。加同一个灰度等于给暗部掺白，推成灰蒙蒙的
//    低饱和；按比例缩才是「这里多给了一点光」，色相与饱和度都不走样。
// 3. 纯黑纯白是不动的端点。提暗部时若连 0 也提，黑位就浮起来、整幅发灰；
//    这条曲线里 pow(0, x) 恒为 0、pow(1, x) 恒为 1，两端自动锁死。

import { clamp } from "./format.js";

export const DEFAULT = { shadows: 0, highlights: 0, range: 50, radius: 26 };

export const MIN_RADIUS = 1;
export const MAX_RADIUS = 80;

// 满强度时暗部/亮部各能被推多少：1.9 意味着满档的 upExp 是 1/2.9，
// 0.5 的灰会被抬到 0.79 —— 再大就不叫「救细节」而叫「换一张图」了。
const SHADOW_POWER = 1.9;
const HIGHLIGHT_POWER = 1.9;

// 比这更暗的像素按加法走。按比例缩在 l→0 时 k→∞，一颗 [2,2,2] 的噪点会被放大成
// 几十级的亮斑；加法在这里是稳的，反正那么暗的地方也谈不上饱和度。
const DARK_JUMP = 0.004;

export const PRESETS = [
  { key: "none", label: "不动", shadows: 0, highlights: 0, range: 50, radius: 26 },
  { key: "fill", label: "提暗部", shadows: 55, highlights: 0, range: 60, radius: 30 },
  { key: "tame", label: "压高光", shadows: 0, highlights: 62, range: 45, radius: 26 },
  { key: "both", label: "两头都救", shadows: 48, highlights: 52, range: 55, radius: 34 },
  { key: "strong", label: "狠一点", shadows: 85, highlights: 88, range: 70, radius: 40 },
];

function num(value, fallback) {
  if (value === null || value === undefined || value === "") return fallback;
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

/** 参数归一化：两个强度 0–100、色调范围 0–100、半径取整并夹在 1–80 像素 */
export function normalize(opts = {}) {
  const o = opts ?? {};
  return {
    shadows: clamp(num(o.shadows, DEFAULT.shadows), 0, 100),
    highlights: clamp(num(o.highlights, DEFAULT.highlights), 0, 100),
    range: clamp(num(o.range, DEFAULT.range), 0, 100),
    radius: clamp(Math.round(num(o.radius, DEFAULT.radius)), MIN_RADIUS, MAX_RADIUS),
  };
}

/** 两个强度都归零才算没动 —— 半径与范围单独改不产生任何像素变化 */
export function isIdentity(opts) {
  if (!opts) return true;
  const s = num(opts.shadows, DEFAULT.shadows);
  const h = num(opts.highlights, DEFAULT.highlights);
  return !(s > 0.005 || h > 0.005);
}

/** key → 预设对象（未知 key 返回 null），与项目其它模块同一个约定 */
export function presetOf(key) {
  return PRESETS.find((p) => p.key === key) ?? null;
}

/** 掩膜曲线的陡度：色调范围越小，p 越大，只有最暗/最亮的那一小撮被算进去 */
function softPower(range) {
  return 1 + ((100 - range) / 100) * 2;
}

/** 亮度平面（0–1）。只做一条，不按通道各糊一次：掩膜只该有一条（见文件头第 1 条）。 */
function lumaPlane(data, width, height) {
  const n = width * height;
  const plane = new Float32Array(n);
  for (let i = 0, p = 0; i < n; i++, p += 4) {
    plane[i] = (data[p] * 0.299 + data[p + 1] * 0.587 + data[p + 2] * 0.114) / 255;
  }
  return plane;
}

/** 分离式盒式模糊，横竖各一趟、每像素 O(1)。边界夹取：图外面按最边上那一列算。 */
function blurPlane(plane, width, height, radius) {
  const r = Math.round(radius);
  if (r < 1 || width < 2 || height < 2) return plane;
  const win = r * 2 + 1;
  const tmp = new Float32Array(plane.length);
  const out = new Float32Array(plane.length);
  const cols = new Int32Array(width + r * 2);
  for (let x = -r; x < width + r; x++) cols[x + r] = clamp(x, 0, width - 1);
  const rows = new Int32Array(height + r * 2);
  for (let y = -r; y < height + r; y++) rows[y + r] = clamp(y, 0, height - 1);

  for (let y = 0; y < height; y++) {
    const row = y * width;
    let sum = 0;
    for (let k = 0; k < win; k++) sum += plane[row + cols[k]];
    for (let x = 0; x < width; x++) {
      tmp[row + x] = sum / win;
      sum += plane[row + cols[x + win]] - plane[row + cols[x]];
    }
  }
  for (let x = 0; x < width; x++) {
    let sum = 0;
    for (let k = 0; k < win; k++) sum += tmp[rows[k] * width + x];
    for (let y = 0; y < height; y++) {
      out[y * width + x] = sum / win;
      sum += tmp[rows[y + win] * width + x] - tmp[rows[y] * width + x];
    }
  }
  return out;
}

/**
 * 256 项亮度偏移表（相对量，0–1 域）。
 * 偏移是「该亮度该被推多少」，而每条像素实际拿多少由它所在区域决定 ——
 * 表只按亮度索引，所以同一张图里暗块与亮块各拿各的，一轮查表就够。
 */
export function buildDelta(opts) {
  const o = normalize(opts);
  const p = softPower(o.range);
  const sh = o.shadows / 100;
  const hl = o.highlights / 100;
  const upExp = 1 / (1 + sh * SHADOW_POWER);
  const downExp = 1 + hl * HIGHLIGHT_POWER;
  const table = new Float32Array(256);
  for (let v = 0; v < 256; v++) {
    const l = v / 255;
    let d = 0;
    if (sh > 0) d += (Math.pow(l, upExp) - l) * Math.pow(1 - l, p);
    if (hl > 0) d += (Math.pow(l, downExp) - l) * Math.pow(l, p);
    table[v] = d;
  }
  return table;
}

/**
 * 就地改像素。
 * @param {Uint8ClampedArray} data RGBA
 * @returns {{touched:boolean}}
 */
export function shadowHighlight(data, width, height, opts = {}) {
  if (!data?.length || width < 1 || height < 1) return { touched: false };
  if (isIdentity(opts)) return { touched: false };
  const o = normalize(opts);
  const delta = buildDelta(o);
  const plane = blurPlane(lumaPlane(data, width, height), width, height, o.radius);
  let touched = false;
  const n = width * height;
  for (let i = 0, p = 0; i < n; i++, p += 4) {
    if (data[p + 3] === 0) continue;
    const l = plane[i];
    const d = delta[(l * 255 + 0.5) | 0];
    if (d === 0) continue;
    const target = clamp(l + d, 0, 1);
    if (l > DARK_JUMP) {
      const k = target / l;
      data[p] *= k;
      data[p + 1] *= k;
      data[p + 2] *= k;
    } else {
      const add = (target - l) * 255;
      data[p] += add;
      data[p + 1] += add;
      data[p + 2] += add;
    }
    touched = true;
  }
  return { touched };
}
