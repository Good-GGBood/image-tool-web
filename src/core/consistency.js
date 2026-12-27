// 多图色彩一致性：把列表里所有图的调子放在一起量，找出跟"这批的中位数"不一样的那张。
//
// 跟已有工具的分界：
//   colormatch（色调匹配）把**一张**图的分布套到**一张参考图**上
//   applyall（套用到全部）搬的是参数，不是统计
//   这个只做诊断：N 张图彼此比，谁偏、偏在哪一项、偏多少，一张表看完。改不改由用户决定。
//
// 五项读数各管一件事，都是"平均"级别的量，跟画面内容无关，所以不同题材也能放在一起比：
//   亮度 L      —— 整批的曝光基准
//   反差        —— 亮度标准差，看谁灰、谁硬
//   饱和        —— HSV 的 S 均值，看谁淡、谁艳
//   色温 b*     —— Lab 的黄蓝轴：正=偏黄（暖），负=偏蓝（冷）
//   色偏 a*     —— Lab 的红绿轴：正=偏红，负=偏绿
//
// 用中位数 + MAD 判偏离，不用均值 + 标准差：一批图里只要有一张离谱，均值就会被它拖走，
// 于是"最离谱的那张"反而显得正常。MAD 不会被单点拖走。
//
// 零 DOM：像素统计、稳健偏离、结论文字都在这里。

/** 五项读数。floor 是"小于这个差就不算差"的兜底，避免 MAD 接近 0 时把噪声放大成结论 */
export const METRICS = [
  { key: "luma", label: "亮度", floor: 2.5 },
  { key: "contrast", label: "反差", floor: 2.5 },
  { key: "sat", label: "饱和", floor: 0.03 },
  { key: "warmth", label: "色温 b*", floor: 1.5 },
  { key: "tint", label: "色偏 a*", floor: 1.5 },
];

/** 少于两张就没有"彼此"可比 */
export const MIN_DOCS = 2;

/** 偏离多少个稳健标准差算离群 */
export const OUTLIER_Z = 2;

/** sRGB 分量 → 线性光（Lab 必须在线性空间里算）。256 项查表：逐像素做 pow 太贵 */
const LIN = (() => {
  const t = new Float32Array(256);
  for (let v = 0; v < 256; v += 1) {
    const s = v / 255;
    t[v] = s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  }
  return t;
})();

/** Lab 的 f(t)，D65 白点 */
function labF(t) {
  return t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116;
}

/**
 * 统计一张图。透明像素不参与（它们不是"画面"）。
 * @param {Uint8ClampedArray|Uint8Array} data RGBA
 */
export function readStats(data, width, height) {
  const n = Math.max(0, Math.floor(width)) * Math.max(0, Math.floor(height));
  const out = {
    pixels: 0,
    luma: 0,
    contrast: 0,
    sat: 0,
    warmth: 0,
    tint: 0,
    lumaMedian: 0,
    shadowClip: 0,
    highlightClip: 0,
  };
  if (!data || !n) return out;
  const hist = new Uint32Array(256);
  let count = 0;
  let lumaSum = 0;
  let lumaSq = 0;
  let satSum = 0;
  let aSum = 0;
  let bSum = 0;
  let shadows = 0;
  let highlights = 0;

  for (let i = 0, p = 0; p < n; p += 1, i += 4) {
    if (data[i + 3] === 0) continue;
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    const y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    count += 1;
    lumaSum += y;
    lumaSq += y * y;
    hist[Math.min(255, Math.max(0, Math.round(y)))] += 1;
    if (y < 8) shadows += 1;
    if (y > 247) highlights += 1;

    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    satSum += max ? (max - min) / max : 0;

    // Lab（D65）
    const lr = LIN[r];
    const lg = LIN[g];
    const lb = LIN[b];
    const X = (0.4124564 * lr + 0.3575761 * lg + 0.1804375 * lb) / 0.95047;
    const Y = 0.2126729 * lr + 0.7151522 * lg + 0.072175 * lb;
    const Z = (0.0193339 * lr + 0.119192 * lg + 0.9503041 * lb) / 1.08883;
    const fx = labF(X);
    const fy = labF(Y);
    const fz = labF(Z);
    aSum += 500 * (fx - fy);
    bSum += 200 * (fy - fz);
  }

  if (!count) return out;
  out.pixels = count;
  out.luma = lumaSum / count;
  out.contrast = Math.sqrt(Math.max(0, lumaSq / count - out.luma * out.luma));
  out.sat = satSum / count;
  out.warmth = bSum / count;
  out.tint = aSum / count;
  out.shadowClip = shadows / count;
  out.highlightClip = highlights / count;

  // 中位亮度：直方图累积到一半
  let acc = 0;
  const half = count / 2;
  for (let v = 0; v < 256; v += 1) {
    acc += hist[v];
    if (acc >= half) {
      out.lumaMedian = v;
      break;
    }
  }
  return out;
}

