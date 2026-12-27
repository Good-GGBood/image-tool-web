/**
 * 镜头畸变校正：广角拍出来的直线是弯的 —— 地平线两头往下沉（桶形），或者门框往外鼓（枕形）。
 * 拉直只能绕中心转、透视校正只能把梯形掰成矩形，都治不了"中间正常、越靠边越弯"这种。
 *
 * 模型用一节多项式：rd = (1 + k1*ru² + k2*ru⁴) * ru / zoom。r 按半对角线归一化，
 * 所以画面四角处 r = 1，k1 的量级直接就是"角上偏移多少比例"，好估。
 *
 * 方向：对每个**输出**像素算它的半径 ru，去源图的 rd 处取样。这是反向映射，不用求逆
 * —— 逆映射正是我们要的方向，跟透视校正一个道理。
 *
 * 采样落在源图外时给全透明，不夹边缘：夹边缘会把图边缘抹成一圈同色条纹，而空白本来
 * 就该让人看见"这里没像素了"。不想留空白就把 zoom 调大。
 */

export const DEFAULT = { k1: 0, k2: 0, zoom: 1 };
/** k1 + k2 合起来最多 ±1，1 + k1 + k2 才不会变成 0 让采样整圈折叠 */
export const MAX_K1 = 0.6;
export const MAX_K2 = 0.4;
/** zoom 是放大倍数：>1 是把边缘裁掉换满幅，<1 会把画面缩进去留一圈透明 */
export const MIN_ZOOM = 0.5;
export const MAX_ZOOM = 2;

// 预设按"要修什么"给，不按"会造成什么"给：用户手上是已经歪了的图。
// k1 > 0 = 采样往外拉 = 抵消桶形（角上会缺像素，所以配套的 zoom 至少要 1 + k1 + k2 才刚好铺满）；
// k1 < 0 = 采样往里收 = 抵消枕形（不缺口，代价是画面被裁掉一圈）。
export const PRESETS = [
  { key: "none", label: "不动", k1: 0, k2: 0, zoom: 1 },
  { key: "barrel", label: "修桶形（广角）", k1: 0.28, k2: 0, zoom: 1.28 },
  { key: "barrel-strong", label: "修强桶形", k1: 0.46, k2: 0.08, zoom: 1.54 },
  { key: "pincushion", label: "修枕形（长焦）", k1: -0.22, k2: 0, zoom: 1 },
  { key: "fisheye", label: "修鱼眼", k1: 0.55, k2: 0.16, zoom: 1.71 },
];

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

function num(v, fallback, lo, hi) {
  if (v === null || v === undefined || v === "") return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? clamp(n, lo, hi) : fallback;
}

export function normalize(opts = {}) {
  const o = opts ?? {};
  return {
    k1: num(o.k1, DEFAULT.k1, -MAX_K1, MAX_K1),
    k2: num(o.k2, DEFAULT.k2, -MAX_K2, MAX_K2),
    zoom: num(o.zoom, DEFAULT.zoom, MIN_ZOOM, MAX_ZOOM),
  };
}

export function isIdentity(opts) {
  const o = normalize(opts);
  return Math.abs(o.k1) < 0.002 && Math.abs(o.k2) < 0.002 && Math.abs(o.zoom - 1) < 0.002;
}

export function presetOf(key) {
  const p = PRESETS.find((x) => x.key === key) ?? PRESETS[0];
  return { k1: p.k1, k2: p.k2, zoom: p.zoom };
}

/** 归一化输出半径 r 对应的采样半径倍数。zoom 越大，采样点越靠内（画面放大）。 */
export function radialAt(r, opts) {
  const o = normalize(opts);
  const r2 = r * r;
  return ((1 + o.k1 * r2 + o.k2 * r2 * r2) * r) / o.zoom;
}

