// 景深线索图：从一张普通照片里估「哪里清楚、哪里糊」，画成伪彩。
//
// 先说清楚这不是深度测量。单张照片的深度是病态问题，任何算法都只能给**线索**：
// 合焦的地方细节多、边缘陡，虚化的地方糊成一片。所以这里量的是「局部清晰度」，
// 按用户选的度量算，然后涂成伪彩。
//
// 三个度量：
//   sharp —— 局部对比度（原图减去模糊版）。细节多的地方大，最稳。
//   focus —— 多尺度取最大。被糊掉但在某个尺度上还有结构的区域也能抓出来。
//   tone  —— 局部对比度乘上亮度。暗部噪声权重压低，人像的脸和亮部更突出。
//
// **数值用绝对单位（0..255 的灰度级），不做归一化**：归一到「最亮那格 = 100%」的话，
// 每张图都会显得很有层次，跨图就没法比。伪彩才归一化（不然一个高光点就把整幅压暗）。
//
// 所有函数都是纯计算，不碰 DOM：输入是一维 RGBA 与宽高，输出是 Float32Array。

export const METRICS = [
  ["sharp", "清晰度"],
  ["focus", "对焦峰"],
  ["tone", "清晰 × 明暗"],
];

export const METRIC_KEYS = METRICS.map(([k]) => k);

export const DEFAULT = { metric: "sharp", radius: 2, invert: false, grid: 24 };
export const MIN_RADIUS = 1;
export const MAX_RADIUS = 6;
export const MIN_GRID = 12;
export const MAX_GRID = 40;

/** 判定「有层次 / 没层次」的门槛，单位是灰度级。 */
export const FLAT_LEVEL = 2.2;
export const FLAT_RATIO = 1.8;

const clampInt = (v, lo, hi) => Math.min(hi, Math.max(lo, Math.round(Number(v) || 0)));

/** 夹范围、认枚举、坏值回落。 */
export function normalize(opts = {}) {
  const metric = METRIC_KEYS.includes(opts.metric) ? opts.metric : DEFAULT.metric;
  return {
    metric,
    radius: clampInt(opts.radius ?? DEFAULT.radius, MIN_RADIUS, MAX_RADIUS),
    grid: clampInt(opts.grid ?? DEFAULT.grid, MIN_GRID, MAX_GRID),
    invert: Boolean(opts.invert),
  };
}

/** RGBA → 亮度（0..255）。alpha 不参与：半透明像素按它已有的颜色算。 */
export function luma(data, width, height) {
  const n = width * height;
  const out = new Float32Array(n);
  for (let i = 0; i < n; i += 1) {
    const j = i * 4;
    out[i] = 0.299 * data[j] + 0.587 * data[j + 1] + 0.114 * data[j + 2];
  }
  return out;
}

/** 可分离盒式模糊，边界夹取。O(n)，与半径无关。 */
export function boxBlur(src, width, height, radius) {
  const r = Math.max(1, Math.round(radius));
  const n = width * height;
  const tmp = new Float32Array(n);
  const out = new Float32Array(n);
  const win = r * 2 + 1;

  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    let sum = 0;
    for (let k = -r; k <= r; k += 1) sum += src[row + Math.min(width - 1, Math.max(0, k))];
    for (let x = 0; x < width; x += 1) {
      tmp[row + x] = sum / win;
      const outIdx = Math.min(width - 1, Math.max(0, x - r));
      const inIdx = Math.min(width - 1, Math.max(0, x + r + 1));
      sum += src[row + inIdx] - src[row + outIdx];
    }
  }

  for (let x = 0; x < width; x += 1) {
    let sum = 0;
    for (let k = -r; k <= r; k += 1) sum += tmp[Math.min(height - 1, Math.max(0, k)) * width + x];
    for (let y = 0; y < height; y += 1) {
      out[y * width + x] = sum / win;
      const outIdx = Math.min(height - 1, Math.max(0, y - r));
      const inIdx = Math.min(height - 1, Math.max(0, y + r + 1));
      sum += tmp[inIdx * width + x] - tmp[outIdx * width + x];
    }
  }
  return out;
}

