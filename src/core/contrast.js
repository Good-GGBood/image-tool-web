// 对比度体检：这张图上放文字，放哪儿、用什么颜色，才看得清。
//
// 这是设计里最常被忽略的一件事：一张好看的图，白色标题压上去直接糊掉。
// 判断标准是现成的 —— WCAG 2.x 的对比度公式，(亮+0.05)/(暗+0.05)，1:1 到 21:1。
// 4.5:1 是正文的 AA 线，3:1 是大字（>=24px 或 >=19px 粗体）的 AA 线，7:1 是 AAA。
//
// 做法：把画面切成格子，每格单独算「白字压上去的对比度」与「黑字压上去的对比度」。
// 白字要看这一格**最亮**的像素（那是最坏情况），黑字要看**最暗**的像素。
// 所以同一格可能"白字勉强、黑字很稳"，面板会说清选哪个颜色。
//
// 一个容易搞错的地方：WCAG 的亮度是 sRGB 线性化之后的加权和，不是 (R+G+B)/3，
// 也不是 HSL 的 L。绿色权重 0.7152 是红色（0.2126）的三倍多 —— 纯绿的亮度是 0.7152，
// 而纯红的亮度只有 0.2126。用平均灰度算出来的对比度会系统性偏低。
//
// 零 DOM。

/** 正文的 AA 线 */
export const AA_TEXT = 4.5;
/** 大字（>=24px，或 >=19px 粗体）的 AA 线 */
export const AA_LARGE = 3;
/** 正文的 AAA 线 */
export const AAA_TEXT = 7;

/** 网格默认尺寸：8 列 6 行够看出"哪块干净"，再细就成噪声了 */
export const GRID_COLS = 8;
export const GRID_ROWS = 6;

/** sRGB 分量 → 线性光（WCAG 用的就是这个） */
const LIN = (() => {
  const t = new Float32Array(256);
  for (let v = 0; v < 256; v += 1) {
    const s = v / 255;
    t[v] = s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  }
  return t;
})();

/** WCAG 相对亮度：0（黑）到 1（白） */
export function luminance(r, g, b) {
  return 0.2126 * LIN[r] + 0.7152 * LIN[g] + 0.0722 * LIN[b];
}

/** 亮度 → 对比度（两个亮度值，顺序无所谓） */
export function ratioOf(l1, l2) {
  const hi = Math.max(l1, l2);
  const lo = Math.min(l1, l2);
  return (hi + 0.05) / (lo + 0.05);
}

/** 文字的对比度：白字（亮度 1）或黑字（亮度 0）压在某个背景亮度上 */
export function textRatio(background, white = true) {
  return ratioOf(background, white ? 1 : 0);
}

/** 分级：AAA / AA / 大字 AA / 不合格 */
export function gradeOf(ratio) {
  if (ratio >= AAA_TEXT) return "AAA";
  if (ratio >= AA_TEXT) return "AA";
  if (ratio >= AA_LARGE) return "仅大字";
  return "不合格";
}

/** 中位数（就地不改原数组） */
function median(values) {
  const a = [...values].sort((p, q) => p - q);
  if (!a.length) return 0;
  const mid = a.length >> 1;
  return a.length % 2 ? a[mid] : (a[mid - 1] + a[mid]) / 2;
}

/** 直方图求中位数：1024 格，比排序一整格的像素快得多 */
const BINS = 1024;
function medianFromHist(hist, count) {
  let acc = 0;
  const half = count / 2;
  for (let b = 0; b < BINS; b += 1) {
    acc += hist[b];
    if (acc >= half) return (b + 0.5) / BINS;
  }
  return 1;
}

/**
 * 把画面切成格子逐个算对比度。
 * @param {Uint8ClampedArray|Uint8Array} data RGBA
 * @param {{cols?:number, rows?:number}} [opts]
 */
