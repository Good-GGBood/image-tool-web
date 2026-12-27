/**
 * 等高线地形图：把明暗当作海拔，按等间隔切出线，再分层设色、加山体阴影。
 *
 * 与相邻几步的边界：
 * - emboss.js 是「把明暗起伏画成灰色浮雕」，出来的是一张灰图；
 * - normalmap.js 交出去的是给三维渲染器算光照的三个分量，画面上什么都没有；
 * - lithophane.js 输出的是能打印的 STL 实体；
 * - 等高线要的是「像地图那样一层一层画线、每层填不同颜色」的成品图。
 */

export const DEFAULT = {
  amount: 0, // 0–100，0 表示不动
  levels: 12, // 等高线条数
  width: 1, // 线宽，像素
  tint: 55, // 0–100，分层设色的浓度
  shade: 35, // 0–100，山体阴影强度
  smooth: 2, // 0–8，先糊几像素，免得噪点切出一地碎线
};

export const MIN_LEVELS = 3;
export const MAX_LEVELS = 40;
export const MIN_WIDTH = 0.5;
export const MAX_WIDTH = 4;
export const MIN_SMOOTH = 0;
export const MAX_SMOOTH = 8;

/** 分层设色的色带：深海 → 低地 → 草地 → 土黄 → 岩石 → 雪线 */
const RAMP = [
  [0.0, 34, 72, 110],
  [0.18, 58, 110, 86],
  [0.38, 122, 150, 72],
  [0.55, 188, 164, 84],
  [0.72, 156, 108, 72],
  [0.86, 196, 168, 150],
  [1.0, 250, 250, 250],
];

const num = (v, fallback) => {
  if (v === null || v === undefined || v === "") return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
};

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

/** 把外部传进来的参数夹回合法区间；坏值一项一项退回默认。 */
export function normalize(opts) {
  const o = opts ?? {};
  return {
    amount: clamp(num(o.amount, DEFAULT.amount), 0, 100),
    levels: Math.round(clamp(num(o.levels, DEFAULT.levels), MIN_LEVELS, MAX_LEVELS)),
    width: clamp(num(o.width, DEFAULT.width), MIN_WIDTH, MAX_WIDTH),
    tint: clamp(num(o.tint, DEFAULT.tint), 0, 100),
    shade: clamp(num(o.shade, DEFAULT.shade), 0, 100),
    smooth: clamp(num(o.smooth, DEFAULT.smooth), MIN_SMOOTH, MAX_SMOOTH),
  };
}

/** 只有强度真的开了才算改过画面 —— 其余参数只是决定「怎么改」。 */
export function isIdentity(opts) {
  return !(normalize(opts).amount > 0.5);
}

/** 一档海拔对应的设色。按 0–1 的高度在色带上线性插值。 */
export function rampAt(t) {
  const x = clamp(t, 0, 1);
  for (let i = 1; i < RAMP.length; i++) {
    const [p1, r1, g1, b1] = RAMP[i - 1];
    const [p2, r2, g2, b2] = RAMP[i];
    if (x <= p2) {
      const k = p2 === p1 ? 0 : (x - p1) / (p2 - p1);
      return [r1 + (r2 - r1) * k, g1 + (g2 - g1) * k, b1 + (b2 - b1) * k];
    }
  }
  const last = RAMP[RAMP.length - 1];
  return [last[1], last[2], last[3]];
}

// ---------- 模块级缓冲：一张 2000×1500 的图跑一次要五块 f32，别每帧新建 ----------
let H = new Float32Array(0);
let SM = new Float32Array(0);
let BAND = new Int32Array(0);
let MASK = new Uint8Array(0);
let TMP = new Float32Array(0);

function ensure(n) {
  if (H.length === n) return;
  H = new Float32Array(n);
  SM = new Float32Array(n);
  TMP = new Float32Array(n);
  BAND = new Int32Array(n);
  MASK = new Uint8Array(n);
}

/** 横趟盒式模糊：滑动求和，边缘按最近像素延拓（不补零，否则四周发黑被当成海底）。 */
function boxH(src, dst, width, height, r) {
  const span = r * 2 + 1;
  for (let y = 0; y < height; y++) {
    const row = y * width;
    let acc = 0;
    for (let j = -r; j <= r; j++) acc += src[row + (j < 0 ? 0 : j >= width ? width - 1 : j)];
    for (let x = 0; x < width; x++) {
      dst[row + x] = acc / span;
      const out = x - r;
      const inn = x + r + 1;
      acc += src[row + (inn >= width ? width - 1 : inn)] - src[row + (out < 0 ? 0 : out)];
    }
  }
}

/** 竖趟盒式模糊。 */
function boxV(src, dst, width, height, r) {
  const span = r * 2 + 1;
  for (let x = 0; x < width; x++) {
    let acc = 0;
    for (let j = -r; j <= r; j++) acc += src[(j < 0 ? 0 : j >= height ? height - 1 : j) * width + x];
    for (let y = 0; y < height; y++) {
      dst[y * width + x] = acc / span;
      const out = y - r;
      const inn = y + r + 1;
      acc += src[(inn >= height ? height - 1 : inn) * width + x] - src[(out < 0 ? 0 : out) * width + x];
    }
  }
}

