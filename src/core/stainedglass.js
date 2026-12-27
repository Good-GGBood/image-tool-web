// 彩绘玻璃：把画面切成一片片彩色玻璃，玻璃之间嵌铅条。
//
// 跟 lowpoly.js 里那个「彩色玻璃」预设不是一回事：
//   lowpoly 是三角网格 + 顶点抖动 + 每片平均色 + 沿三角形边压一道暗线 ——
//   片是三角形，所谓铅条只是画在边上的一条线；
//   这里是 Voronoi 多边形玻璃片 + 真正有宽度的铅条 + 玻璃自身的厚薄（片心亮、片边暗）。
//
// 三条必须成立：
// 1. 片的归属按「到抖动后格点的距离」，不是按格子。按格子切出来每片还是方的，
//    看着像像素化而不是玻璃。
// 2. 铅条宽度来自「到次近格点的距离减去到最近格点的距离」（F2 − F1）。
//    这个量在片与片之间天然是一条缝、两侧对称，不需要另外描边；
//    直接按格子边画线会得到一张网格，不是玻璃。
// 3. 每片取的是这一片里的**平均色**，不是格点处那个像素 ——
//    深色的铅条或者一根黑线正好穿过格点，整片就会变成那个颜色。
//
// 零 DOM 依赖，纯数组运算。

export const DEFAULT = { amount: 0, cell: 26, jitter: 55, lead: 38, depth: 55, light: 50, seed: 11 };

/** 小于这个尺寸就不是玻璃片而是噪点了 */
export const MIN_CELL = 6;
export const MAX_CELL = 120;

/** 格点抖动占格宽的比例。超过 0.5 格点会跑到邻居那格，片会翻面 */
export const MIN_JITTER = 0;
export const MAX_JITTER = 90;

export const MIN_LEAD = 4;
export const MAX_LEAD = 100;

export const MIN_DEPTH = 0;
export const MAX_DEPTH = 100;

export const MIN_LIGHT = 0;
export const MAX_LIGHT = 100;

/** 铅条是深灰不是纯黑：真实铅条会反一点天光，纯黑看着像挖空的洞 */
export const LEAD_COLOR = [26, 24, 28];

export const PRESETS = [
  { key: "none", label: "不做", amount: 0, cell: 26, jitter: 55, lead: 38, depth: 55, light: 50, seed: 11 },
  { key: "window", label: "教堂窗", amount: 100, cell: 34, jitter: 62, lead: 34, depth: 65, light: 60, seed: 11 },
  { key: "small", label: "小格花窗", amount: 100, cell: 16, jitter: 58, lead: 46, depth: 50, light: 45, seed: 23 },
  { key: "plain", label: "整片厚玻璃", amount: 100, cell: 62, jitter: 34, lead: 22, depth: 78, light: 70, seed: 7 },
  { key: "soft", label: "柔和", amount: 100, cell: 42, jitter: 45, lead: 16, depth: 34, light: 22, seed: 31 },
];

const clamp = (n, lo, hi) => (n < lo ? lo : n > hi ? hi : n);

const clamp01 = (n) => (n < 0 ? 0 : n > 1 ? 1 : n);

/** smoothstep：铅条到玻璃的过渡不能是硬边，硬边看着像贴纸 */
const smooth = (t) => {
  const x = clamp01(t);
  return x * x * (3 - 2 * x);
};

