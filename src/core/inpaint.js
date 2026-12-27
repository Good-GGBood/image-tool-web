// 修补：把刷过的那块从画面上去掉，用周围的像素补回来。
// 跟打码不同 —— 打码是盖住（马赛克、模糊仍然看得出"这里有东西"），
// 修补是真的把原来的像素换成邻居的样子，适合去掉小脏点、痘、电线和背景里的小杂物。
//
// 两种补法：
//   smooth  多尺度 push-pull：小图上填、逐级放大，孔洞里长出平滑过渡，适合块状背景与小斑点；
//   stretch 横向拉丝：只从左右两侧最近的已知像素做线性插值，适合修掉横穿画面的细长物。
// 存笔画不存位图（与局部蒙版同一套结构），导出时按全分辨率重新栅格化。

import { rasterizeMask, clampStroke } from "./mask.js";

export { clampStroke };

export const DEFAULT = { strokes: [], mode: "smooth", blend: 100 };

export const MODES = [
  ["smooth", "平滑补"],
  ["stretch", "拉丝补"],
];

export const MAX_STROKES = 400;
export const MIN_RADIUS = 0.002;
export const MAX_RADIUS = 0.5;
const HOLE_CUT = 128; // 遮罩值过这个才算"要换掉的像素"
const SMOOTH_ROUNDS = 6; // 金字塔推回之后的平滑轮数：太少看得出方块，太多把细节全抹平

function num(v, fallback) {
  if (v === null || v === undefined || v === "") return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

export function normalize(opts) {
  const o = opts ?? {};
  const mode = MODES.some(([k]) => k === o.mode) ? o.mode : DEFAULT.mode;
  return {
    strokes: Array.isArray(o.strokes) ? o.strokes.map((s) => clampStroke(s)).filter(Boolean).slice(-MAX_STROKES) : [],
    mode,
    blend: Math.min(100, Math.max(0, Math.round(num(o.blend, DEFAULT.blend)))),
  };
}

export function isIdentity(opts) {
  const o = opts ?? {};
  if (!Array.isArray(o.strokes) || !o.strokes.length) return true;
  if (!(num(o.blend, DEFAULT.blend) > 0)) return true;
  return false;
}

export function modeOf(key) {
  const hit = MODES.find(([k]) => k === key);
  return hit ? { key: hit[0], label: hit[1] } : null;
}

// 把遮罩值转成"要补"的 0/1 平面
export function holePlane(maskBytes, cut = HOLE_CUT) {
  const out = new Uint8Array(maskBytes.length);
  for (let i = 0; i < maskBytes.length; i += 1) out[i] = maskBytes[i] >= cut ? 1 : 0;
  return out;
}

// 多尺度 push-pull：直接把孔洞当未知量解扩散方程。
// 做法是缩小一半再缩小一半，未知像素取已知邻居的加权均值；
// 缩到 1×1 之后再一级级放大，未知像素从上一级取颜色。代价与孔洞面积无关，只跟图的大小有关。
export function pushPull(data, width, height, hole) {
  let w = width;
  let h = height;
  // 每级：rgb（加权和）与 wt（权重 = 有多少已知像素参与）
  const levels = [];
  let rgb = new Float32Array(w * h * 3);
  let wt = new Float32Array(w * h);
  for (let i = 0; i < w * h; i += 1) {
    const p = i * 4;
    if (hole[i]) continue;
    rgb[i * 3] = data[p];
    rgb[i * 3 + 1] = data[p + 1];
    rgb[i * 3 + 2] = data[p + 2];
    wt[i] = 1;
  }
  levels.push({ w, h, rgb, wt });

  while (w > 1 || h > 1) {
    const nw = Math.max(1, w >> 1);
    const nh = Math.max(1, h >> 1);
    const nrgb = new Float32Array(nw * nh * 3);
    const nwt = new Float32Array(nw * nh);
    for (let y = 0; y < nh; y += 1) {
      for (let x = 0; x < nw; x += 1) {
        let r = 0;
        let g = 0;
        let b = 0;
        let t = 0;
        for (let dy = 0; dy < 2; dy += 1) {
          const sy = Math.min(h - 1, y * 2 + dy);
          for (let dx = 0; dx < 2; dx += 1) {
            const sx = Math.min(w - 1, x * 2 + dx);
            const si = sy * w + sx;
            const k = wt[si];
            if (!k) continue;
            r += rgb[si * 3] * k;
            g += rgb[si * 3 + 1] * k;
            b += rgb[si * 3 + 2] * k;
            t += k;
          }
        }
        const ni = y * nw + x;
        if (t > 0) {
          nrgb[ni * 3] = r / t;
          nrgb[ni * 3 + 1] = g / t;
          nrgb[ni * 3 + 2] = b / t;
          nwt[ni] = t / 4;
        }
      }
    }
    levels.push({ w: nw, h: nh, rgb: nrgb, wt: nwt });
    w = nw;
    h = nh;
  }

  // 自顶向下推：本级未知的像素，从上一级（更小）的邻居取颜色
  for (let li = levels.length - 2; li >= 0; li -= 1) {
    const cur = levels[li];
    const up = levels[li + 1];
    for (let y = 0; y < cur.h; y += 1) {
      for (let x = 0; x < cur.w; x += 1) {
        const i = y * cur.w + x;
        if (cur.wt[i] > 0) continue;
        let r = 0;
        let g = 0;
        let b = 0;
        let t = 0;
        for (let dy = -1; dy <= 1; dy += 1) {
          for (let dx = -1; dx <= 1; dx += 1) {
            const ux = Math.min(up.w - 1, Math.max(0, (x >> 1) + dx));
            const uy = Math.min(up.h - 1, Math.max(0, (y >> 1) + dy));
            const ui = uy * up.w + ux;
            const k = up.wt[ui];
            if (!k) continue;
            r += up.rgb[ui * 3] * k;
            g += up.rgb[ui * 3 + 1] * k;
            b += up.rgb[ui * 3 + 2] * k;
            t += k;
          }
        }
        if (t > 0) {
          cur.rgb[i * 3] = r / t;
          cur.rgb[i * 3 + 1] = g / t;
          cur.rgb[i * 3 + 2] = b / t;
          cur.wt[i] = 1 / t;
        }
      }
    }
  }

  // 全尺寸上再抹几轮，消掉金字塔两级之间的方块边界
  const base = levels[0];
  const tmp = new Float32Array(base.rgb);
  for (let round = 0; round < SMOOTH_ROUNDS; round += 1) {
    for (let y = 0; y < base.h; y += 1) {
      for (let x = 0; x < base.w; x += 1) {
        const i = y * base.w + x;
        if (base.wt[i] > 0) continue;
        let r = 0;
        let g = 0;
        let b = 0;
        let t = 0;
        for (let dy = -1; dy <= 1; dy += 1) {
          const sy = Math.min(base.h - 1, Math.max(0, y + dy));
          for (let dx = -1; dx <= 1; dx += 1) {
            const sx = Math.min(base.w - 1, Math.max(0, x + dx));
            const si = sy * base.w + sx;
            r += tmp[si * 3];
            g += tmp[si * 3 + 1];
            b += tmp[si * 3 + 2];
            t += 1;
          }
        }
        base.rgb[i * 3] = r / t;
        base.rgb[i * 3 + 1] = g / t;
        base.rgb[i * 3 + 2] = b / t;
      }
    }
    tmp.set(base.rgb);
  }
  return base.rgb;
}

// 拉丝补：沿每一行向左右找最近的已知像素，两边都有就按距离线性插值。
// 整行都是孔洞时退回上下找，再没有就保留原像素。
export function stretchFill(data, width, height, hole) {
  const out = new Float32Array(width * height * 3);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = y * width + x;
      if (!hole[i]) {
        const p = i * 4;
        out[i * 3] = data[p];
        out[i * 3 + 1] = data[p + 1];
        out[i * 3 + 2] = data[p + 2];
      }
    }
  }
  for (let y = 0; y < height; y += 1) {
    let x = 0;
    while (x < width) {
      if (!hole[y * width + x]) {
        x += 1;
        continue;
      }
      const start = x;
      while (x < width && hole[y * width + x]) x += 1;
      const end = x - 1;
      const left = start - 1;
      const right = x < width ? x : -1;
      let lr = 0;
      let lg = 0;
      let lb = 0;
      let rr = 0;
      let rg = 0;
      let rb = 0;
      let ok = false;
      if (left >= 0 && right >= 0) {
        const lp = (y * width + left) * 4;
        const rp = (y * width + right) * 4;
        lr = data[lp];
        lg = data[lp + 1];
        lb = data[lp + 2];
        rr = data[rp];
        rg = data[rp + 1];
        rb = data[rp + 2];
        ok = true;
      } else if (left >= 0) {
        const lp = (y * width + left) * 4;
        lr = rr = data[lp];
        lg = rg = data[lp + 1];
        lb = rb = data[lp + 2];
        ok = true;
      } else if (right >= 0) {
        const rp = (y * width + right) * 4;
        lr = rr = data[rp];
        lg = rg = data[rp + 1];
        lb = rb = data[rp + 2];
        ok = true;
      }
      if (!ok) continue; // 整行没东西可借，留给下一轮或保持原样
      const span = end - start + 2;
      for (let k = start; k <= end; k += 1) {
        const t = (k - (start - 1)) / span;
        const i = y * width + k;
        out[i * 3] = lr + (rr - lr) * t;
        out[i * 3 + 1] = lg + (rg - lg) * t;
        out[i * 3 + 2] = lb + (rb - lb) * t;
      }
    }
  }
  return out;
}