/** 畸变校正不改画幅：尺寸进去什么样，出来什么样。 */
export function lensSize(width, height) {
  return { width: Math.max(1, Math.round(width)), height: Math.max(1, Math.round(height)) };
}

/**
 * 主过程。`src` 是 RGBA 缓冲，返回同尺寸的新缓冲，双线性插值；源图外给全透明。
 */
export function applyLens(src, width, height, opts) {
  const o = normalize(opts);
  const W = Math.max(1, Math.round(width));
  const H = Math.max(1, Math.round(height));
  const out = new Uint8ClampedArray(W * H * 4);
  if (!src) return out;
  if (isIdentity(o)) {
    out.set(src.subarray(0, out.length));
    return out;
  }

  const cx = (W - 1) / 2;
  const cy = (H - 1) / 2;
  const half = Math.hypot(W, H) / 2; // 半对角线：四角 r 恰好为 1
  const maxX = W - 1;
  const maxY = H - 1;

  for (let y = 0; y < H; y++) {
    const dy = (y - cy) / half;
    let idx = y * W * 4;
    for (let x = 0; x < W; x++, idx += 4) {
      const dx = (x - cx) / half;
      const r = Math.sqrt(dx * dx + dy * dy);
      if (r < 1e-9) {
        out[idx] = src[idx];
        out[idx + 1] = src[idx + 1];
        out[idx + 2] = src[idx + 2];
        out[idx + 3] = src[idx + 3];
        continue;
      }
      const s = radialAt(r, o) / r; // 同一方向上的缩放倍数，省一次逐像素开方
      const fx = cx + dx * half * s;
      const fy = cy + dy * half * s;
      if (!(fx >= 0 && fy >= 0 && fx <= maxX && fy <= maxY)) continue; // 越界留透明

      const x0 = fx | 0;
      const y0 = fy | 0;
      const x1 = x0 + 1 > maxX ? maxX : x0 + 1;
      const y1 = y0 + 1 > maxY ? maxY : y0 + 1;
      const tx = fx - x0;
      const ty = fy - y0;

      const i00 = (y0 * W + x0) * 4;
      const i10 = (y0 * W + x1) * 4;
      const i01 = (y1 * W + x0) * 4;
      const i11 = (y1 * W + x1) * 4;
      const w00 = (1 - tx) * (1 - ty);
      const w10 = tx * (1 - ty);
      const w01 = (1 - tx) * ty;
      const w11 = tx * ty;

      out[idx] = src[i00] * w00 + src[i10] * w10 + src[i01] * w01 + src[i11] * w11;
      out[idx + 1] = src[i00 + 1] * w00 + src[i10 + 1] * w10 + src[i01 + 1] * w01 + src[i11 + 1] * w11;
      out[idx + 2] = src[i00 + 2] * w00 + src[i10 + 2] * w10 + src[i01 + 2] * w01 + src[i11 + 2] * w11;
      out[idx + 3] = src[i00 + 3] * w00 + src[i10 + 3] * w10 + src[i01 + 3] * w01 + src[i11 + 3] * w11;
    }
  }
  return out;
}

/** 空白比例：面板拿它提示"角上还空着多少"。隔像素抽样，够准又不拖慢。 */
export function emptyRatio(src, width, height, opts) {
  const o = normalize(opts);
  if (isIdentity(o)) return 0;
  const W = Math.max(1, Math.round(width));
  const H = Math.max(1, Math.round(height));
  const cx = (W - 1) / 2;
  const cy = (H - 1) / 2;
  const half = Math.hypot(W, H) / 2;
  let empty = 0;
  let total = 0;
  for (let y = 0; y < H; y += 2) {
    const dy = (y - cy) / half;
    for (let x = 0; x < W; x += 2) {
      const dx = (x - cx) / half;
      const r = Math.sqrt(dx * dx + dy * dy);
      total++;
      if (r < 1e-9) continue;
      if (radialAt(r, o) > 1) empty++;
    }
  }
  return total ? empty / total : 0;
}