export function analyze(data, width, height, opts = {}) {
  const w = Math.max(0, Math.floor(width));
  const h = Math.max(0, Math.floor(height));
  const cols = Math.max(1, Math.min(32, Math.floor(opts.cols ?? GRID_COLS)));
  const rows = Math.max(1, Math.min(32, Math.floor(opts.rows ?? GRID_ROWS)));
  const cells = [];
  const out = {
    width: w,
    height: h,
    cols,
    rows,
    cells,
    emptyCells: 0,
    pixels: 0,
    white: { cells: 0, passAA: 0, passLarge: 0, passAAA: 0, worst: 0, best: 0 },
    black: { cells: 0, passAA: 0, passLarge: 0, passAAA: 0, worst: 0, best: 0 },
    bestCell: null,
    worstCell: null,
  };
  if (!data || !w || !h) return out;

  const hist = new Uint32Array(BINS);
  for (let ry = 0; ry < rows; ry += 1) {
    for (let rx = 0; rx < cols; rx += 1) {
      const x0 = Math.floor((rx * w) / cols);
      const x1 = Math.floor(((rx + 1) * w) / cols);
      const y0 = Math.floor((ry * h) / rows);
      const y1 = Math.floor(((ry + 1) * h) / rows);
      hist.fill(0);
      let count = 0;
      let sum = 0;
      let darkest = 1;
      let brightest = 0;
      for (let y = y0; y < y1; y += 1) {
        const row = y * w;
        for (let x = x0; x < x1; x += 1) {
          const i = (row + x) * 4;
          if (data[i + 3] === 0) continue;
          const l = luminance(data[i], data[i + 1], data[i + 2]);
          count += 1;
          sum += l;
          if (l < darkest) darkest = l;
          if (l > brightest) brightest = l;
          hist[l >= 1 ? BINS - 1 : (l * BINS) | 0] += 1;
        }
      }
      const cell = {
        col: rx,
        row: ry,
        count,
        luminance: 0,
        darkest: 0,
        brightest: 0,
        median: 0,
        white: 0,
        black: 0,
        pick: "white",
        ratio: 0,
        grade: "不合格",
      };
      if (count) {
        cell.luminance = sum / count;
        cell.darkest = darkest;
        cell.brightest = brightest;
        cell.median = medianFromHist(hist, count);
        // 白字最怕亮背景，黑字最怕暗背景
        cell.white = textRatio(cell.brightest, true);
        cell.black = textRatio(cell.darkest, false);
        cell.pick = cell.white >= cell.black ? "white" : "black";
        cell.ratio = Math.max(cell.white, cell.black);
        cell.grade = gradeOf(cell.ratio);
        out.pixels += count;
      } else {
        out.emptyCells += 1;
      }
      cells.push(cell);
    }
  }

  for (const key of ["white", "black"]) {
    const usable = cells.filter((c) => c.count);
    if (!usable.length) continue;
    const s = out[key];
    s.cells = usable.length;
    s.worst = Math.min(...usable.map((c) => c[key]));
    s.best = Math.max(...usable.map((c) => c[key]));
    s.passAA = usable.filter((c) => c[key] >= AA_TEXT).length;
    s.passLarge = usable.filter((c) => c[key] >= AA_LARGE).length;
    s.passAAA = usable.filter((c) => c[key] >= AAA_TEXT).length;
  }

  const usable = cells.filter((c) => c.count);
  if (usable.length) {
    out.bestCell = usable.reduce((best, c) => (c.ratio > best.ratio ? c : best), usable[0]);
    out.worstCell = usable.reduce((worst, c) => (c.ratio < worst.ratio ? c : worst), usable[0]);
  }
  return out;
}

/** 结论：几条说清「能不能放字、放哪、什么色、多大字号」 */
export function verdictOf(report) {
  const out = [];
  const usable = report.cells.filter((c) => c.count);
  if (!usable.length) return ["这张图里没有可用像素。"];
  const n = usable.length;
  const passAA = usable.filter((c) => c.ratio >= AA_TEXT).length;
  const passLarge = usable.filter((c) => c.ratio >= AA_LARGE).length;
  const pct = (k) => `${Math.round((k / n) * 100)}%`;

  out.push(`${n} 个格子里，**${pct(passAA)}** 能放正文（≥${AA_TEXT}:1），**${pct(passLarge)}** 能放大字（≥${AA_LARGE}:1）。`);
  if (passAA === n) {
    out.push("整张图都够放正文：随便放，只要挑对比度最稳的那块。");
  } else if (passAA === 0) {
    out.push(`没有一块够放正文：要么加半透明底衬，要么只在 ${pct(passLarge)} 的区域放大字（≥24px）。`);
  } else {
    out.push(`正文得避开其余 ${pct(n - passAA)} 的区域：那块最坏只有 ${report.worstCell.ratio.toFixed(1)}:1。`);
  }
  const b = report.bestCell;
  const bName = b.pick === "white" ? "白字" : "黑字";
  out.push(`最稳的一格在第 ${b.col + 1} 列第 ${b.row + 1} 行（${bName} ${b.ratio.toFixed(1)}:1，${b.grade}）。`);
  // 白字黑字谁整体更强：按中位数比，避免被单格带偏
  const whiteMed = median(usable.map((c) => c.white));
  const blackMed = median(usable.map((c) => c.black));
  const better = whiteMed >= blackMed ? "白字" : "黑字";
  out.push(`整体上${better}更稳（中位 ${Math.max(whiteMed, blackMed).toFixed(1)}:1，另一种 ${Math.min(whiteMed, blackMed).toFixed(1)}:1）。`);
  if (report.black.passAA > report.white.passAA) {
    out.push(`黑字能放正文的格子比白字多 ${report.black.passAA - report.white.passAA} 个 —— 这张图偏亮。`);
  } else if (report.white.passAA > report.black.passAA) {
    out.push(`白字能放正文的格子比黑字多 ${report.white.passAA - report.black.passAA} 个 —— 这张图偏暗。`);
  }
  return out;
}

/** 一格的底色（给面板画格子用）：取平均亮度对应的中性灰 */
export function cellSwatch(cell) {
  const v = Math.round(255 * (cell.luminance <= 0 ? 0 : cell.luminance >= 1 ? 1 : cell.luminance ** (1 / 2.2)));
  const hex = v.toString(16).padStart(2, "0");
  return `#${hex}${hex}${hex}`;
}
