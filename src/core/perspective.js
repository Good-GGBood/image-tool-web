// 透视校正：把拍歪的四边形（斜着拍的门窗、白板、画）拉成正面矩形。
// 拉直只管旋转，管不了"近大远小"的梯形畸变 —— 那需要一个 3×3 的单应矩阵。
// 零 DOM：采样只吃 Uint8ClampedArray，Node 里能直接测。

export const DEFAULT = { quad: null };

/** 四边形按 TL / TR / BR / BL 排好。上层两点按 x 排，下层两点按 x 排 —— 只要不是跨 90° 翻转就够用。 */
export function orderQuad(points) {
  if (!Array.isArray(points) || points.length !== 4) return null;
  const pts = points.map((p) => ({ x: Number(p?.x) || 0, y: Number(p?.y) || 0 }));
  const byY = pts.slice().sort((a, b) => a.y - b.y);
  const top = byY.slice(0, 2).sort((a, b) => a.x - b.x);
  const bot = byY.slice(2, 4).sort((a, b) => a.x - b.x);
  return [top[0], top[1], bot[1], bot[0]];
}

/** 把四个角夹进图内，顺便取整。 */
export function clampQuad(quad, width, height) {
  const q = orderQuad(quad);
  if (!q) return null;
  const w = Math.max(1, width - 1);
  const h = Math.max(1, height - 1);
  return q.map((p) => ({
    x: Math.round(Math.min(w, Math.max(0, p.x))),
    y: Math.round(Math.min(h, Math.max(0, p.y))),
  }));
}

/** 四个角就是图片四角（容差 1px）时视为没做校正。 */
export function isIdentityQuad(quad, width, height, tol = 1) {
  const q = orderQuad(quad);
  if (!q) return true;
  const want = [
    { x: 0, y: 0 },
    { x: width - 1, y: 0 },
    { x: width - 1, y: height - 1 },
    { x: 0, y: height - 1 },
  ];
  return q.every((p, i) => Math.abs(p.x - want[i].x) <= tol && Math.abs(p.y - want[i].y) <= tol);
}

const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

/**
 * 校正后的输出尺寸：水平方向取上下两条边里长的，竖直方向取左右两条边里长的。
 * 取平均会把梯形压扁一点点，取最长则不会丢像素。
 */
export function quadSize(quad) {
  const q = orderQuad(quad);
  if (!q) return { width: 1, height: 1 };
  const wTop = dist(q[0], q[1]);
  const wBot = dist(q[2], q[3]);
  const hLeft = dist(q[0], q[3]);
  const hRight = dist(q[1], q[2]);
  return {
    width: Math.max(1, Math.round(Math.max(wTop, wBot))),
    height: Math.max(1, Math.round(Math.max(hLeft, hRight))),
  };
}

/**
 * 单位正方形 (0,0)(1,0)(1,1)(0,1) → 四边形 q 的单应矩阵，返回 8 个系数。
 *
 *   x = (a·u + b·v + c) / (g·u + h·v + 1)
 *   y = (d·u + e·v + f) / (g·u + h·v + 1)
 *
 * 四边形是平行四边形时 g = h = 0（退化成仿射），公式照样成立，不用特判。
 */
export function squareToQuad(quad) {
  const q = orderQuad(quad);
  if (!q) return null;
  const [p0, p1, p2, p3] = q; // TL TR BR BL
  const sx = p0.x - p1.x + p2.x - p3.x;
  const sy = p0.y - p1.y + p2.y - p3.y;

  if (Math.abs(sx) < 1e-9 && Math.abs(sy) < 1e-9) {
    return {
      a: p1.x - p0.x,
      b: p3.x - p0.x,
      c: p0.x,
      d: p1.y - p0.y,
      e: p3.y - p0.y,
      f: p0.y,
      g: 0,
      h: 0,
    };
  }

  const dx1 = p1.x - p2.x;
  const dx2 = p3.x - p2.x;
  const dy1 = p1.y - p2.y;
  const dy2 = p3.y - p2.y;
  const den = dx1 * dy2 - dx2 * dy1;
  if (!Number.isFinite(den) || Math.abs(den) < 1e-9) return null;

  const g = (sx * dy2 - dx2 * sy) / den;
  const h = (dx1 * sy - sx * dy1) / den;
  return {
    a: p1.x - p0.x + g * p1.x,
    b: p3.x - p0.x + h * p3.x,
    c: p0.x,
    d: p1.y - p0.y + g * p1.y,
    e: p3.y - p0.y + h * p3.y,
    f: p0.y,
    g,
    h,
  };
}

