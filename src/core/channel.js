// 通道混合：输出的每个通道都是三个输入通道的加权和。
//
// 这跟调色、色相、黑白都不一样 —— 那三个都是"按像素改值"，这个改的是通道之间的关系：
// 红通道里掺多少绿、蓝通道里掺多少红。交换红蓝、做红外假色、给偏色照片校色，都是这一套。
//
// 矩阵以百分数存（100 = 原样），三行分别是输出 R / G / B 的配方，每行三个数。
// 三行完全相同 ⟺ 每个输入通道被三个输出等量取用 ⟺ 结果必然是灰的。

export const IDENTITY = [
  [100, 0, 0],
  [0, 100, 0],
  [0, 0, 100],
];

export const DEFAULT = { matrix: null, amount: 1 };

export const PRESETS = [
  { key: "none", label: "不改", matrix: null },
  {
    key: "swapRB",
    label: "换红蓝",
    matrix: [
      [0, 0, 100],
      [0, 100, 0],
      [100, 0, 0],
    ],
  },
  {
    key: "infrared",
    label: "假红外",
    // 红外片把绿色（叶绿素反光最强）当成红通道用：植被发白发亮，天空压暗
    matrix: [
      [0, 130, -30],
      [0, 100, 0],
      [0, 30, 70],
    ],
  },
  {
    key: "warm",
    label: "加深暖调",
    matrix: [
      [115, 0, 0],
      [0, 100, 0],
      [0, 0, 85],
    ],
  },
  {
    key: "cool",
    label: "加深冷调",
    matrix: [
      [85, 0, 0],
      [0, 100, 0],
      [0, 0, 115],
    ],
  },
  {
    key: "monoRed",
    label: "只用红通道",
    // 三个输出全拿红通道：等于"用红光曝光"，噪点最少但肤色发白
    matrix: [
      [100, 0, 0],
      [100, 0, 0],
      [100, 0, 0],
    ],
  },
  {
    key: "monoGreen",
    label: "只用绿通道",
    matrix: [
      [0, 100, 0],
      [0, 100, 0],
      [0, 100, 0],
    ],
  },
  {
    key: "monoBlue",
    label: "只用蓝通道",
    matrix: [
      [0, 0, 100],
      [0, 0, 100],
      [0, 0, 100],
    ],
  },
];

/** 夹到 ±200%：再大也只是把通道顶爆成纯色，没有信息量 */
const clampPct = (v) => {
  const n = Number(v);
  if (!Number.isFinite(n)) return 0;
  return Math.max(-200, Math.min(200, n));
};

/**
 * 百分数矩阵 -> 0–1 系数的 9 个数（行优先）。
 * @param {number[][]|null} matrix
 * @returns {Float64Array|null} 长度 9，非法输入返回 null
 */
export function normalizeMatrix(matrix) {
  if (!Array.isArray(matrix) || matrix.length !== 3) return null;
  const out = new Float64Array(9);
  for (let r = 0; r < 3; r++) {
    const row = matrix[r];
    if (!Array.isArray(row) || row.length !== 3) return null;
    for (let c = 0; c < 3; c++) out[r * 3 + c] = clampPct(row[c]) / 100;
  }
  return out;
}

/**
 * 按通道混合原地改 data 的 RGB，alpha 不动。
 * @param {Uint8ClampedArray} data
 * @param {number} width @param {number} height
 * @param {{matrix?:number[][]|null, amount?:number}} opts
 * @returns {boolean} 是否真的改了
 */
export function mixChannels(data, width, height, opts = {}) {
  const { matrix = null, amount = 1 } = opts;
  const m = normalizeMatrix(matrix);
  if (!m) return false;
  const a = Math.max(0, Math.min(1, amount));
  if (a <= 0) return false;
  const keep = 1 - a;

  // 混成单位矩阵且强度 100%：跟没改一样，别白跑一遍（600 万像素要 40ms）
  const identity =
    Math.abs(m[0] - 1) < 1e-9 && Math.abs(m[1]) < 1e-9 && Math.abs(m[2]) < 1e-9 &&
    Math.abs(m[3]) < 1e-9 && Math.abs(m[4] - 1) < 1e-9 && Math.abs(m[5]) < 1e-9 &&
    Math.abs(m[6]) < 1e-9 && Math.abs(m[7]) < 1e-9 && Math.abs(m[8] - 1) < 1e-9;
  if (identity && a >= 1) return false;

  const [rr, rg, rb, gr, gg, gb, br, bg, bb] = m;
  const total = width * height * 4;
  for (let i = 0; i < total; i += 4) {
    if (data[i + 3] === 0) continue;
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    const nr = r * rr + g * rg + b * rb;
    const ng = r * gr + g * gg + b * gb;
    const nb = r * br + g * bg + b * bb;
    if (a >= 1) {
      data[i] = nr;
      data[i + 1] = ng;
      data[i + 2] = nb;
    } else {
      data[i] = keep * r + a * nr;
      data[i + 1] = keep * g + a * ng;
      data[i + 2] = keep * b + a * nb;
    }
  }
  return true;
}

/** 没给矩阵、或给了单位矩阵且强度满格，就是不动像素 */
export function isIdentity(opts = {}) {
  if (!opts || !opts.matrix) return true;
  const m = normalizeMatrix(opts.matrix);
  if (!m) return true;
  if (!(opts.amount > 0)) return true;
  if (opts.amount < 1) return false;
  return m[0] === 1 && m[1] === 0 && m[2] === 0 &&
    m[3] === 0 && m[4] === 1 && m[5] === 0 &&
    m[6] === 0 && m[7] === 0 && m[8] === 1;
}

/** 按预设 key 取矩阵（深拷贝），取不到返回 null */
export function matrixOf(key) {
  const p = PRESETS.find((x) => x.key === key);
  return p?.matrix ? p.matrix.map((row) => [...row]) : null;
}
