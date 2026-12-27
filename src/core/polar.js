/**
 * 极坐标变换：把「横着的一条」和「绕着圆心的一圈」互相换过来。
 *
 * 两种模式互为逆变换：
 * - `planet`：源图的横向当成绕圆心的角度、纵向当成离圆心的远近，画出来是个小行星；
 * - `flat`：源图绕中心的环当成横条，画出来是一张平常的全景图。
 *
 * 一律反向采样（按目标像素回算源坐标），所以每个输出像素恰好填一次，不会留空洞；
 * 采样走双线性，横向在 `planet` 下按周期回卷（方位角是圆的，接缝必须能对上）。
 */

export const MODES = [["none", "不换"], ["planet", "卷成小行星"], ["flat", "摊平"]];

export const DEFAULT = {
  mode: "none",
  spin: 0,
  zoom: 1,
  flip: false,
  bg: null,
};

const MIN_ZOOM = 0.3;
const MAX_ZOOM = 2.5;
const TAU = Math.PI * 2;

function num(v, fallback) {
  if (v === null || v === undefined || v === "") return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function parseColor(value) {
  if (typeof value !== "string") return null;
  const m = /^#([0-9a-f]{6})$/i.exec(value.trim());
  if (!m) return null;
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function normalize(opts = {}) {
  const o = opts ?? {};
  const mode = MODES.some(([key]) => key === o.mode) ? o.mode : "none";
  return {
    mode,
    spin: clamp(num(o.spin, 0), -360, 360),
    zoom: clamp(num(o.zoom, 1), MIN_ZOOM, MAX_ZOOM),
    flip: Boolean(o.flip),
    bg: parseColor(o.bg),
  };
}

export function isIdentity(opts) {
  const o = normalize(opts);
  return o.mode === "none";
}

/**
 * 目标像素 (x, y) 对应的源坐标（浮点，可能落到画面外）。
 * @returns {{x:number, y:number, inside:boolean}}
 */
export function sourceAt(opts, width, height, x, y) {
  const o = normalize(opts);
  const w = Math.max(1, Math.floor(width));
  const h = Math.max(1, Math.floor(height));
  if (o.mode === "none") return { x, y, inside: true };
  const rad = (o.spin * Math.PI) / 180;
  const cx = w / 2;
  const cy = h / 2;
  const reach = Math.min(cx, cy) * o.zoom;

  if (o.mode === "planet") {
    const dx = x + 0.5 - cx;
    const dy = y + 0.5 - cy;
    const r = Math.hypot(dx, dy);
    // 方位角换成源图的横坐标：绕一圈正好读完一行
    let u = (Math.atan2(dy, dx) + rad) / TAU + 0.5;
    u -= Math.floor(u);
    // 离圆心越远越接近源图的另一头：默认源图底部在圆心（地面在下、天空在外）
    let v = clamp(r / reach, 0, 1);
    // 默认源图底部落在圆心：全景图的地面在下，卷起来正好是脚踩的那块地
    if (!o.flip) v = 1 - v;
    return { x: u * w - 0.5, y: v * h - 0.5, inside: r <= reach + 1e-6 };
  }

  // flat：目标是一张横条，横向是方位角，纵向是从圆心往外
  const u = (x + 0.5) / w;
  const v = clamp((y + 0.5) / h, 0, 1);
  const a = (u - 0.5) * TAU + rad;
  const r = (o.flip ? v : 1 - v) * reach;
  const sx = cx + r * Math.cos(a);
  const sy = cy + r * Math.sin(a);
  return {
    x: sx - 0.5,
    y: sy - 0.5,
    inside: sx >= -0.5 && sx <= w - 0.5 && sy >= -0.5 && sy <= h - 0.5,
  };
}

let scratch = null;

/**
 * 就地做极坐标变换。
 * @returns {{touched:boolean, outside:number}} outside = 落到源图外面、被底色或透明填掉的像素数
 */
export function polarize(data, width, height, opts) {
  const o = normalize(opts);
  const w = Math.max(1, Math.floor(width));
  const h = Math.max(1, Math.floor(height));
  if (o.mode === "none" || w * h < 2) return { touched: false, outside: 0 };

  const need = w * h * 4;
  if (!scratch || scratch.length < need) scratch = new Uint8ClampedArray(need);
  scratch.set(data.subarray(0, need));
  const src = scratch;

  // 横向要不要按周期回卷：planet 的方位角是圆的，接缝两侧本该是同一处
  const wrapX = o.mode === "planet";
  const bg = o.bg;
  let outside = 0;
  let touched = false;

  const sample = (sx, sy, out4) => {
    let y0 = Math.floor(sy);
    const fy = sy - y0;
    let x0 = Math.floor(sx);
    const fx = sx - x0;
    if (wrapX) {
      x0 = ((x0 % w) + w) % w;
    } else if (x0 < 0 || x0 >= w) {
      return false;
    }
    if (y0 < 0 || y0 >= h) return false;
    const x1 = wrapX ? (x0 + 1) % w : Math.min(w - 1, x0 + 1);
    const y1 = Math.min(h - 1, y0 + 1);
    const i00 = (y0 * w + x0) * 4;
    const i10 = (y0 * w + x1) * 4;
    const i01 = (y1 * w + x0) * 4;
    const i11 = (y1 * w + x1) * 4;
    const w00 = (1 - fx) * (1 - fy);
    const w10 = fx * (1 - fy);
    const w01 = (1 - fx) * fy;
    const w11 = fx * fy;
    for (let c = 0; c < 4; c += 1) {
      out4[c] = src[i00 + c] * w00 + src[i10 + c] * w10 + src[i01 + c] * w01 + src[i11 + c] * w11;
    }
    return true;
  };

  const px = new Uint8ClampedArray(4);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const s = sourceAt(o, w, h, x, y);
      const i = (y * w + x) * 4;
      const ok = s.inside && sample(s.x, s.y, px);
      if (ok) {
        if (px[0] !== data[i] || px[1] !== data[i + 1] || px[2] !== data[i + 2] || px[3] !== data[i + 3]) {
          touched = true;
        }
        data[i] = px[0];
        data[i + 1] = px[1];
        data[i + 2] = px[2];
        data[i + 3] = px[3];
      } else {
        outside += 1;
        touched = true;
        if (bg) {
          data[i] = bg[0];
          data[i + 1] = bg[1];
          data[i + 2] = bg[2];
          data[i + 3] = 255;
        } else {
          data[i] = 0;
          data[i + 1] = 0;
          data[i + 2] = 0;
          data[i + 3] = 0;
        }
      }
    }
  }
  return { touched, outside };
}
