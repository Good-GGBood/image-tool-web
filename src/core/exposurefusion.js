// 曝光合成：把同一场景、不同快门的几张叠成一张 —— 暗部取那张曝光足的，亮部取那张没溢出的。
//
// 三条判据（Mertens 那套的权重）：
//   1. 对比度：局部拉普拉斯有多大。清晰的边缘才值得被选中。
//   2. 饱和度：这一点的 RGB 差异有多大。过曝和欠曝的地方都会褪成灰。
//   3. 曝光合适度：亮度离 0.5 有多近。这条是主力，另两条只是防止「选到一片糊的中间调」。
//
// 为什么要拉普拉斯金字塔：直接按权重逐像素加权，选区边界上会出现一圈光晕
// （亮的窗框外面那圈灰边）。分层之后每一层只混它自己那一段频率，低频（整体亮度）
// 用大范围权重过渡、高频（边缘细节）用小范围权重，交界就干净了。
//
// 它不吃单张图，所以不进像素管线：由面板自己「取画布 → 对齐 → 融合 → 编码 → 下载」。

export const DEFAULT = {
  contrast: 100,
  saturation: 100,
  exposure: 100,
  pivot: 50,
  levels: 4,
  strength: 100,
};

export const MIN_LEVELS = 1;
export const MAX_LEVELS = 6;
export const MIN_PIVOT = 20;
export const MAX_PIVOT = 80;
export const EPS = 1e-4;
const EXPOSURE_SIGMA = 0.2;

const KR = 0.299;
const KG = 0.587;
const KB = 0.114;

