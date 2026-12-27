// 径向模糊：围绕一个中心点把画面糊开。两种用法 ——
// 缩放（zoom）像镜头往前冲，旋转（spin）像快门期间相机转了角度。
// 零 DOM 依赖，纯数组运算。

export const DEFAULT = { mode: "zoom", amount: 0, cx: 0.5, cy: 0.5 };

/** 强度上限：100 时缩放每像素沿半径走 35%，旋转扫 45° */
export const MAX_AMOUNT = 100;

/** 采样数：太少会看出重影，太多纯属浪费 */
const SAMPLES = 12;

/** 缩放的最大位移（占半径的比例） */
const ZOOM_SHIFT = 0.35;

/** 旋转的最大角度（度） */
const SPIN_DEGREES = 45;

export const PRESETS = [
  { key: "none", label: "不模糊", mode: "zoom", amount: 0, cx: 0.5, cy: 0.5 },
  { key: "rush", label: "冲刺", mode: "zoom", amount: 55, cx: 0.5, cy: 0.5 },
  { key: "burst", label: "强冲刺", mode: "zoom", amount: 100, cx: 0.5, cy: 0.5 },
  { key: "twirl", label: "旋涡", mode: "spin", amount: 60, cx: 0.5, cy: 0.5 },
  { key: "drift", label: "慢门", mode: "spin", amount: 34, cx: 0.35, cy: 0.62 },
];

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

export function normalize(opts = {}) {
  const src = opts && typeof opts === "object" ? opts : DEFAULT;
  const mode = src.mode === "spin" ? "spin" : "zoom";
  const amount = Number.isFinite(+src.amount) ? clamp(+src.amount, 0, MAX_AMOUNT) : 0;
  const cx = Number.isFinite(+src.cx) ? clamp(+src.cx, 0, 1) : 0.5;
  const cy = Number.isFinite(+src.cy) ? clamp(+src.cy, 0, 1) : 0.5;
  return { mode, amount, cx, cy };
}

export function isIdentity(opts) {
  return !(normalize(opts).amount >= 1);
}

export function presetOf(key) {
  const p = PRESETS.find((x) => x.key === key);
  return p ? { ...p } : { ...DEFAULT };
}

/** 双线性取样；越界按边缘像素补齐，不回绕 */
function sampleAt(data, width, height, x, y) {
  const cx = clamp(x, 0, width - 1);
  const cy = clamp(y, 0, height - 1);
  const x0 = Math.floor(cx);
  const y0 = Math.floor(cy);
  const x1 = Math.min(width - 1, x0 + 1);
  const y1 = Math.min(height - 1, y0 + 1);
  const fx = cx - x0;
  const fy = cy - y0;
  const i00 = (y0 * width + x0) * 4;
  const i10 = (y0 * width + x1) * 4;
  const i01 = (y1 * width + x0) * 4;
  const i11 = (y1 * width + x1) * 4;
  const w00 = (1 - fx) * (1 - fy);
  const w10 = fx * (1 - fy);
  const w01 = (1 - fx) * fy;
  const w11 = fx * fy;
  const out = [0, 0, 0];
  for (let c = 0; c < 3; c++) {
    out[c] = data[i00 + c] * w00 + data[i10 + c] * w10 + data[i01 + c] * w01 + data[i11 + c] * w11;
  }
  return out;
}

/**
 * 就地模糊。混色的权重取等权 —— 径向模糊本来就是"这一段时间内采样点扫过的平均"，
 * 加权会让人误以为某一瞬间更重要。
 * @returns {boolean} 是否真的改了像素
 */
export function applyRadial(data, width, height, opts) {
  const o = normalize(opts);
  if (!(o.amount >= 1) || width < 1 || height < 1) return false;

  const ccx = o.cx * (width - 1);
  const ccy = o.cy * (height - 1);
  const k = o.amount / MAX_AMOUNT;
  const spin = (o.mode === "spin" ? (k * SPIN_DEGREES * Math.PI) / 180 : 0);
  const shift = o.mode === "zoom" ? k * ZOOM_SHIFT : 0;
  const src = new Uint8ClampedArray(data);
  const inv = 1 / SAMPLES;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      if (src[i + 3] === 0) continue;
      const dx = x - ccx;
      const dy = y - ccy;
      let r = 0;
      let g = 0;
      let b = 0;
      for (let s = 0; s < SAMPLES; s++) {
        const t = s * inv;
        let sx;
        let sy;
        if (spin) {
          // 绕中心转：半径不变，只改角度。t 从 0 到 (SAMPLES-1)/SAMPLES，
          // 让采样区间以原位置为起点朝一个方向扫，视觉上才有"转动方向"。
          const a = spin * t;
          const ca = Math.cos(a);
          const sa = Math.sin(a);
          sx = ccx + dx * ca - dy * sa;
          sy = ccy + dx * sa + dy * ca;
        } else {
          // 朝中心收：t=0 是原像素，t 越大越靠近中心
          sx = x - dx * shift * t;
          sy = y - dy * shift * t;
        }
        const px = sampleAt(src, width, height, sx, sy);
        r += px[0];
        g += px[1];
        b += px[2];
      }
      data[i] = r * inv;
      data[i + 1] = g * inv;
      data[i + 2] = b * inv;
      // alpha 不动：跟着模糊会让不透明区域边缘越糊越透
    }
  }
  return true;
}