function num(value, fallback) {
  if (value === null || value === undefined || value === "") return fallback;
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

export function normalize(opts) {
  const o = opts ?? {};
  return {
    amount: clamp(num(o.amount, DEFAULT.amount), 0, 100),
    cell: Math.round(clamp(num(o.cell, DEFAULT.cell), MIN_CELL, MAX_CELL)),
    jitter: clamp(num(o.jitter, DEFAULT.jitter), MIN_JITTER, MAX_JITTER),
    lead: clamp(num(o.lead, DEFAULT.lead), MIN_LEAD, MAX_LEAD),
    depth: clamp(num(o.depth, DEFAULT.depth), MIN_DEPTH, MAX_DEPTH),
    light: clamp(num(o.light, DEFAULT.light), MIN_LIGHT, MAX_LIGHT),
    seed: Math.round(((num(o.seed, DEFAULT.seed) % 100000) + 100000) % 100000),
  };
}

/** 只有强度是「做不做」的开关，其余参数改了但强度为 0 也是没做 */
export function isIdentity(opts) {
  const o = opts ?? {};
  return num(o.amount, DEFAULT.amount) <= 0.5;
}

export function presetOf(key) {
  const hit = PRESETS.find((p) => p.key === key);
  return hit ? { ...hit } : { ...PRESETS[0] };
}

/** 玻璃格子按像素算，不按短边折算：一片玻璃多大是实物感，跟画幅没关系 */
export function cellOf(cell) {
  return Math.round(clamp(num(cell, DEFAULT.cell), MIN_CELL, MAX_CELL));
}

/** 铅条像素宽度。铅条是天生的「线」，所以按最短边折算，大图小图看着一样粗 */
export function leadPxOf(lead, width, height) {
  const short = Math.min(width, height);
  const t = clamp(num(lead, DEFAULT.lead), MIN_LEAD, MAX_LEAD) / 100;
  return Math.max(1, t * short * 0.024);
}

function hash2(x, y, seed) {
  let h = Math.imul(x | 0, 668265263) ^ Math.imul(y | 0, 374761393) ^ Math.imul(seed | 0, 1442695041);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/**
 * 抖动后的格点。返回的 px/py 是格点的实际坐标（可能落在负半格或超出画布半格），
 * 这样画布最外一圈像素也能找到「属于自己的」格点。
 */
export function glassGrid(width, height, opts) {
  const o = opts ?? {};
  const cell = cellOf(o.cell);
  const jitter = clamp(num(o.jitter, DEFAULT.jitter), MIN_JITTER, MAX_JITTER) / 100;
  const seed = Math.round(num(o.seed, DEFAULT.seed));
  const gw = Math.ceil(width / cell) + 2;
  const gh = Math.ceil(height / cell) + 2;
  const px = new Float32Array(gw * gh);
  const py = new Float32Array(gw * gh);
  for (let gy = 0; gy < gh; gy += 1) {
    for (let gx = 0; gx < gw; gx += 1) {
      const i = gy * gw + gx;
      const hx = hash2(gx, gy, seed);
      const hy = hash2(gx, gy, seed + 7919);
      px[i] = (gx - 1) * cell + (hx - 0.5) * jitter * cell;
      py[i] = (gy - 1) * cell + (hy - 0.5) * jitter * cell;
    }
  }
  return { cell, gw, gh, px, py };
}

let OWN = new Int32Array(0);
let EDGE = new Float32Array(0);
let SUM_R = new Float64Array(0);
let SUM_G = new Float64Array(0);
let SUM_B = new Float64Array(0);
let CNT = new Float64Array(0);

function ensure(pixels, cells) {
  if (OWN.length !== pixels) {
    OWN = new Int32Array(pixels);
    EDGE = new Float32Array(pixels);
  }
  if (SUM_R.length !== cells) {
    SUM_R = new Float64Array(cells);
    SUM_G = new Float64Array(cells);
    SUM_B = new Float64Array(cells);
    CNT = new Float64Array(cells);
  }
}

/**
 * 彩绘玻璃。
 *
 * @param {Uint8ClampedArray} data RGBA
 * @returns {{touched:number, pieces:number, cell:number, leadPx:number}}
 */
export function stainedGlass(data, width, height, opts) {
  const o = normalize(opts);
  const k = o.amount / 100;
  const out = { touched: 0, pieces: 0, cell: cellOf(o.cell), leadPx: 0 };
  if (width <= 0 || height <= 0 || !data || data.length < width * height * 4) return out;
  if (k <= 0.005) return out;

  const grid = glassGrid(width, height, o);
  const { cell, gw, gh, px, py } = grid;
  const cells = gw * gh;
  const pixels = width * height;
  ensure(pixels, cells);
  OWN.fill(0);
  SUM_R.fill(0);
  SUM_G.fill(0);
  SUM_B.fill(0);
  CNT.fill(0);

  // ── 第一遍：归属 + F2−F1 + 片内平均色 ──────────────────────────
  for (let y = 0; y < height; y += 1) {
    const cy = Math.floor(y / cell) + 1;
    for (let x = 0; x < width; x += 1) {
      const i = y * width + x;
      const j = i * 4;
      if (data[j + 3] === 0) {
        OWN[i] = -1;
        EDGE[i] = 0;
        continue;
      }
      const cx = Math.floor(x / cell) + 1;
      let best = Infinity;
      let second = Infinity;
      let winner = -1;
      const x0 = cx > 0 ? cx - 1 : 0;
      const x1 = cx + 1 < gw ? cx + 1 : gw - 1;
      const y0 = cy > 0 ? cy - 1 : 0;
      const y1 = cy + 1 < gh ? cy + 1 : gh - 1;
      for (let gy = y0; gy <= y1; gy += 1) {
        for (let gx = x0; gx <= x1; gx += 1) {
          const ci = gy * gw + gx;
          const dx = px[ci] - x;
          const dy = py[ci] - y;
          const d = dx * dx + dy * dy;
          if (d < best) {
            second = best;
            best = d;
            winner = ci;
          } else if (d < second) {
            second = d;
          }
        }
      }
      if (winner < 0) {
        OWN[i] = -1;
        EDGE[i] = 0;
        continue;
      }
      OWN[i] = winner;
      // √best 与 √second 的差就是「片与片之间的缝」的一半宽度的两倍
      EDGE[i] = Math.sqrt(second) - Math.sqrt(best);
      SUM_R[winner] += data[j];
      SUM_G[winner] += data[j + 1];
      SUM_B[winner] += data[j + 2];
      CNT[winner] += 1;
    }
  }

  for (let c = 0; c < cells; c += 1) {
    if (CNT[c] > 0) out.pieces += 1;
  }

  const leadPx = leadPxOf(o.lead, width, height);
  out.leadPx = leadPx;
  const leadK = leadPx;
  const depthK = o.depth / 100;
  const lightK = o.light / 100;
  const rimSpan = Math.max(2, cell * 0.42);
  const [LR, LG, LB] = LEAD_COLOR;

  // ── 第二遍：按平均色 + 铅条 + 玻璃厚薄写回 ────────────────────
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = y * width + x;
      const owner = OWN[i];
      if (owner < 0) continue;
      const j = i * 4;
      const cnt = CNT[owner];
      if (cnt <= 0) continue;
      let r = SUM_R[owner] / cnt;
      let g = SUM_G[owner] / cnt;
      let b = SUM_B[owner] / cnt;

      // 玻璃的厚薄：片心厚（亮一点）、片边薄（暗一点），像从背面透光看一块有边的玻璃
      const q = clamp01(EDGE[i] / rimSpan);
      const shade = 1 + (q - 1) * depthK * 0.5;
      r *= shade;
      g *= shade;
      b *= shade;

      // 透光：亮的玻璃透得多、暗的透得少，对比被拉开才像背光看窗
      if (lightK > 0) {
        const luma = (r * 0.299 + g * 0.587 + b * 0.114) / 255;
        const gain = 1 + lightK * (luma - 0.5) * 0.8;
        r *= gain;
        g *= gain;
        b *= gain;
        const spec = smooth(q) * lightK * 18;
        r += spec;
        g += spec;
        b += spec;
      }

      // 铅条：F2−F1 小于铅条宽度的地方算在铅条里，过渡用 smoothstep 而不是硬边
      if (EDGE[i] < leadK) {
        const t = smooth(EDGE[i] / leadK);
        r += (LR - r) * t;
        g += (LG - g) * t;
        b += (LB - b) * t;
      }

      // 强度是混合不是开关：0 就是原图，100 才是整片玻璃
      data[j] = data[j] + (clamp(r, 0, 255) - data[j]) * k;
      data[j + 1] = data[j + 1] + (clamp(g, 0, 255) - data[j + 1]) * k;
      data[j + 2] = data[j + 2] + (clamp(b, 0, 255) - data[j + 2]) * k;
      out.touched += 1;
    }
  }

  return out;
}