function num(v, fallback) {
  if (v === null || v === undefined || v === "") return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

export function normalize(opts = {}) {
  const o = opts ?? {};
  return {
    contrast: clamp(Math.round(num(o.contrast, DEFAULT.contrast)), 0, 100),
    saturation: clamp(Math.round(num(o.saturation, DEFAULT.saturation)), 0, 100),
    exposure: clamp(Math.round(num(o.exposure, DEFAULT.exposure)), 0, 100),
    pivot: clamp(Math.round(num(o.pivot, DEFAULT.pivot)), MIN_PIVOT, MAX_PIVOT),
    levels: clamp(Math.round(num(o.levels, DEFAULT.levels)), MIN_LEVELS, MAX_LEVELS),
    strength: clamp(Math.round(num(o.strength, DEFAULT.strength)), 0, 100),
  };
}

export function isIdentity(opts) {
  const o = normalize(opts);
  return o.strength <= 0.5;
}

/** 权重图：三项判据各取多少次幂。0 就是「不看这一项」。 */
export function weightMap(data, width, height, opts = {}) {
  const o = normalize(opts);
  const n = width * height;
  const out = new Float32Array(n);
  if (!data || data.length < n * 4 || n < 1) return out;

  const wc = o.contrast / 100;
  const ws = o.saturation / 100;
  const we = o.exposure / 100;

  const luma = new Float32Array(n);
  for (let i = 0, j = 0; i < n; i += 1, j += 4) {
    luma[i] = (KR * data[j] + KG * data[j + 1] + KB * data[j + 2]) / 255;
  }

  for (let y = 0; y < height; y += 1) {
    const up = y > 0 ? y - 1 : 0;
    const dn = y < height - 1 ? y + 1 : height - 1;
    for (let x = 0; x < width; x += 1) {
      const i = y * width + x;
      const j = i * 4;
      const l = x > 0 ? i - 1 : i;
      const r = x < width - 1 ? i + 1 : i;
      // 对比度：四邻拉普拉斯的绝对值，边界上夹取而不是补零
      const lap = Math.abs(4 * luma[i] - luma[l] - luma[r] - luma[up * width + x] - luma[dn * width + x]);
      // 饱和度：这一点的 RGB 差多大。灰度像素按 0 算，过曝的白也按 0 算
      const rr = data[j];
      const gg = data[j + 1];
      const bb = data[j + 2];
      const mx = rr > gg ? (rr > bb ? rr : bb) : gg > bb ? gg : bb;
      const mn = rr < gg ? (rr < bb ? rr : bb) : gg < bb ? gg : bb;
      const sat = (mx - mn) / 255;
      // 曝光合适度：高斯，顶点在 pivot（默认 0.5）。调高就是「偏暗的帧更受宠」
      const d = luma[i] - o.pivot / 100;
      const well = Math.exp(-(d * d) / (2 * EXPOSURE_SIGMA * EXPOSURE_SIGMA));

      let w = 1;
      if (wc > 0) w *= Math.pow(lap * 6 + EPS, wc);
      if (ws > 0) w *= Math.pow(sat + EPS, ws);
      if (we > 0) w *= Math.pow(well + EPS, we);
      out[i] = w;
    }
  }
  return out;
}

/** 2×2 盒式降采样，宽高各自折半（奇数取 ceiling 后再裁） */
function downsample(src, w, h) {
  const dw = Math.max(1, w >> 1);
  const dh = Math.max(1, h >> 1);
  const out = new Float32Array(dw * dh);
  for (let y = 0; y < dh; y += 1) {
    const y0 = Math.min(h - 1, y * 2);
    const y1 = Math.min(h - 1, y0 + 1);
    for (let x = 0; x < dw; x += 1) {
      const x0 = Math.min(w - 1, x * 2);
      const x1 = Math.min(w - 1, x0 + 1);
      out[y * dw + x] = (src[y0 * w + x0] + src[y0 * w + x1] + src[y1 * w + x0] + src[y1 * w + x1]) * 0.25;
    }
  }
  return { data: out, width: dw, height: dh };
}

/** 双线性放大到指定尺寸（金字塔塌陷用） */
function upsample(src, sw, sh, dw, dh) {
  const out = new Float32Array(dw * dh);
  if (dw < 1 || dh < 1) return out;
  const fx = sw / dw;
  const fy = sh / dh;
  for (let y = 0; y < dh; y += 1) {
    const sy = clamp((y + 0.5) * fy - 0.5, 0, sh - 1);
    const y0 = Math.floor(sy);
    const y1 = Math.min(sh - 1, y0 + 1);
    const ty = sy - y0;
    for (let x = 0; x < dw; x += 1) {
      const sx = clamp((x + 0.5) * fx - 0.5, 0, sw - 1);
      const x0 = Math.floor(sx);
      const x1 = Math.min(sw - 1, x0 + 1);
      const tx = sx - x0;
      const a = src[y0 * sw + x0] * (1 - tx) + src[y0 * sw + x1] * tx;
      const b = src[y1 * sw + x0] * (1 - tx) + src[y1 * sw + x1] * tx;
      out[y * dw + x] = a * (1 - ty) + b * ty;
    }
  }
  return out;
}

/** 高斯金字塔：每一层是下一层降采样的一半 */
function gaussPyramid(src, w, h, levels) {
  const out = [{ data: src, width: w, height: h }];
  for (let k = 1; k < levels; k += 1) {
    const prev = out[k - 1];
    if (prev.width < 4 || prev.height < 4) break;
    out.push(downsample(prev.data, prev.width, prev.height));
  }
  return out;
}

/** 拉普拉斯金字塔：本层减去把上层放大回来的结果，最顶一层保留原样 */
function laplacianPyramid(gp) {
  const out = [];
  for (let k = 0; k < gp.length; k += 1) {
    const cur = gp[k];
    if (k === gp.length - 1) {
      out.push({ data: cur.data, width: cur.width, height: cur.height });
      continue;
    }
    const nxt = gp[k + 1];
    const up = upsample(nxt.data, nxt.width, nxt.height, cur.width, cur.height);
    const lap = new Float32Array(cur.width * cur.height);
    for (let i = 0; i < lap.length; i += 1) lap[i] = cur.data[i] - up[i];
    out.push({ data: lap, width: cur.width, height: cur.height });
  }
  return out;
}

function pickFrames(frames, width, height) {
  const out = [];
  if (!Array.isArray(frames)) return out;
  const need = width * height * 4;
  for (const f of frames) {
    if (!f || !f.data) continue;
    if (f.data.length < need) continue;
    if (Math.floor(f.width) !== width || Math.floor(f.height) !== height) continue;
    out.push(f);
  }
  return out;
}

/**
 * 融合一叠不同曝光的帧。
 * frames: [{ data: Uint8ClampedArray, width, height }]，尺寸必须一致（不一致直接跳过）
 * 返回 { touched, count, levels, used }，第三张及以后的帧按同一套权重一起参与。
 */
export function fuseExposures(frames, width, height, opts = {}) {
  const o = normalize(opts);
  const w = Math.floor(width);
  const h = Math.floor(height);
  const n = w * h;
  const list = pickFrames(frames, w, h);
  if (n < 1 || list.length < 2 || o.strength <= 0.5) {
    const first = list[0];
    const copy = first ? new Uint8ClampedArray(first.data.subarray(0, n * 4)) : new Uint8ClampedArray(n * 4);
    return { data: copy, touched: 0, count: 0, levels: 1 };
  }

  // 权重先各自归一化到「同一像素上所有帧加起来等于 1」
  const raw = list.map((f) => weightMap(f.data, w, h, o));
  const weights = raw.map(() => new Float32Array(n));
  for (let i = 0; i < n; i += 1) {
    let sum = 0;
    for (let k = 0; k < raw.length; k += 1) sum += raw[k][i];
    if (sum <= 1e-12) {
      for (let k = 0; k < raw.length; k += 1) weights[k][i] = 1 / raw.length;
    } else {
      for (let k = 0; k < raw.length; k += 1) weights[k][i] = raw[k][i] / sum;
    }
  }

  // 权重的金字塔只跟判据有关，与通道无关 —— 一次算好，三个通道复用
  const wPyr = weights.map((wm) => gaussPyramid(wm, w, h, o.levels));
  const levels = Math.min(...wPyr.map((p) => p.length));

  const out = new Uint8ClampedArray(n * 4);
  const chan = new Float32Array(n);
  const plain = new Float32Array(n);

  for (let c = 0; c < 3; c += 1) {
    // 融合结果（金字塔形式），最底层是满分辨率
    const acc = [];
    for (let k = 0; k < list.length; k += 1) {
      const src = list[k].data;
      for (let i = 0; i < n; i += 1) chan[i] = src[i * 4 + c];
      const lap = laplacianPyramid(gaussPyramid(chan, w, h, levels));
      for (let L = 0; L < lap.length; L += 1) {
        const { data, width: lw, height: lh } = lap[L];
        const wk = wPyr[k][L].data;
        if (!acc[L]) acc[L] = new Float32Array(lw * lh);
        const bucket = acc[L];
        for (let i = 0; i < bucket.length; i += 1) bucket[i] += data[i] * wk[i];
      }
    }

    // 塌陷：从最顶层往下，逐层加回来
    let cur = acc[levels - 1];
    let cw = wPyr[0][levels - 1].width;
    let ch = wPyr[0][levels - 1].height;
    for (let L = levels - 2; L >= 0; L -= 1) {
      const target = wPyr[0][L];
      const up = upsample(cur, cw, ch, target.width, target.height);
      const bucket = acc[L];
      for (let i = 0; i < up.length; i += 1) up[i] += bucket[i];
      cur = up;
      cw = target.width;
      ch = target.height;
    }

    // 强度：与「简单平均」之间插值
    if (o.strength >= 100) {
      for (let i = 0; i < n; i += 1) out[i * 4 + c] = cur[i];
    } else {
      for (let i = 0; i < n; i += 1) plain[i] = 0;
      for (let k = 0; k < list.length; k += 1) {
        const src = list[k].data;
        for (let i = 0; i < n; i += 1) plain[i] += src[i * 4 + c];
      }
      const t = o.strength / 100;
      for (let i = 0; i < n; i += 1) {
        const base = plain[i] / list.length;
        out[i * 4 + c] = base + (cur[i] - base) * t;
      }
    }
  }

  // alpha 取最大值：任何一张在那一点不透明，结果就不透明
  for (let i = 0; i < n; i += 1) {
    let a = 0;
    for (let k = 0; k < list.length; k += 1) {
      const v = list[k].data[i * 4 + 3];
      if (v > a) a = v;
    }
    out[i * 4 + 3] = a;
  }

  let touched = 0;
  const first = list[0].data;
  for (let i = 0; i < n; i += 1) {
    if (Math.abs(out[i * 4] - first[i * 4]) > 1 || Math.abs(out[i * 4 + 1] - first[i * 4 + 1]) > 1) touched += 1;
  }

  return { data: out, touched, count: list.length, levels };
}

export { downsample, upsample };