/** 各种度量下的「局部清晰度」原始值，单位是灰度级（0..255 量级）。 */
export function energy(lum, width, height, opts = {}) {
  const o = normalize(opts);
  const n = width * height;
  const out = new Float32Array(n);

  if (o.metric === "focus") {
    // 三个尺度取最大：虚化半径不知道多大，取最大最不容易漏
    const scales = [o.radius, o.radius * 2, o.radius * 4];
    for (const r of scales) {
      const b = boxBlur(lum, width, height, r);
      for (let i = 0; i < n; i += 1) {
        const d = Math.abs(lum[i] - b[i]);
        if (d > out[i]) out[i] = d;
      }
    }
    return out;
  }

  const b = boxBlur(lum, width, height, o.radius);
  for (let i = 0; i < n; i += 1) {
    const d = Math.abs(lum[i] - b[i]);
    out[i] = o.metric === "tone" ? d * (0.25 + (lum[i] / 255) * 0.75) : d;
  }
  return out;
}

/**
 * 把绝对清晰度压成 0..1 的场（只给画图用）。
 * 分母取 98 分位而不是最大值 —— 单点高光不该把整幅压扁。整幅完全平就给全 0，不出 NaN。
 */
export function fieldOf(e, invert = false) {
  const n = e.length;
  const sorted = Float32Array.from(e).sort();
  const ref = sorted[Math.min(n - 1, Math.floor(n * 0.98))] || 0;
  const out = new Float32Array(n);
  for (let i = 0; i < n; i += 1) {
    const v = ref > 0 ? Math.min(1, e[i] / ref) : 0;
    out[i] = invert ? 1 - v : v;
  }
  return out;
}

/** 一次算完：绝对清晰度 + 归一化的场。面板只要读一遍像素。 */
export function analyze(data, width, height, opts = {}) {
  const o = normalize(opts);
  const lum = luma(data, width, height);
  const e = energy(lum, width, height, o);
  return { opts: o, lum, energy: e, field: fieldOf(e, o.invert) };
}

/** 便捷入口：只要场。 */
export function field(data, width, height, opts = {}) {
  return analyze(data, width, height, opts).field;
}

/** 按 grid×grid 分格取平均（传进来的应该是**绝对**清晰度）。 */
export function gridField(e, width, height, grid = DEFAULT.grid) {
  const g = clampInt(grid, MIN_GRID, MAX_GRID);
  const cells = g * g;
  const sum = new Float64Array(cells);
  const count = new Float64Array(cells);
  for (let y = 0; y < height; y += 1) {
    const cy = Math.min(g - 1, Math.floor((y * g) / height));
    for (let x = 0; x < width; x += 1) {
      const cx = Math.min(g - 1, Math.floor((x * g) / width));
      const k = cy * g + cx;
      sum[k] += e[y * width + x];
      count[k] += 1;
    }
  }
  const avg = new Float32Array(cells);
  let min = Infinity;
  let max = -Infinity;
  let total = 0;
  for (let k = 0; k < cells; k += 1) {
    const v = count[k] ? sum[k] / count[k] : 0;
    avg[k] = v;
    total += v;
    if (v < min) min = v;
    if (v > max) max = v;
  }
  if (!Number.isFinite(min)) min = 0;
  if (!Number.isFinite(max)) max = 0;
  return { grid: g, cols: g, rows: g, avg, mean: total / cells, min, max };
}

/** 最远 / 最近的格子，外加层次差（倍数是比值，最糊那格近 0 时不报倍数）。 */
export function extremes(map) {
  const { grid, avg } = map;
  let near = 0;
  let far = 0;
  for (let k = 1; k < avg.length; k += 1) {
    if (avg[k] > avg[near]) near = k;
    if (avg[k] < avg[far]) far = k;
  }
  const box = (k) => ({ x: k % grid, y: Math.floor(k / grid), value: avg[k] });
  const ratio = map.min > 0.05 ? map.max / map.min : Infinity;
  return { near: box(near), far: box(far), spread: map.max - map.min, ratio };
}