/**
 * 采样：目标矩形就是"参数空间"，每个目标像素按 u = x/(W-1)、v = y/(H-1) 归一化，
 * 直接过上面那个矩阵落到源图上。**不需要求逆矩阵** —— 正着算就是我们要的方向。
 *
 * 用 x/(W-1) 而不是 (x+0.5)/W，是为了让"输出角上那一格 = 四边形角上那一格"：
 * 校正就是把用户点的四个角变成新图四角，两端对齐才谈得上准。
 *
 * 双线性插值，越界按边缘像素补齐。返回新的 RGBA 缓冲。
 */
export function applyPerspective(src, sw, sh, quad, outW, outH) {
  const m = squareToQuad(quad);
  const W = Math.max(1, Math.round(outW));
  const H = Math.max(1, Math.round(outH));
  const out = new Uint8ClampedArray(W * H * 4);
  if (!m || !src) return out;

  const maxX = sw - 1;
  const maxY = sh - 1;
  const spanX = W > 1 ? W - 1 : 1;
  const spanY = H > 1 ? H - 1 : 1;

  for (let y = 0; y < H; y++) {
    const v = y / spanY;
    const bv = m.b * v + m.c;
    const ev = m.e * v + m.f;
    const hv = m.h * v + 1;
    let o = y * W * 4;
    for (let x = 0; x < W; x++, o += 4) {
      const u = x / spanX;
      const wgt = m.g * u + hv;
      if (!Number.isFinite(wgt) || Math.abs(wgt) < 1e-9) continue;
      const fx = (m.a * u + bv) / wgt;
      const fy = (m.d * u + ev) / wgt;
      if (!Number.isFinite(fx) || !Number.isFinite(fy)) continue;

      const x0 = Math.floor(fx);
      const y0 = Math.floor(fy);
      const tx = fx - x0;
      const ty = fy - y0;
      const ix0 = x0 < 0 ? 0 : x0 > maxX ? maxX : x0;
      const iy0 = y0 < 0 ? 0 : y0 > maxY ? maxY : y0;
      const ix1 = x0 + 1 < 0 ? 0 : x0 + 1 > maxX ? maxX : x0 + 1;
      const iy1 = y0 + 1 < 0 ? 0 : y0 + 1 > maxY ? maxY : y0 + 1;

      const i00 = (iy0 * sw + ix0) * 4;
      const i10 = (iy0 * sw + ix1) * 4;
      const i01 = (iy1 * sw + ix0) * 4;
      const i11 = (iy1 * sw + ix1) * 4;
      const w00 = (1 - tx) * (1 - ty);
      const w10 = tx * (1 - ty);
      const w01 = (1 - tx) * ty;
      const w11 = tx * ty;

      out[o] = src[i00] * w00 + src[i10] * w10 + src[i01] * w01 + src[i11] * w11;
      out[o + 1] = src[i00 + 1] * w00 + src[i10 + 1] * w10 + src[i01 + 1] * w01 + src[i11 + 1] * w11;
      out[o + 2] = src[i00 + 2] * w00 + src[i10 + 2] * w10 + src[i01 + 2] * w01 + src[i11 + 2] * w11;
      out[o + 3] = src[i00 + 3] * w00 + src[i10 + 3] * w10 + src[i01 + 3] * w01 + src[i11 + 3] * w11;
    }
  }
  return out;
}