/** 中位数 */
export function medianOf(list) {
  const a = [...list].filter((v) => Number.isFinite(v)).sort((p, q) => p - q);
  if (!a.length) return 0;
  const mid = a.length >> 1;
  return a.length % 2 ? a[mid] : (a[mid - 1] + a[mid]) / 2;
}

/**
 * 把一批统计放在一起比。
 * @param {Array<{name?:string, stats:object}>} list
 */
export function compare(list) {
  const rows = (list || []).map((item, index) => ({
    index,
    name: item.name || `第 ${index + 1} 张`,
    stats: item.stats,
    values: {},
    dev: {},
    score: 0,
    outliers: [],
  }));
  const medians = {};
  const spreads = {};
  for (const m of METRICS) {
    const values = rows.map((r) => r.stats[m.key] ?? 0);
    const med = medianOf(values);
    const mad = medianOf(values.map((v) => Math.abs(v - med)));
    medians[m.key] = med;
    // 1.4826：MAD → 正态标准差；再兜一层 floor，免得整批完全一致时 0.01 的差变成 5σ
    spreads[m.key] = Math.max(m.floor, 1.4826 * mad);
  }
  for (const row of rows) {
    for (const m of METRICS) {
      const v = row.stats[m.key] ?? 0;
      const z = (v - medians[m.key]) / spreads[m.key];
      row.values[m.key] = v;
      row.dev[m.key] = z;
      if (Math.abs(z) >= OUTLIER_Z) row.outliers.push(m.key);
    }
    row.score = Math.max(0, ...METRICS.map((m) => Math.abs(row.dev[m.key])));
  }
  const worst = rows.reduce((best, r) => (r.score > (best?.score ?? -1) ? r : best), null);
  return {
    rows,
    medians,
    spreads,
    worst: worst && worst.score >= OUTLIER_Z ? worst : null,
    consistent: rows.every((r) => r.score < OUTLIER_Z),
    count: rows.length,
  };
}

const labelOf = (key) => METRICS.find((m) => m.key === key)?.label ?? key;

/** 一句话结论 + 每条具体偏离 */
export function verdictOf(report) {
  if (!report || report.count < MIN_DOCS) {
    return [`少于 ${MIN_DOCS} 张图就没有「彼此」可比。`];
  }
  const out = [];
  if (report.consistent) {
    out.push(`${report.count} 张图的调子是一致的：五项读数都没超出中位数 ${OUTLIER_Z}σ（最大偏离 ${report.rows.reduce((n, r) => Math.max(n, r.score), 0).toFixed(1)}σ）。`);
  } else {
    out.push(`${report.count} 张图里有 ${report.rows.filter((r) => r.score >= OUTLIER_Z).length} 张偏离明显，最离谱的是「${report.worst?.name}」。`);
  }
  for (const row of report.rows) {
    if (!row.outliers.length) continue;
    const parts = row.outliers.map((key) => {
      const z = row.dev[key];
      const med = report.medians[key];
      const v = row.values[key];
      const dir = z > 0 ? "高于" : "低于";
      const fmt = key === "sat" ? (x) => (x * 100).toFixed(0) + "%" : (x) => x.toFixed(1);
      return `${labelOf(key)} ${fmt(v)}（${dir}中位数 ${fmt(med)}，${Math.abs(z).toFixed(1)}σ）`;
    });
    out.push(`「${row.name}」${parts.join("、")}。`);
  }
  // 谁最亮、谁最暖：跟"一致性"无关，但人眼最先看出来的就是这两条
  const byLuma = [...report.rows].sort((a, b) => b.values.luma - a.values.luma);
  const byWarm = [...report.rows].sort((a, b) => b.values.warmth - a.values.warmth);
  if (byLuma.length >= MIN_DOCS && byLuma[0].values.luma - byLuma[byLuma.length - 1].values.luma >= 6) {
    out.push(`最亮的是「${byLuma[0].name}」（L ${byLuma[0].values.luma.toFixed(0)}），最暗的是「${byLuma[byLuma.length - 1].name}」（L ${byLuma[byLuma.length - 1].values.luma.toFixed(0)}）。`);
  }
  if (byWarm.length >= MIN_DOCS && byWarm[0].values.warmth - byWarm[byWarm.length - 1].values.warmth >= 4) {
    out.push(`最暖的是「${byWarm[0].name}」（b* ${byWarm[0].values.warmth.toFixed(1)}），最冷的是「${byWarm[byWarm.length - 1].name}」（b* ${byWarm[byWarm.length - 1].values.warmth.toFixed(1)}）。`);
  }
  return out;
}