/**
 * 画等高线地形图。
 * @param {Uint8ClampedArray} data RGBA
 * @returns {{touched:number, lines:number, levels:number}}
 */
export function contourMap(data, width, height, opts) {
  const o = normalize(opts);
  const n = width * height;
  if (!data || !width || !height || data.length < n * 4) return { touched: 0, lines: 0, levels: o.levels };

  ensure(n);

  // 亮度当海拔；全透明像素按 0 处理（它们在地图上就是「没有数据」的空白）
  for (let i = 0, p = 0; i < n; i++, p += 4) {
    H[i] = data[p + 3] === 0 ? 0 : (data[p] * 0.299 + data[p + 1] * 0.587 + data[p + 2] * 0.114) / 255;
  }

  const r = Math.round(o.smooth);
  if (r > 0) {
    boxH(H, TMP, width, height, r);
    boxV(TMP, SM, width, height, r);
  } else {
    SM.set(H);
  }

  // 分层：把 0–1 切成 levels 段
  const L = o.levels;
  for (let i = 0; i < n; i++) {
    BAND[i] = Math.min(L - 1, Math.max(0, Math.floor(SM[i] * L)));
  }

  // 线 = 这一格与右邻、下邻不在同一层。一条分界只会被一侧记到，所以不会出现双线
  let lines = 0;
  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      const i = row + x;
      const b = BAND[i];
      const right = x + 1 < width ? BAND[i + 1] : b;
      const down = y + 1 < height ? BAND[i + width] : b;
      const on = b !== right || b !== down ? 1 : 0;
      MASK[i] = on;
      lines += on;
    }
  }

  // 线宽：width ≤ 1 就一像素；更粗用最大值滤波摊开（只摊 r 步，不叠成一片）
  const grow = Math.max(0, Math.round(o.width) - 1);
  if (grow > 0) {
    for (let pass = 0; pass < grow; pass++) {
      for (let y = 0; y < height; y++) {
        const row = y * width;
        for (let x = 0; x < width; x++) {
          const i = row + x;
          const l = x > 0 ? MASK[i - 1] : 0;
          const rr = x + 1 < width ? MASK[i + 1] : 0;
          const u = y > 0 ? MASK[i - width] : 0;
          const d = y + 1 < height ? MASK[i + width] : 0;
          TMP[i] = MASK[i] || l || rr || u || d ? 1 : 0;
        }
      }
      for (let i = 0; i < n; i++) MASK[i] = TMP[i];
    }
  }

  // 强度是 0 就别跑逐像素那一趟：算出来的线数照报，但一个字节都不碰
  const amount = o.amount / 100;
  if (amount < 0.0005) return { touched: 0, lines, levels: L };

  // 山体阴影：光源从左上来，坡面朝向光是亮的
  const shadeAmt = o.shade / 100;
  const RATE = 6; // 坡度放大倍数：太小看不出起伏，太大会满地黑白
  const LEN = Math.hypot(0.5, 0.5, 0.7);
  const LX = -0.5 / LEN;
  const LY = -0.5 / LEN;
  const LZ = 0.7 / LEN;

  const tintK = o.tint / 100;
  let touched = 0;

  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      const i = row + x;
      const p = i * 4;
      if (data[p + 3] === 0) continue;

      const t = SM[i];
      let sr;
      let sg;
      let sb;
      if (tintK > 0.0005) {
        const [tr, tg, tb] = rampAt(t);
        sr = (data[p] * (1 - tintK) + tr * tintK) / 255;
        sg = (data[p + 1] * (1 - tintK) + tg * tintK) / 255;
        sb = (data[p + 2] * (1 - tintK) + tb * tintK) / 255;
      } else {
        sr = data[p] / 255;
        sg = data[p + 1] / 255;
        sb = data[p + 2] / 255;
      }

      // 只有中间调参与阴影：纯黑纯白处算坡度会放大噪声
      if (shadeAmt > 0.0005) {
        const l = x > 0 ? SM[i - 1] : t;
        const rr = x + 1 < width ? SM[i + 1] : t;
        const u = y > 0 ? SM[i - width] : t;
        const d = y + 1 < height ? SM[i + width] : t;
        const gx = (rr - l) * 0.5 * RATE;
        const gy = (d - u) * 0.5 * RATE;
        const nx = -gx;
        const ny = -gy;
        const len = Math.hypot(nx, ny, 1);
        const lam = Math.max(0, (nx * LX + ny * LY + LZ) / len);
        const f = 1 + (lam * 1.35 - 0.62) * shadeAmt;
        sr *= f;
        sg *= f;
        sb *= f;
      }

      // 线：亮的层上用深墨，暗的层上用浅墨 —— 换到哪张图上都看得见
      if (MASK[i]) {
        const sl = sr * 0.299 + sg * 0.587 + sb * 0.114;
        const ink = sl > 0.5 ? 0.26 : 1.7;
        sr *= ink;
        sg *= ink;
        sb *= ink;
        touched++;
      }

      data[p] = data[p] + (clamp(sr, 0, 1) * 255 - data[p]) * amount;
      data[p + 1] = data[p + 1] + (clamp(sg, 0, 1) * 255 - data[p + 1]) * amount;
      data[p + 2] = data[p + 2] + (clamp(sb, 0, 1) * 255 - data[p + 2]) * amount;
    }
  }

  return { touched, lines, levels: L };
}
