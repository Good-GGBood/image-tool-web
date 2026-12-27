// 贴纸描边：沿不透明区域的外缘加一圈颜色。
//
// 抠图出来后主体贴在透明底上，直接存 PNG 边缘是硬切的；电商贴纸那种"白边"是沿 alpha
// 外缘往外扩几个像素再填色。这里只做 alpha 通道的形态学：先取 alpha 当掩模，做一遍
// 可分离的方形膨胀（滑窗最大值），要柔化再做一遍盒式均值，最后按掩模值铺色。

export const DEFAULT = { width: 0, soft: 0, color: "#ffffff" };
export const MAX_WIDTH = 40;
export const MAX_SOFT = 24;
/** alpha 低于这个值当透明：JPEG 转 PNG、缩放插值都会在边缘留下 1–3 的噪声 */
export const ALPHA_FLOOR = 8;

const clamp = (n, lo, hi) => (n < lo ? lo : n > hi ? hi : n);
const num = (v, fallback, lo, hi) => {
  const n = Number(v ?? fallback);
  return Number.isFinite(n) ? clamp(n, lo, hi) : fallback;
};

export function normalize(opts = {}) {
  const o = opts ?? {};
  return {
    width: Math.round(num(o.width, DEFAULT.width, 0, MAX_WIDTH)),
    soft: Math.round(num(o.soft, DEFAULT.soft, 0, MAX_SOFT)),
    color: /^#[0-9a-f]{6}$/i.test(String(o.color ?? "")) ? String(o.color) : DEFAULT.color,
  };
}

export function isIdentity(opts) {
  return normalize(opts).width < 1;
}

export function hexRgb(hex) {
  const s = String(hex ?? "").replace("#", "");
  if (!/^[0-9a-f]{6}$/i.test(s)) return [255, 255, 255];
  return [parseInt(s.slice(0, 2), 16), parseInt(s.slice(2, 4), 16), parseInt(s.slice(4, 6), 16)];
}

/** 从 RGBA 里取出 alpha 当掩模；低于 ALPHA_FLOOR 的算全透明 */
export function extractMask(data, width, height) {
  const n = Math.max(0, Math.floor(width * height));
  const mask = new Uint8Array(n);
  for (let i = 0, p = 3; i < n; i++, p += 4) {
    const a = data[p] | 0;
    mask[i] = a < ALPHA_FLOOR ? 0 : a;
  }
  return mask;
}

/** 一行滑窗最大值：单调队列，O(每像素一次) —— 朴素实现 40px 半径在 12MP 上要十亿次比较 */
function maxLine(src, dst, len, stride, base, radius, queue) {
  const q = queue;
  let head = 0;
  let tail = 0;
  for (let x = 0; x < len + radius; x++) {
    if (x < len) {
      const v = src[base + x * stride];
      while (tail > head && src[base + q[tail - 1] * stride] <= v) tail -= 1;
      q[tail] = x;
      tail += 1;
    }
    const o = x - radius;
    if (o < 0) continue;
    while (q[head] < o - radius) head += 1;
    dst[base + o * stride] = src[base + q[head] * stride];
  }
}

/** 方形膨胀（Chebyshev 距离）：横一趟竖一趟，等于边长 2r+1 的方窗取最大 */
export function dilateMask(mask, width, height, radius = 1) {
  const r = Math.round(clamp(num(radius, 1, 0, MAX_WIDTH), 0, MAX_WIDTH));
  const n = Math.max(0, Math.floor(width * height));
  const out = new Uint8Array(n);
  if (!n) return out;
  out.set(mask.subarray(0, n));
  if (!r) return out;
  const tmp = new Uint8Array(n);
  const queue = new Int32Array(Math.max(width, height)); // 每行复用，别给 3000 行各分配一次
  for (let y = 0; y < height; y++) maxLine(out, tmp, width, 1, y * width, r, queue);
  for (let x = 0; x < width; x++) maxLine(tmp, out, height, width, x, r, queue);
  return out;
}

/** 盒式均值柔化（可分离，前缀和实现）；半径 0 原样返回 */
export function blurMask(mask, width, height, radius = 0) {
  const r = Math.round(clamp(num(radius, 0, 0, MAX_SOFT), 0, MAX_SOFT));
  const n = Math.max(0, Math.floor(width * height));
  if (!n || !r) return Uint8Array.from(mask.subarray(0, n));
  const tmp = new Float32Array(n);
  const out = new Uint8Array(n);
  // 横：前缀和，边界按窗口实际覆盖的像素数平均（不是补零，否则画面边会整体变暗）
  const acc = new Float64Array(width + 1);
  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) acc[x + 1] = acc[x] + mask[row + x];
    for (let x = 0; x < width; x++) {
      const lo = Math.max(0, x - r);
      const hi = Math.min(width - 1, x + r);
      tmp[row + x] = (acc[hi + 1] - acc[lo]) / (hi - lo + 1);
    }
  }
  // 竖：同样前缀和，从 tmp 读、写进 out
  const col = new Float64Array(height + 1);
  for (let x = 0; x < width; x++) {
    for (let y = 0; y < height; y++) col[y + 1] = col[y] + tmp[y * width + x];
    for (let y = 0; y < height; y++) {
      const lo = Math.max(0, y - r);
      const hi = Math.min(height - 1, y + r);
      out[y * width + x] = (col[hi + 1] - col[lo]) / (hi - lo + 1);
    }
  }
  return out;
}

/** 描边掩模 = alpha 膨胀 width 像素，再按 soft 柔化 */
export function outlineMask(data, width, height, opts = {}) {
  const o = normalize(opts);
  const base = extractMask(data, width, height);
  if (o.width < 1) return base;
  const grown = dilateMask(base, width, height, o.width);
  return o.soft > 0 ? blurMask(grown, width, height, o.soft) : grown;
}

/**
 * 描边会往画面外长出 width 像素、再柔化 soft 像素，所以输出必须留出一圈边 ——
 * 不留就是把描边直接切掉，只剩内侧一半。
 */
export function outlineSize(width, height, opts = {}) {
  const o = normalize(opts);
  const pad = o.width < 1 ? 0 : o.width + o.soft;
  return {
    width: Math.max(1, Math.round(width + pad * 2)),
    height: Math.max(1, Math.round(height + pad * 2)),
    pad,
  };
}

/** 把掩模铺成一层纯色 RGBA，alpha 取掩模值 —— 叠在原图下面就是描边 */
export function buildOutline(mask, width, height, opts = {}) {
  const o = normalize(opts);
  const [r, g, b] = hexRgb(o.color);
  const n = Math.max(0, Math.floor(width * height));
  const out = new Uint8ClampedArray(n * 4);
  for (let i = 0, p = 0; i < n; i++, p += 4) {
    const a = mask[i];
    if (!a) continue;
    out[p] = r;
    out[p + 1] = g;
    out[p + 2] = b;
    out[p + 3] = a;
  }
  return out;
}

/** 不透明像素占比：全不透明的图（没抠过）描边只会出现在画面边缘，面板拿它提示 */
export function opaqueRatio(mask) {
  if (!mask.length) return 0;
  let n = 0;
  for (let i = 0; i < mask.length; i++) if (mask[i] >= ALPHA_FLOOR) n += 1;
  return n / mask.length;
}
