/**
 * 边缘线稿：把画面的轮廓线提出来，做成线稿、发光线条，或者直接描在原图上。
 *
 * 与其他几个"看起来像线条"的效果分开：
 *   - 转素描（sketch）走的是 color-dodge，看的是"本像素比周围亮多少"，出来的是一整片明暗；
 *   - 锐化（sharpen）是反锐化掩模，抬的是细节对比，轮廓会变硬但不会只剩线；
 *   - 这个只留梯度最大的那一圈，平坦处一律归零，所以得到的是一张真正的线稿。
 *
 * 三步：亮度 → 3×3 盒式糊一下（单像素噪点会让整张布满针尖）→ Sobel 求梯度幅度。
 * 细线靠"膨胀"几条：thickness 每加一档，对线条做一次 3×3 取最大值，
 * 这样线是真的变粗，而不是把它调亮（调亮只会得到一圈灰边）。
 */

export const MODES = [
  ["ink", "白底黑线"],
  ["glow", "黑底亮线"],
  ["overlay", "描在原图上"],
];

export const DEFAULT = { strength: 0, threshold: 14, thickness: 1, mode: "ink", color: "#15161a" };

export const MAX_THICKNESS = 5;
/** 阈值滑杆 0–100 换算成"多少级亮度差算一条线"。80 是经验值：到 80 只剩最硬的边。 */
const THRESHOLD_SCALE = 0.8;
/** 越过阈值之后，再高多少就吃满 —— 6 是个软膝，硬切会让线条断成一截一截。 */
const KNEE = 60;

function num(v, fallback) {
  if (v === null || v === undefined || v === "") return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function clamp01(v) {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function hexToRgb(hex) {
  const s = String(hex ?? "").trim();
  const m = /^#?([0-9a-f]{6})$/i.exec(s);
  if (!m) return [21, 22, 26];
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function normalize(opts) {
  const o = opts ?? {};
  const mode = MODES.some(([key]) => key === o.mode) ? o.mode : "ink";
  return {
    strength: Math.max(0, Math.min(100, num(o.strength, DEFAULT.strength))),
    threshold: Math.max(0, Math.min(100, num(o.threshold, DEFAULT.threshold))),
    thickness: Math.max(1, Math.min(MAX_THICKNESS, Math.round(num(o.thickness, DEFAULT.thickness)))),
    mode,
    color: typeof o.color === "string" && /^#[0-9a-f]{6}$/i.test(o.color.trim()) ? o.color.trim() : DEFAULT.color,
  };
}

export function isIdentity(opts) {
  if (!opts) return true;
  return !(num(opts.strength, 0) > 0.5);
}

/** 亮度平面 + 3×3 盒式糊（横竖分开，边缘夹取）。 */
function lumaPlane(data, w, h) {
  const src = new Float32Array(w * h);
  for (let i = 0, p = 0; p < w * h; i += 4, p += 1) {
    src[p] = data[i] * 0.299 + data[i + 1] * 0.587 + data[i + 2] * 0.114;
  }
  const tmp = new Float32Array(w * h);
  for (let y = 0; y < h; y += 1) {
    const row = y * w;
    for (let x = 0; x < w; x += 1) {
      const x0 = x > 0 ? x - 1 : 0;
      const x1 = x < w - 1 ? x + 1 : w - 1;
      tmp[row + x] = (src[row + x0] + src[row + x] + src[row + x1]) / 3;
    }
  }
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y += 1) {
    const y0 = y > 0 ? y - 1 : 0;
    const y1 = y < h - 1 ? y + 1 : h - 1;
    for (let x = 0; x < w; x += 1) {
      out[y * w + x] = (tmp[y0 * w + x] + tmp[y * w + x] + tmp[y1 * w + x]) / 3;
    }
  }
  return out;
}

/** Sobel 梯度幅度，除以 4 拉到 0–255 的量级。 */
function edgeMap(plane, w, h) {
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y += 1) {
    const ym = y > 0 ? y - 1 : 0;
    const yp = y < h - 1 ? y + 1 : h - 1;
    for (let x = 0; x < w; x += 1) {
      const xm = x > 0 ? x - 1 : 0;
      const xp = x < w - 1 ? x + 1 : w - 1;
      const a = plane[ym * w + xm];
      const b = plane[ym * w + x];
      const c = plane[ym * w + xp];
      const d = plane[y * w + xm];
      const f = plane[y * w + xp];
      const g = plane[yp * w + xm];
      const hh = plane[yp * w + x];
      const i = plane[yp * w + xp];
      const gx = c + 2 * f + i - (a + 2 * d + g);
      const gy = g + 2 * hh + i - (a + 2 * b + c);
      out[y * w + x] = Math.min(255, Math.sqrt(gx * gx + gy * gy) / 4);
    }
  }
  return out;
}

/** 3×3 取最大：把线撑粗一像素，边缘夹取。 */
function dilate(map, w, h) {
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y += 1) {
    const ym = y > 0 ? y - 1 : 0;
    const yp = y < h - 1 ? y + 1 : h - 1;
    for (let x = 0; x < w; x += 1) {
      const xm = x > 0 ? x - 1 : 0;
      const xp = x < w - 1 ? x + 1 : w - 1;
      let m = 0;
      for (let yy = ym; yy <= yp; yy += 1) {
        for (let xx = xm; xx <= xp; xx += 1) {
          const v = map[yy * w + xx];
          if (v > m) m = v;
        }
      }
      out[y * w + x] = m;
    }
  }
  return out;
}

