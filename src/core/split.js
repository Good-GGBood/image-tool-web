// 切图：把一张图按行列切成若干块。纯几何，零 DOM 依赖。
// 坐标全部是源图像素，交给 pipeline 的 crop 用。

export const DEFAULT = { cols: 3, rows: 3 };

export const PRESETS = [
  { key: "3x3", label: "九宫格", cols: 3, rows: 3 },
  { key: "2x2", label: "四宫格", cols: 2, rows: 2 },
  { key: "1x2", label: "上下两半", cols: 1, rows: 2 },
  { key: "1x4", label: "长图四段", cols: 1, rows: 4 },
  { key: "2x1", label: "左右两半", cols: 2, rows: 1 },
];

/** 份数夹在 1..12，越大越碎，超过 12 没实际用途还费内存 */
export function clampCount(n, fallback = 1) {
  const v = Math.round(Number(n));
  if (!Number.isFinite(v)) return fallback;
  return Math.max(1, Math.min(12, v));
}

/** 一块至少包含一个像素。面板、预览和文件名都采用实际列数与行数。 */
export function sliceGrid(width, height, opts = {}) {
  return {
    cols: Math.min(width, clampCount(opts.cols ?? DEFAULT.cols)),
    rows: Math.min(height, clampCount(opts.rows ?? DEFAULT.rows)),
  };
}

/**
 * 切成 slices。
 * 用累计边界而不是 `i * (w / cols)`，这样除不尽时的余数会均匀摊到每块上，
 * 不会出现最后一块比别人窄一个像素的尴尬。
 * @returns {{x:number,y:number,w:number,h:number,col:number,row:number}[]}
 */
export function computeSlices(width, height, opts = {}) {
  if (![width, height].every(n => Number.isSafeInteger(n) && n > 0)) return [];
  const { cols, rows } = sliceGrid(width, height, opts);

  const xs = edges(width, cols);
  const ys = edges(height, rows);

  const out = [];
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      const x = xs[col];
      const y = ys[row];
      out.push({ x, y, w: xs[col + 1] - x, h: ys[row + 1] - y, col, row });
    }
  }
  return out;
}

/** 累计取整的边界数组，长度 count+1，首尾必定是 0 与 total */
function edges(total, count) {
  const list = [0];
  for (let i = 1; i < count; i++) list.push(Math.round((total * i) / count));
  list.push(total);
  return list;
}

/** 切分线的位置（0~1 归一化），预览层直接用百分比画 */
export function splitLines(cols, rows, width, height) {
  function boundaries(n, size) {
    const count = clampCount(n);
    const pixels = size ?? count;
    return edges(pixels, Math.min(pixels, count)).slice(1, -1).map(x => x / pixels);
  }
  return { vertical: boundaries(cols, width), horizontal: boundaries(rows, height) };
}

/** 导出文件名：底名 + 位置编号，从 1 开始，按行优先 */
export function sliceName(base, slice, cols, rows = 1) {
  const n = slice.row * clampCount(cols) + slice.col + 1;
  const digits = clampCount(cols) * clampCount(rows) >= 100 ? 3 : 2;
  return `${base}-${String(n).padStart(digits, "0")}`;
}
