/**
 * 径向变形 —— 在一个圆里把画面扭一下：漩涡（转）、球面（鼓出来）、挤压（吸进去）。
 *
 * 来源：搬自 GitHub 上的 [`evanw/glfx.js`](https://github.com/evanw/glfx.js)（**MIT**，作者 Evan Wallace），
 * 两个 filter 原样搬了公式：
 *
 *   - `src/filters/warp/swirl.js`：`percent = (radius - d) / radius; theta = percent² × angle`，
 *     然后把采样坐标转 `theta`。
 *   - `src/filters/warp/bulgepinch.js`：鼓起来是
 *     `coord ×= mix(1, smoothstep(0, radius/d, percent), strength × 0.75)`；
 *     吸进去是 `coord ×= mix(1, pow(percent, 1 + strength × 0.75) × radius/d, 1 - percent)`。
 *
 * 它原来是 GLSL，这里翻成 JS 的逐像素重采样。搬的时候守了它三条隐含约定：
 *
 *   1. **反着算**：每个目标像素去问「我该从源图哪儿取」，而不是把源像素推过去 ——
 *      推过去会在放大处留下空洞，还得再补洞。
 *   2. 圆外不动：`d ≥ radius` 直接原样取，所以变形是「局部的一下」，不是整幅重采样。
 *   3. 边界按最近边缘像素取（`clamp`），不补黑边 —— 扭转时角上的像素会被转到画外。
 *
 * 自己加的两件事：`angle` 用度（GLSL 那边是弧度）、强度用 0–100（那边是 ±1），
 * 因为面板上的滑杆给人看的不是弧度。
 *
 * 判据：
 *
 *   1. 漩涡的角度随半径**平方衰减**：中心转得最多，到半径边上正好是 0（连续，不跳）。
 *   2. 球面/挤压用 glfx 的两条曲线，强度 0 时**一点不动**（不是「转一点点」）。
 *   3. 半径按短边折算，同一组参数在缩略图和原图上扭的是同一块地方。
 *   4. 双线性采样：斜线不会变成台阶，代价是重采样会轻微糊 —— 所以它排在锐化之前。
 *   5. 只重排不增减：像素值的直方图几乎不变，变的只是位置。
 *
 * 排序：紧跟水波纹、在锐化之前。两者都是「画面内容的位移」，都需要双线性重采样，
 * 都会把边缘糊软；锐化在后面正好把这层软补回来。
 */

export const MIN_RADIUS = 5;
export const MAX_RADIUS = 100;
export const MIN_ANGLE = -720;
export const MAX_ANGLE = 720;
export const MIN_STRENGTH = 0;
export const MAX_STRENGTH = 100;

export const MODES = [
  ["swirl", "漩涡"],
  ["bulge", "球面"],
  ["pinch", "挤压"],
];

export const PRESETS = [
  { key: "poster", label: "海报漩涡", amount: 100, mode: "swirl", radius: 62, angle: 210, strength: 55, cx: 50, cy: 50 },
  { key: "lens", label: "球面镜头", amount: 100, mode: "bulge", radius: 46, angle: 180, strength: 62, cx: 50, cy: 50 },
  { key: "hole", label: "吸进去", amount: 100, mode: "pinch", radius: 40, angle: 180, strength: 70, cx: 50, cy: 50 },
  { key: "subtle", label: "轻转一下", amount: 100, mode: "swirl", radius: 82, angle: 48, strength: 55, cx: 50, cy: 50 },
];

export const DEFAULT = {
  amount: 0,
  mode: "swirl",
  radius: 55,
  angle: 180,
  strength: 55,
  cx: 50,
  cy: 50,
};

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function int(v, fallback, lo, hi) {
  if (v === null || v === undefined || v === "") return fallback;
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return clamp(Math.round(n), lo, hi);
}

export function normalize(input) {
  const o = input ?? {};
  return {
    amount: int(o.amount, DEFAULT.amount, 0, 100),
    mode: MODES.some(([k]) => k === o.mode) ? o.mode : DEFAULT.mode,
    radius: int(o.radius, DEFAULT.radius, MIN_RADIUS, MAX_RADIUS),
    angle: int(o.angle, DEFAULT.angle, MIN_ANGLE, MAX_ANGLE),
    strength: int(o.strength, DEFAULT.strength, MIN_STRENGTH, MAX_STRENGTH),
    cx: int(o.cx, DEFAULT.cx, 0, 100),
    cy: int(o.cy, DEFAULT.cy, 0, 100),
  };
}

export function presetOf(key) {
  const hit = PRESETS.find((p) => p.key === key);
  if (!hit) return {};
  const { key: _k, label: _l, ...rest } = hit;
  return { ...rest };
}