/**
 * 出线稿。就地改 data。
 * @param {Uint8ClampedArray} data
 * @param {number} width
 * @param {number} height
 * @param {object} opts
 * @returns {{touched: boolean, marks: number}}
 */
export function lineArt(data, width, height, opts) {
  const w = Math.max(1, Math.floor(width));
  const h = Math.max(1, Math.floor(height));
  const o = normalize(opts);
  if (!(o.strength > 0.5)) return { touched: false, marks: 0 };
  // 数据比尺寸短（画布刚建好还没画、或者调用方给错了尺寸）：什么都不做，别写出界
  if (data.length < w * h * 4) return { touched: false, marks: 0 };

  const plane = lumaPlane(data, w, h);
  let map = edgeMap(plane, w, h);
  for (let i = 1; i < o.thickness; i += 1) map = dilate(map, w, h);

  const thr = o.threshold * THRESHOLD_SCALE;
  const k = o.strength / 100;
  const [ir, ig, ib] = hexToRgb(o.color);
  const mode = o.mode;
  let marks = 0;

  for (let i = 0, p = 0; p < w * h; i += 4, p += 1) {
    if (data[i + 3] === 0) continue;
    const line = clamp01((map[p] - thr) / KNEE) * k;
    if (line <= 0.004) {
      // 没有线：白底刷白、黑底刷黑、描图保持原样
      if (mode === "ink") {
        data[i] = 255;
        data[i + 1] = 255;
        data[i + 2] = 255;
      } else if (mode === "glow") {
        data[i] = 0;
        data[i + 1] = 0;
        data[i + 2] = 0;
      }
      continue;
    }
    marks += 1;
    if (mode === "ink") {
      data[i] = Math.round(255 + (ir - 255) * line);
      data[i + 1] = Math.round(255 + (ig - 255) * line);
      data[i + 2] = Math.round(255 + (ib - 255) * line);
    } else if (mode === "glow") {
      data[i] = Math.round(ir * line);
      data[i + 1] = Math.round(ig * line);
      data[i + 2] = Math.round(ib * line);
    } else {
      data[i] = Math.round(data[i] + (ir - data[i]) * line);
      data[i + 1] = Math.round(data[i + 1] + (ig - data[i + 1]) * line);
      data[i + 2] = Math.round(data[i + 2] + (ib - data[i + 2]) * line);
    }
  }

  return { touched: true, marks };
}
