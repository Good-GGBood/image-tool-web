// 颜色替换：画面上某一种颜色换成另一种。
// 为什么不是简单的"等于这个色就换"：照片里的纯色块也有噪点和明暗变化，
// 严格相等连一个像素都选不中。所以按 RGB 距离算，容差内全换、容差外不动，
// 中间留一段过渡，边界才不会出现锯齿。

export const DEFAULT = {
  from: null, // 源色 [r,g,b]；null 表示还没选，整条链跳过
  to: [255, 96, 64], // 目标色
  tolerance: 10, // 0~100，映射到 RGB 距离的百分比。默认不敢开大：中灰离饱和色只有七八十的距离
  softness: 10, // 0~60，容差外再淡出多远
  shade: 60, // 0~100，把源像素的相对明暗带多少到目标色上
};

export const MAX_SOFTNESS = 30;

/** RGB 空间的最长距离，用来把 0~100 的容差换算成实际距离 */
const MAX_DIST = Math.sqrt(3 * 255 * 255);

const clamp = (v, lo, hi) => (Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : lo);
const luma = (r, g, b) => r * 0.299 + g * 0.587 + b * 0.114;

function clampColor(c, fallback) {
  if (!Array.isArray(c) || c.length < 3) return fallback;
  return [0, 1, 2].map((i) => Math.round(clamp(Number(c[i]), 0, 255)));
}

export function normalize(opts = {}) {
  const o = opts ?? {};
  // 缺字段要回落到 DEFAULT 而不是 0：容差写成 0 会让"没设置"变成"一个像素都选不中"
  const num = (v, fallback, lo, hi) => (Number.isFinite(Number(v ?? fallback)) ? clamp(Number(v ?? fallback), lo, hi) : fallback);
  return {
    from: o.from ? clampColor(o.from, DEFAULT.from) : null,
    to: clampColor(o.to, DEFAULT.to),
    tolerance: num(o.tolerance, DEFAULT.tolerance, 0, 100),
    softness: num(o.softness, DEFAULT.softness, 0, MAX_SOFTNESS),
    shade: num(o.shade, DEFAULT.shade, 0, 100),
  };
}

export function isIdentity(opts) {
  return !opts || !opts.from;
}

/** 距离 d 处的替换强度：容差内 1，过渡区线性降到 0，再外面 0 */
export function strengthAt(d, tolerance, softness) {
  const inner = (tolerance / 100) * MAX_DIST;
  const outer = inner + (softness / 100) * MAX_DIST;
  if (d <= inner) return 1;
  if (d >= outer) return 0;
  return 1 - (d - inner) / (outer - inner);
}

export function replaceColor(data, width, height, opts) {
  const o = normalize(opts);
  if (!o.from) return false;
  const [fr, fg, fb] = o.from;
  const [tr, tg, tb] = o.to;
  const inner = (o.tolerance / 100) * MAX_DIST;
  const outer = inner + (o.softness / 100) * MAX_DIST;
  const span = Math.max(1e-6, outer - inner);
  const keep = o.shade / 100;
  const lumaFrom = luma(fr, fg, fb);
  let touched = false;

  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] === 0) continue;
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    const dr = r - fr;
    const dg = g - fg;
    const db = b - fb;
    const d = Math.sqrt(dr * dr + dg * dg + db * db);
    if (d >= outer) continue;
    const t = d <= inner ? 1 : 1 - (d - inner) / span;
    if (t <= 0) continue;
    // 保留明暗：源像素比源色亮多少，目标色就也亮多少
    const dl = luma(r, g, b) - lumaFrom;
    const nr = tr + dl * keep;
    const ng = tg + dl * keep;
    const nb = tb + dl * keep;
    data[i] = r + (nr - r) * t;
    data[i + 1] = g + (ng - g) * t;
    data[i + 2] = b + (nb - b) * t;
    touched = true;
  }
  return touched;
}

/** 只数不换：面板拿它报"影响多少像素" */
export function matchRatio(data, width, height, opts) {
  const o = normalize(opts);
  if (!o.from) return 0;
  const [fr, fg, fb] = o.from;
  const outer = ((o.tolerance + o.softness) / 100) * MAX_DIST;
  let hit = 0;
  let total = 0;
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] === 0) continue;
    total += 1;
    const dr = data[i] - fr;
    const dg = data[i + 1] - fg;
    const db = data[i + 2] - fb;
    if (dr * dr + dg * dg + db * db < outer * outer) hit += 1;
  }
  return total ? hit / total : 0;
}

export function rgbToHex(rgb) {
  const [r, g, b] = clampColor(rgb, DEFAULT.to);
  return `#${[r, g, b].map((v) => v.toString(16).padStart(2, "0")).join("")}`;
}

export function hexToRgb(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex ?? "").trim());
  if (!m) return null;
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