export function isIdentity(input) {
  const o = input ?? {};
  if (Number(o.amount ?? 0) <= 0.5) return true;
  const n = normalize(o);
  if (n.mode === "swirl") return n.angle === 0;
  return n.strength === 0;
}

/** 变形圆的半径（像素）：按短边折算，跟分辨率无关。 */
export function radiusPx(radius, width, height) {
  const short = Math.max(1, Math.min(width, height));
  return Math.max(1, Math.round((short * clamp(radius, MIN_RADIUS, MAX_RADIUS)) / 200));
}

/** 漩涡在某一点的转角（弧度）：percent 是「离圆心多远 / 半径」，0 是圆心。 */
export function swirlTheta(percent, angleDeg) {
  const p = clamp(percent, 0, 1);
  return (1 - p) * (1 - p) * ((angleDeg * Math.PI) / 180);
}

/** 球面/挤压在 percent 处的缩放系数（乘在采样坐标上）。 */
export function radialScale(percent, strength, mode) {
  const p = clamp(percent, 0, 1);
  if (mode === "bulge") {
    // smoothstep(0, radius/d, percent)，radius/d = 1/p
    const e1 = p > 0 ? 1 / p : 1;
    const t = e1 > 0 ? clamp(p / e1, 0, 1) : 1;
    const ss = t * t * (3 - 2 * t);
    const s = clamp(strength, 0, 100) / 100;
    return 1 + (ss - 1) * s * 0.75;
  }
  // pinch：pow(percent, 1 + strength×0.75) × radius/d，strength 取负
  const s = clamp(strength, 0, 100) / 100;
  const factor = p > 0 ? Math.pow(p, 1 - s * 0.75) / p : 1;
  return 1 + (factor - 1) * (1 - p);
}

let SRC = new Uint8ClampedArray(0);

/**
 * 扭一下。
 * @returns {{touched:number, moved:number, maxShift:number}}
 */
export function twirl(data, width, height, opts) {
  const o = normalize(opts);
  const out = { touched: 0, maxShift: 0 };
  if (width <= 0 || height <= 0 || !data || data.length < width * height * 4) return out;
  if (isIdentity(o)) return out;

  if (SRC.length !== data.length) SRC = new Uint8ClampedArray(data.length);
  SRC.set(data);

  const r = radiusPx(o.radius, width, height);
  const cx = (o.cx / 100) * width;
  const cy = (o.cy / 100) * height;
  const amountK = o.amount / 100;
  const isSwirl = o.mode === "swirl";

  for (let y = 0; y < height; y += 1) {
    const dy0 = y + 0.5 - cy;
    for (let x = 0; x < width; x += 1) {
      const dx0 = x + 0.5 - cx;
      const d = Math.sqrt(dx0 * dx0 + dy0 * dy0);
      if (d >= r) continue;

      // 1. 反着算：这个目标像素该从源图哪里取
      const p = d / Math.max(r, 1e-6);
      let ux = dx0;
      let uy = dy0;
      if (isSwirl) {
        const th = swirlTheta(p, o.angle);
        const c = Math.cos(th);
        const s = Math.sin(th);
        ux = dx0 * c - dy0 * s;
        uy = dx0 * s + dy0 * c;
      } else {
        const k = radialScale(p, o.strength, o.mode);
        ux = dx0 * k;
        uy = dy0 * k;
      }
      // 2. 双线性采样，画外按最近边缘像素取
      const fx = cx + ux - 0.5;
      const fy = cy + uy - 0.5;
      const shift = Math.abs(fx - x) + Math.abs(fy - y);
      if (shift < 0.01) continue;
      if (shift > out.maxShift) out.maxShift = shift;

      const x0 = Math.floor(fx);
      const y0 = Math.floor(fy);
      const tx = fx - x0;
      const ty = fy - y0;
      const xa = clamp(x0, 0, width - 1);
      const xb = clamp(x0 + 1, 0, width - 1);
      const ya = clamp(y0, 0, height - 1);
      const yb = clamp(y0 + 1, 0, height - 1);
      const i00 = (ya * width + xa) * 4;
      const i10 = (ya * width + xb) * 4;
      const i01 = (yb * width + xa) * 4;
      const i11 = (yb * width + xb) * 4;
      const w00 = (1 - tx) * (1 - ty);
      const w10 = tx * (1 - ty);
      const w01 = (1 - tx) * ty;
      const w11 = tx * ty;

      const j = (y * width + x) * 4;
      if (data[j + 3] === 0) continue;
      for (let c = 0; c < 3; c += 1) {
        const v = SRC[i00 + c] * w00 + SRC[i10 + c] * w10 + SRC[i01 + c] * w01 + SRC[i11 + c] * w11;
        data[j + c] += (v - data[j + c]) * amountK;
      }
      out.touched += 1;
    }
  }

  return out;
}
