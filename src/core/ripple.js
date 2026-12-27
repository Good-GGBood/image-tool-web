/**
 * 水波纹（涟漪）：把画面当成水面，让像素沿径向（或竖直方向）正弦偏移。
 *
 * 存的是参数不是位移图 —— 预览按屏宽缩、导出按全分辨率，
 * 位移按目标尺寸现算，两边永远对得上。
 *
 * 所有采样都是**反着找源坐标**：内容在源图半径 r 处、输出里落在 r + d 处，
 * 所以取输出像素时要用 x − d 去找源。正着推会在每道波峰后面留一条空缝。
 */

export const DEFAULT = { amp: 0, freq: 6, phase: 0, cx: 0.5, cy: 0.5, falloff: 2, mode: "ring" };

export const MAX_AMP = 100;
export const MIN_FREQ = 1;
export const MAX_FREQ = 30;
export const MAX_FALLOFF = 8;
export const MAX_SHIFT = 0.08;

export const MODES = [
  ["ring", "涟漪"],
  ["wave", "横波"],
];

export const PRESETS = [
  { key: "light", label: "轻推", amp: 16, freq: 6, phase: 0, cx: 0.5, cy: 0.5, falloff: 2, mode: "ring" },
  { key: "clear", label: "明显", amp: 34, freq: 7, phase: 0, cx: 0.5, cy: 0.5, falloff: 1.5, mode: "ring" },
  { key: "dense", label: "密集", amp: 22, freq: 18, phase: 0, cx: 0.5, cy: 0.5, falloff: 1, mode: "ring" },
  { key: "shore", label: "岸边", amp: 26, freq: 5, phase: 0, cx: 0.5, cy: 1.05, falloff: 1, mode: "ring" },
  { key: "heat", label: "热浪", amp: 20, freq: 9, phase: 0, cx: 0.5, cy: 0.5, falloff: 0, mode: "wave" },
];

const ZERO = { dx: 0, dy: 0 };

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
  const rawMode = String(o.mode ?? "ring");
  return {
    amp: Math.round(clamp(num(o.amp, 0), 0, MAX_AMP)),
    freq: Math.round(clamp(num(o.freq, 6), MIN_FREQ, MAX_FREQ)),
    phase: (((Math.round(num(o.phase, 0)) % 360) + 360) % 360),
    cx: clamp(num(o.cx, 0.5), -0.5, 1.5),
    cy: clamp(num(o.cy, 0.5), -0.5, 1.5),
    falloff: clamp(num(o.falloff, 2), 0, MAX_FALLOFF),
    mode: rawMode === "wave" ? "wave" : "ring",
  };
}

export function isIdentity(opts) {
  return normalize(opts).amp === 0;
}

export function presetOf(key) {
  const p = PRESETS.find((x) => x.key === key);
  return p ? { ...p } : null;
}

/** 位移幅度（像素）。强度百分比换成短边的千分比，长边短边的观感才一致。 */
export function shiftOf(opts, width, height) {
  const o = normalize(opts);
  return (o.amp / MAX_AMP) * MAX_SHIFT * Math.min(Math.max(1, width), Math.max(1, height));
}

/**
 * 造一个位移场函数 `(x, y, out) => void`，把内容位移写进 `out[0..1]`。
 * 主过程和 `displacementAt` 共用它，免得两处公式各写一遍慢慢走偏。
 */
function makeField(o, W, H) {
  const A = (o.amp / MAX_AMP) * MAX_SHIFT * Math.min(W, H);
  const tau = Math.PI * 2;
  const ph = (o.phase / 360) * tau;

  if (o.mode === "wave") {
    const denom = Math.max(1, W - 1);
    const scale = (tau * o.freq) / denom;
    return (x, y, out) => {
      out[0] = 0;
      out[1] = A * Math.sin(scale * x + ph);
    };
  }

  const cxp = o.cx * (W - 1);
  const cyp = o.cy * (H - 1);
  const half = Math.hypot(W, H) / 2;
  const freq = tau * o.freq;
  const fo = o.falloff;
  return (x, y, out) => {
    const dx = x - cxp;
    const dy = y - cyp;
    const rp = Math.sqrt(dx * dx + dy * dy);
    // 圆心本身没有方向可言，硬算会得到 0/0
    if (rp < 1e-9) {
      out[0] = 0;
      out[1] = 0;
      return;
    }
    const r = rp / half;
    const env = 1 / (1 + fo * r); // 越远越轻：真实的波纹是一圈圈散开的，边缘还在大幅摆就不像水
    const d = A * Math.sin(freq * r - ph) * env;
    out[0] = (dx / rp) * d;
    out[1] = (dy / rp) * d;
  };
}

/** 单个像素的内容位移（像素）。面板画示意图和测试都读这个。 */
export function displacementAt(x, y, opts, width = 1, height = 1) {
  const o = normalize(opts);
  if (o.amp === 0) return { ...ZERO };
  const W = Math.max(1, width);
  const H = Math.max(1, height);
  const out = [0, 0];
  makeField(o, W, H)(x, y, out);
  return { dx: out[0], dy: out[1] };
}

/**
 * 主过程。原地改 `data`（RGBA），双线性采样，边缘夹取。
 * 夹取而不是留透明：波纹只挪几个像素，边上留一圈透明比拉伸那几列难看多了。
 */
export function ripple(data, width, height, opts) {
  const o = normalize(opts);
  const W = Math.max(0, Math.floor(width));
  const H = Math.max(0, Math.floor(height));
  if (!data || W < 1 || H < 1) return { touched: false, amp: o.amp };
  if (o.amp === 0) return { touched: false, amp: 0 };

  const field = makeField(o, W, H);
  const src = new Uint8ClampedArray(data); // 读写分离，否则位移过的像素会被二次采样
  const maxX = W - 1;
  const maxY = H - 1;
  const out = [0, 0];

  for (let y = 0; y < H; y++) {
    let idx = y * W * 4;
    for (let x = 0; x < W; x++, idx += 4) {
      field(x, y, out);
      // 反着找源坐标：内容被推出去 d，就要往回 d 去取
      let fx = x - out[0];
      let fy = y - out[1];
      if (fx < 0) fx = 0;
      else if (fx > maxX) fx = maxX;
      if (fy < 0) fy = 0;
      else if (fy > maxY) fy = maxY;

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
      if (src[i00 + 3] === 0 && src[i10 + 3] === 0 && src[i01 + 3] === 0 && src[i11 + 3] === 0) continue;

      const w00 = (1 - tx) * (1 - ty);
      const w10 = tx * (1 - ty);
      const w01 = (1 - tx) * ty;
      const w11 = tx * ty;

      data[idx] = src[i00] * w00 + src[i10] * w10 + src[i01] * w01 + src[i11] * w11;
      data[idx + 1] = src[i00 + 1] * w00 + src[i10 + 1] * w10 + src[i01 + 1] * w01 + src[i11 + 1] * w11;
      data[idx + 2] = src[i00 + 2] * w00 + src[i10 + 2] * w10 + src[i01 + 2] * w01 + src[i11 + 2] * w11;
      // alpha 不插值：半透明边参与插值会在轮廓外糊出一圈灰
    }
  }
  return { touched: true, amp: o.amp };
}
