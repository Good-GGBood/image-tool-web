// 直方图与曝光统计：看一张图是不是过曝、欠曝、偏色。
// 零 DOM：只吃 RGBA 数组，配色和画法交给面板。

/** 256 档的分桶表，四个通道各一份 + 亮度一份 */
export function computeHistogram(data, width, height) {
  const r = new Uint32Array(256);
  const g = new Uint32Array(256);
  const b = new Uint32Array(256);
  const lum = new Uint32Array(256);
  let count = 0;
  let sumLum = 0;

  for (let i = 0; i < data.length; i += 4) {
    // 全透明像素不算：它们的 RGB 通常是 0，会把暗部统计撑满
    if (data[i + 3] === 0) continue;
    const R = data[i];
    const G = data[i + 1];
    const B = data[i + 2];
    r[R]++;
    g[G]++;
    b[B]++;
    // 与 adjust.js 用同一套亮度权重，否则两个面板的数字对不上。
    // 必须四舍五入：0.299+0.587+0.114 在浮点下略小于 1，截断会把灰度 128 记进 127 档
    const L = Math.round(R * 0.299 + G * 0.587 + B * 0.114);
    lum[L]++;
    sumLum += L;
    count++;
  }

  return { width, height, count, r, g, b, lum, meanLum: count ? sumLum / count : 0 };
}

/** 从非零的桶里取分位数：过曝/欠曝的判定要看"有多少像素压在这一档" */
export function percentile(hist, p) {
  let total = 0;
  for (let i = 0; i < hist.length; i++) total += hist[i];
  if (!total) return 0;
  const target = total * p;
  let acc = 0;
  for (let i = 0; i < hist.length; i++) {
    acc += hist[i];
    if (acc >= target) return i;
  }
  return hist.length - 1;
}

/**
 * 曝光与偏色的摘要。
 * @returns {{mean:number, median:number, black:number, white:number, range:number,
 *            cast:{r:number,g:number,b:number}, clipped:boolean, flat:boolean}}
 */
export function summarize(hist) {
  const { lum, r, g, b, count } = hist;
  const total = count || 1;
  // 最暗与最亮各 0.5% 之外都算"压住不动"的部分：真实照片几乎不会正好 0 或 255
  const black = (lum[0] + lum[1] + lum[2]) / total;
  const white = (lum[253] + lum[254] + lum[255]) / total;
  const median = percentile(lum, 0.5);
  const low = percentile(lum, 0.005);
  const high = percentile(lum, 0.995);

  const avg = (h) => {
    let s = 0;
    for (let i = 0; i < 256; i++) s += i * h[i];
    return s / total;
  };
  const ar = avg(r);
  const ag = avg(g);
  const ab = avg(b);
  const neutral = (ar + ag + ab) / 3 || 1;

  return {
    mean: hist.meanLum,
    median,
    black,
    white,
    // 动用了多少档：低对比的雾图通常只有几十
    range: Math.max(0, high - low),
    cast: { r: ar / neutral - 1, g: ag / neutral - 1, b: ab / neutral - 1 },
    clipped: white > 0.02 || black > 0.02,
    flat: high - low < 100,
  };
}

/**
 * 把直方图压成 N 个柱，方便画到固定宽度的画布上。
 * 用取最大值而不是求平均：均值会把一根尖峰抹平，那是直方图最关键的信息。
 */
export function binHistogram(hist, bins = 64) {
  const out = new Float32Array(bins);
  const per = 256 / bins;
  for (let i = 0; i < bins; i++) {
    let peak = 0;
    const from = Math.floor(i * per);
    const to = Math.min(256, Math.floor((i + 1) * per));
    for (let j = from; j < to; j++) if (hist[j] > peak) peak = hist[j];
    out[i] = peak;
  }
  return out;
}
