// 像素化：把画面切成等大的方块，每块填成块内的平均色。
// 块大小按短边算百分比，所以横图和竖图切出来的格子视觉上一样大。

export const DEFAULT = { size: 0, shape: "square", strength: 100 };

export const MAX_SIZE = 100;

export const SHAPES = [
  ["square", "方块"],
  ["dot", "圆点"],
  ["diamond", "菱形"],
];

/** 数值兜底：null / undefined / 空串都当没给，别让 Number() 把空串算成 0。 */
function num(v, fallback) {
  if (v === null || v === undefined || v === "") return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

export function normalize(opts) {
  const o = opts ?? {};
  const rawSize = Math.round(num(o.size, DEFAULT.size));
  const shape = SHAPES.some(([k]) => k === o.shape) ? o.shape : DEFAULT.shape;
  return {
    size: clamp(rawSize, 0, MAX_SIZE),
    shape,
    strength: Math.round(clamp(num(o.strength, DEFAULT.strength), 0, 100)),
  };
}

export function isIdentity(opts) {
  const o = normalize(opts);
  return o.size <= 0 || o.strength <= 0;
}

/** 一块的边长（像素）：按短边的百分比四舍五入，最小 1。 */
export function blockOf(size, width, height) {
  const short = Math.max(1, Math.min(width, height));
  return Math.max(1, Math.round((size / MAX_SIZE) * short));
}

/**
 * 像素化。
 * @param {Uint8ClampedArray} data
 * @param {number} width
 * @param {number} height
 * @param {object} opts
 * @returns {{touched:boolean, block:number}}
 */
export function pixelate(data, width, height, opts) {
  const o = normalize(opts);
  const block = blockOf(o.size, width, height);
  if (isIdentity(o) || width < 1 || height < 1) return { touched: false, block };

  const w = Math.floor(width);
  const h = Math.floor(height);
  const k = o.strength / 100;
  const shape = o.shape;
  let touched = false;

  for (let by = 0; by < h; by += block) {
    const yEnd = Math.min(by + block, h);
    for (let bx = 0; bx < w; bx += block) {
      const xEnd = Math.min(bx + block, w);

      // 先求块内平均色。透明像素不参与：算进去会把边缘的块整体压暗。
      let sr = 0;
      let sg = 0;
      let sb = 0;
      let n = 0;
      for (let y = by; y < yEnd; y += 1) {
        let i = (y * w + bx) * 4;
        for (let x = bx; x < xEnd; x += 1, i += 4) {
          if (data[i + 3] === 0) continue;
          sr += data[i];
          sg += data[i + 1];
          sb += data[i + 2];
          n += 1;
        }
      }
      // 整块全透明：不动，否则会把空白处填成黑块
      if (n === 0) continue;

      const ar = sr / n;
      const ag = sg / n;
      const ab = sb / n;
      const bw = xEnd - bx;
      const bh = yEnd - by;
      const hx = bw / 2;
      const hy = bh / 2;
      const cx = bx + hx;
      const cy = by + hy;

      for (let y = by; y < yEnd; y += 1) {
        const dy = (y + 0.5 - cy) / hy;
        let i = (y * w + bx) * 4;
        for (let x = bx; x < xEnd; x += 1, i += 4) {
          if (data[i + 3] === 0) continue;
          if (shape !== "square") {
            const dx = (x + 0.5 - cx) / hx;
            // 圆点用平方和、菱形用绝对值和：同一个归一化坐标，换的是度量
            const inside = shape === "dot" ? dx * dx + dy * dy <= 1 : Math.abs(dx) + Math.abs(dy) <= 1;
            if (!inside) continue;
          }
          if (k >= 1) {
            data[i] = ar;
            data[i + 1] = ag;
            data[i + 2] = ab;
          } else {
            data[i] += (ar - data[i]) * k;
            data[i + 1] += (ag - data[i + 1]) * k;
            data[i + 2] += (ab - data[i + 2]) * k;
          }
          touched = true;
        }
      }
    }
  }

  return { touched, block };
}
