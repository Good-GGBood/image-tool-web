/**
 * 色调匹配：把一张参考图的"调子"套到当前图上。
 *
 * 两件事分开看：
 *   - 参考图只贡献一份统计（每通道 256 箱直方图 + 均值方差），不贡献像素。
 *     存统计不存图，是因为一张 4000×3000 的参考图存成像素就是 48MB，
 *     而 3×256 个箱子的直方图足够把分布还原出来，还能进撤销栈。
 *   - 对齐方式两种：
 *     hist 按分布对齐 —— 源图第 p 百分位的亮度，落到参考图第 p 百分位的亮度。
 *          适合"这张片子要跟那张一个调子"，天、肤色、暗部层次都能对上。
 *     mean 按均值方差 —— 只对齐平均值与离散度，形状不动。
 *          适合"亮一点、灰一点"这种程度上的靠拢，不会把直方图改出双峰。
 *
 * 与色阶的区别：色阶是把指定暗点/亮点拉到 0 与 255，是"我告诉你目标在哪"；
 * 这里是"照那张图的样子办"，目标由参考图算出来。
 */

export const MODES = [
  ["hist", "按分布对齐"],
  ["mean", "按均值方差"],
];

export const DEFAULT = { strength: 0, mode: "hist", ref: null };

const BINS = 256;

function num(v, fallback) {
  if (v === null || v === undefined || v === "") return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

export function normalize(opts) {
  const o = opts ?? {};
  const mode = MODES.some(([key]) => key === o.mode) ? o.mode : "hist";
  const strength = Math.max(0, Math.min(100, num(o.strength, DEFAULT.strength)));
  return { strength, mode, ref: o.ref ?? null };
}

export function isIdentity(opts) {
  if (!opts) return true;
  if (!(num(opts.strength, 0) > 0.5)) return true;
  const ref = opts.ref;
  if (!ref || !Array.isArray(ref.hist) || ref.hist.length !== 3) return true;
  return !(ref.count > 0);
}

/**
 * 从参考图的像素里读出统计。
 * @param {Uint8ClampedArray} data
 * @param {number} width
 * @param {number} height
 * @returns {{hist: Uint32Array[], count: number, mean: number[], std: number[]}|null}
 */
export function readRef(data, width, height) {
  const w = Math.max(0, Math.floor(width));
  const h = Math.max(0, Math.floor(height));
  if (!data || !w || !h) return null;
  const hist = [new Uint32Array(BINS), new Uint32Array(BINS), new Uint32Array(BINS)];
  const sum = [0, 0, 0];
  const sumSq = [0, 0, 0];
  let count = 0;
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] === 0) continue;
    count += 1;
    for (let c = 0; c < 3; c += 1) {
      const v = data[i + c];
      hist[c][v] += 1;
      sum[c] += v;
      sumSq[c] += v * v;
    }
  }
  if (!count) return null;
  const mean = [0, 0, 0];
  const std = [0, 0, 0];
  for (let c = 0; c < 3; c += 1) {
    mean[c] = sum[c] / count;
    // 总体标准差：参考图被当成"一整张分布"看，不是抽样估计
    std[c] = Math.sqrt(Math.max(0, sumSq[c] / count - mean[c] * mean[c]));
  }
  return { hist, count, mean, std };
}

/** 累积分布，返回 256 项、末项为 1 的数组。 */
function cdfOf(hist, count) {
  const out = new Float64Array(BINS);
  let acc = 0;
  for (let v = 0; v < BINS; v += 1) {
    acc += hist[v];
    out[v] = count ? acc / count : 0;
  }
  return out;
}

/** 按分布对齐：源图每个值落到参考图同一百分位上的值。 */
function histMap(srcHist, srcCount, ref) {
  const srcCdf = cdfOf(srcHist, srcCount);
  const map = new Uint8Array(BINS);
  let j = 0;
  for (let v = 0; v < BINS; v += 1) {
    const p = srcCdf[v];
    while (j < BINS - 1 && ref.cdf[j] < p) j += 1;
    map[v] = j;
  }
  return map;
}

/** 按均值方差对齐：只挪平均值、伸缩离散度。 */
function meanMap(srcMean, srcStd, refMean, refStd) {
  const map = new Uint8Array(BINS);
  const k = srcStd > 1e-6 ? refStd / srcStd : 1;
  for (let v = 0; v < BINS; v += 1) {
    const out = (v - srcMean) * k + refMean;
    map[v] = out < 0 ? 0 : out > 255 ? 255 : Math.round(out);
  }
  return map;
}

/**
 * 应用。参考统计里的 hist 用不上百分位时才现算 CDF，所以这里按 mode 各走一条。
 * @param {Uint8ClampedArray} data
 * @param {number} width
 * @param {number} height
 * @param {object} ref 参考统计（readRef 的返回值）
 * @param {{strength?:number, mode?:string}} opts
 * @returns {{touched: boolean, mean?: number[], std?: number[]}}
 */
export function matchColors(data, width, height, ref, opts = {}) {
  const o = normalize({ ...opts, ref });
  if (isIdentity(o)) return { touched: false };
  const w = Math.max(1, Math.floor(width));
  const h = Math.max(1, Math.floor(height));

  // 源图自己的统计：直方图要现数，均值方差顺手一起算
  const srcHist = [new Uint32Array(BINS), new Uint32Array(BINS), new Uint32Array(BINS)];
  const sum = [0, 0, 0];
  const sumSq = [0, 0, 0];
  let count = 0;
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] === 0) continue;
    count += 1;
    for (let c = 0; c < 3; c += 1) {
      const v = data[i + c];
      srcHist[c][v] += 1;
      sum[c] += v;
      sumSq[c] += v * v;
    }
  }
  if (!count) return { touched: false };
  const srcMean = [0, 0, 0];
  const srcStd = [0, 0, 0];
  for (let c = 0; c < 3; c += 1) {
    srcMean[c] = sum[c] / count;
    srcStd[c] = Math.sqrt(Math.max(0, sumSq[c] / count - srcMean[c] * srcMean[c]));
  }

  const refCdfReady = Array.isArray(ref.cdf) && ref.cdf.length === 3
    ? ref
    : { ...ref, cdf: ref.hist.map((hh) => cdfOf(hh, ref.count)) };
  const maps = [];
  for (let c = 0; c < 3; c += 1) {
    maps.push(o.mode === "mean"
      ? meanMap(srcMean[c], srcStd[c], ref.mean[c], ref.std[c])
      : histMap(srcHist[c], count, { cdf: refCdfReady.cdf[c] }));
  }

  const k = o.strength / 100;
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] === 0) continue;
    for (let c = 0; c < 3; c += 1) {
      const v = data[i + c];
      const to = maps[c][v];
      data[i + c] = k >= 1 ? to : Math.round(v + (to - v) * k);
    }
  }
  return { touched: true, mean: srcMean, std: srcStd };
}