/**
 * 合焦点：把最亮那 2% 的像素按亮度加权求重心。
 * 比「取单个最大值」稳 —— 单点噪点不会把结论带跑。
 *
 * **只接受没反转过的场**：合焦点是画面的属性，不该因为换了个配色就跑掉。
 * 伪彩的方向由 `paint()` 负责，别把反转后的场塞进来。
 */
export function focusPoint(fl, width, height) {
  const n = width * height;
  const sorted = Float32Array.from(fl).sort();
  const cut = sorted[Math.min(n - 1, Math.floor(n * 0.98))];
  let sw = 0;
  let sx = 0;
  let sy = 0;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const v = fl[y * width + x];
      if (v < cut || v <= 0) continue;
      sw += v;
      sx += x * v;
      sy += y * v;
    }
  }
  if (!sw) return { x: 0, y: 0, strength: 0 };
  return { x: sx / sw, y: sy / sw, strength: cut };
}

/** 伪彩：远=蓝、中=绿黄、近=红。v 夹到 0..1。 */
export function falseColor(v) {
  const t = Math.min(1, Math.max(0, Number(v) || 0));
  const stops = [
    [0, 32, 64, 180],
    [0.5, 70, 190, 140],
    [1, 235, 90, 40],
  ];
  for (let i = 1; i < stops.length; i += 1) {
    const [p1, r1, g1, b1] = stops[i];
    const [p0, r0, g0, b0] = stops[i - 1];
    if (t <= p1) {
      const k = (t - p0) / (p1 - p0);
      return [
        Math.round(r0 + (r1 - r0) * k),
        Math.round(g0 + (g1 - g0) * k),
        Math.round(b0 + (b1 - b0) * k),
      ];
    }
  }
  return [235, 90, 40];
}

/** 场 → 一整张伪彩 RGBA（给面板画图用）。inverted 只是换个配色方向，不复制场。 */
export function paint(fl, width, height, inverted = false) {
  const out = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i += 1) {
    const [r, g, b] = falseColor(inverted ? 1 - fl[i] : fl[i]);
    out[i * 4] = r;
    out[i * 4 + 1] = g;
    out[i * 4 + 2] = b;
    out[i * 4 + 3] = 255;
  }
  return out;
}

const lvl = (v) => v.toFixed(1);

/** 一句话结论。措辞只到「线索」，不声称测出了深度。 */
export function verdict(map, point) {
  const { mean, max, min } = map;
  const ratio = min > 0.05 ? max / min : Infinity;

  if (max < FLAT_LEVEL) {
    return `整幅都没有细节（最清楚的一格也只有 ${lvl(max)} 级），要么全虚了，要么本来就是一片平涂。看景深没意义。`;
  }
  if (ratio < FLAT_RATIO) {
    return `各处清晰度差不多（最清楚 ${lvl(max)} 级、最糊 ${lvl(min)} 级，差 ${ratio === Infinity ? "很多" : ratio.toFixed(1)} 倍），没有明显的景深层次。`;
  }
  const where = point
    ? `最清楚的一小块在横向 ${(point.x * 100).toFixed(0)}%、纵向 ${(point.y * 100).toFixed(0)}% 的位置`
    : "";
  const far = ratio === Infinity ? `几乎全糊（${lvl(min)} 级）` : `只有 ${lvl(min)} 级`;
  return `最清楚 ${lvl(max)} 级、最糊 ${far}，差 ${ratio === Infinity ? "很多" : ratio.toFixed(1)} 倍。${where}。平均 ${lvl(mean)} 级。这只是线索：纹理密的前景和清晰的小物都会亮，别当成测距。`;
}