/**
 * 修补。
 * @param {Uint8ClampedArray} data
 * @param {number} width
 * @param {number} height
 * @param {object} opts
 * @returns {{touched:number}} touched 是被换掉的像素数
 */
export function inpaint(data, width, height, opts) {
  const o = normalize(opts);
  if (width < 1 || height < 1) return { touched: 0 };
  if (!o.strokes.length || o.blend <= 0) return { touched: 0 };
  const maskBytes = rasterizeMask({ strokes: o.strokes, invert: false }, width, height);
  const hole = holePlane(maskBytes);
  let count = 0;
  for (let i = 0; i < hole.length; i += 1) count += hole[i];
  if (!count) return { touched: 0 };

  const filled = o.mode === "stretch" ? stretchFill(data, width, height, hole) : pushPull(data, width, height, hole);
  const k = o.blend / 100;
  for (let i = 0; i < hole.length; i += 1) {
    if (!hole[i]) continue;
    const p = i * 4;
    // 用遮罩的软边把补出来的颜色与原像素混一道，边缘才不会出现一圈硬口
    const a = (maskBytes[i] / 255) * k;
    data[p] = data[p] * (1 - a) + filled[i * 3] * a;
    data[p + 1] = data[p + 1] * (1 - a) + filled[i * 3 + 1] * a;
    data[p + 2] = data[p + 2] * (1 - a) + filled[i * 3 + 2] * a;
  }
  return { touched: count };
}
