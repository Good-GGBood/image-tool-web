// 局部蒙版：只让像素效果作用在画过的地方。
// 存的是笔画（归一化坐标 + 半径），不是位图 —— 预览按屏宽缩、导出按全分辨率，
// 位图存一份导出时要么糊要么错位；笔画按目标尺寸重新栅格化，两边永远对齐。
// 零 DOM：只吃数字和数组。

export const DEFAULT = { strokes: [], invert: false };

export const MAX_STROKES = 400;
export const MIN_RADIUS = 0.002;
export const MAX_RADIUS = 0.5;

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function num(v, fallback) {
  // Number(null) 是 0、Number("") 也是 0：缺字段必须回落，否则"没给"会变成"给了 0"
  if (v === null || v === undefined || v === "") return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

/** 一条笔画：线段的两个端点 + 半径（占短边的比例）+ 软边比例 + 是否擦除。 */
export function clampStroke(s) {
  if (!s || typeof s !== "object") return null;
  const x0 = clamp(num(s.x0, 0.5), -0.5, 1.5);
  const y0 = clamp(num(s.y0, 0.5), -0.5, 1.5);
  return {
    x0,
    y0,
    x1: clamp(num(s.x1, x0), -0.5, 1.5),
    y1: clamp(num(s.y1, y0), -0.5, 1.5),
    r: clamp(num(s.r, 0.06), MIN_RADIUS, MAX_RADIUS),
    feather: clamp(num(s.feather, 0.5), 0, 1),
    erase: Boolean(s.erase),
  };
}

export function normalize(mask) {
  const src = mask ?? {};
  const list = Array.isArray(src.strokes) ? src.strokes : [];
  const strokes = [];
  for (const raw of list) {
    const s = clampStroke(raw);
    if (s) strokes.push(s);
  }
  return { strokes: strokes.slice(-MAX_STROKES), invert: Boolean(src.invert) };
}

export function isIdentity(mask) {
  return !mask || !Array.isArray(mask.strokes) || mask.strokes.length === 0;
}

/**
 * 把笔画刷成一张 8 位遮罩（0 = 完全用原样，255 = 完全用效果）。
 * 半径按短边换算，所以同一份笔画在预览和导出上画的是同一块地方。
 * @returns {Uint8Array} 长度 width*height
 */
export function rasterizeMask(mask, width, height) {
  const w = Math.max(1, Math.floor(width));
  const h = Math.max(1, Math.floor(height));
  const out = new Uint8Array(w * h);
  const strokes = mask?.strokes ?? [];
  if (!strokes.length) return out;

  const short = Math.min(w, h);
  for (const raw of strokes) {
    const s = clampStroke(raw);
    if (!s) continue;

    const rp = Math.max(0.5, s.r * short);
    // 羽化 0 就是硬边：留一个最小过渡带会把硬边糊出半透明的环，
    // 与"硬边"这个意图不符，所以羽化宽度真为 0 时走二值判断。
    const featherPx = rp * s.feather;
    const ax = s.x0 * (w - 1) + 0.5;
    const ay = s.y0 * (h - 1) + 0.5;
    const bx = s.x1 * (w - 1) + 0.5;
    const by = s.y1 * (h - 1) + 0.5;
    const dx = bx - ax;
    const dy = by - ay;
    const len2 = dx * dx + dy * dy;

    const pad = rp + featherPx + 1;
    const left = Math.max(0, Math.floor(Math.min(ax, bx) - pad));
    const right = Math.min(w - 1, Math.ceil(Math.max(ax, bx) + pad));
    const top = Math.max(0, Math.floor(Math.min(ay, by) - pad));
    const bottom = Math.min(h - 1, Math.ceil(Math.max(ay, by) + pad));

    for (let y = top; y <= bottom; y++) {
      const py = y + 0.5;
      const row = y * w;
      for (let x = left; x <= right; x++) {
        const px = x + 0.5;
        const t = len2 > 1e-9 ? clamp(((px - ax) * dx + (py - ay) * dy) / len2, 0, 1) : 0;
        const cx = ax + dx * t;
        const cy = ay + dy * t;
        const d = Math.hypot(px - cx, py - cy);
        const a = featherPx > 0 ? clamp((rp + featherPx - d) / featherPx, 0, 1) : (d <= rp ? 1 : 0);
        if (!a) continue;
        const i = row + x;
        if (s.erase) out[i] = out[i] * (1 - a);
        else {
          const v = a * 255;
          if (v > out[i]) out[i] = v;
        }
      }
    }
  }

  if (mask?.invert) for (let i = 0; i < out.length; i++) out[i] = 255 - out[i];
  return out;
}

/**
 * 按遮罩把效果结果和原样混起来。就地改 effected。
 * @returns {number} 真正被改动（遮罩值在 1–254 之间）的像素数
 */
export function blendMask(effected, plain, maskBytes) {
  const n = Math.min(maskBytes.length, plain.length >> 2);
  let soft = 0;
  for (let i = 0; i < n; i++) {
    const a = maskBytes[i];
    const p = i << 2;
    if (a === 255) continue;
    if (a === 0) {
      effected[p] = plain[p];
      effected[p + 1] = plain[p + 1];
      effected[p + 2] = plain[p + 2];
      continue;
    }
    soft += 1;
    const k = a / 255;
    effected[p] = plain[p] + (effected[p] - plain[p]) * k;
    effected[p + 1] = plain[p + 1] + (effected[p + 1] - plain[p + 1]) * k;
    effected[p + 2] = plain[p + 2] + (effected[p + 2] - plain[p + 2]) * k;
  }
  return soft;
}

/** 遮罩盖住的比例（0–1），面板拿来显示"改了多少面积"。 */
export function maskCoverage(maskBytes) {
  if (!maskBytes.length) return 0;
  let n = 0;
  for (let i = 0; i < maskBytes.length; i++) if (maskBytes[i] >= 8) n += 1;
  return n / maskBytes.length;
}
