// 移轴虚化：一条清晰的带子，两头渐虚。真实的移轴镜头靠倾斜像平面把景深压成一条缝，
// 拍高楼会变成微缩模型；这里按"到焦点带的距离"算一个 0-1 的虚化系数，
// 再用三级递增模糊的混合去逼近任意半径的高斯模糊。
// 零 DOM：只吃 {data,width,height}。

import { boxBlur } from "./sharpen.js";

export const DEFAULT = {
  // 默认必须是不动：这个对象会进工作区初始状态，写非零等于给每张图偷偷加虚化
  amount: 0, // 最大模糊半径（像素），0 表示不虚
  focus: 0.18, // 焦点带的半宽，相对"整图投影半径"的 0-1
  feather: 0.24, // 从清晰到最虚之间的过渡宽度
  angle: 0, // 带子的方向：0 是横带（上下虚），90 是竖带（左右虚）
};

export const MAX_BLUR = 24;
export const PRESETS = [
  { key: "none", label: "不虚", amount: 0, focus: 0.18, feather: 0.24, angle: 0 },
  { key: "mini", label: "微缩景观", amount: 12, focus: 0.14, feather: 0.26, angle: 0 },
  { key: "portrait", label: "竖向浅景深", amount: 9, focus: 0.3, feather: 0.5, angle: 90 },
  { key: "diagonal", label: "斜向虚化", amount: 14, focus: 0.2, feather: 0.3, angle: 32 },
];

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

function num(v, fallback) {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

export function normalize(opts = {}) {
  return {
    amount: clamp(num(opts.amount, DEFAULT.amount), 0, MAX_BLUR),
    focus: clamp(num(opts.focus, DEFAULT.focus), 0, 0.95),
    feather: clamp(num(opts.feather, DEFAULT.feather), 0.01, 1),
    // 角度只用到 0-180：带子是对称的，190° 和 10° 是同一条
    angle: ((num(opts.angle, DEFAULT.angle) % 180) + 180) % 180,
  };
}

export function isIdentity(opts) {
  if (!opts) return true;
  return !(num(opts.amount, 0) >= 0.5);
}

/**
 * 焦距带在某个方向上的"整图投影半径"：把归一化距离除上它，四角才约等于 1。
 * 横带时是半高，竖带时是半宽，斜着是两者按分量加权 —— 少了这一步，
 * 斜带会把长边方向的像素判成"离焦"，改个角度虚化范围就跟着变。
 */
function projRadius(width, height, rad) {
  const nx = Math.abs(-Math.sin(rad));
  const ny = Math.abs(Math.cos(rad));
  return Math.max(1e-6, nx * (width / 2) + ny * (height / 2));
}

/**
 * 某个像素的虚化系数：0 在焦点带里，1 在最外侧，中间是过渡。
 * 导出是为了让测试能直接验几何，不用反解像素。
 */
export function zoneAt(x, y, width, height, opts) {
  const o = normalize(opts);
  const rad = (o.angle * Math.PI) / 180;
  const nx = -Math.sin(rad);
  const ny = Math.cos(rad);
  const d = Math.abs(nx * (x - (width - 1) / 2) + ny * (y - (height - 1) / 2)) / projRadius(width, height, rad);
  const t = clamp((d - o.focus) / o.feather, 0, 1);
  // 平滑一下：线性过渡会在带上留下一条可见的折线
  return t * t * (3 - 2 * t);
}

/**
 * 原地虚化。三级连续盒式模糊近似高斯（每级都是对上一级再模糊，半径累积），
 * 再按 zoneAt 的系数在相邻两级之间插值 —— 不是"每块区域用固定半径"，
 * 否则带子的边界会露出一条硬边。
 * @param {Uint8ClampedArray} data RGBA
 * @returns {boolean} 是否真的改了像素
 */
export function applyTilt(data, width, height, opts) {
  const o = normalize(opts);
  if (isIdentity(o) || width < 2 || height < 2) return false;

  const r = Math.max(1, Math.round(o.amount / 2));
  // layers[0] 是原图，之后每级拿上一级再糊一遍：半径不变，累积起来就是更大尺度的低通
  const layers = [new Uint8ClampedArray(data)];
  for (let i = 0; i < 3; i++) layers.push(Uint8ClampedArray.from(boxBlur(layers[i], width, height, r)));

  const rad = (o.angle * Math.PI) / 180;
  const nx = -Math.sin(rad);
  const ny = Math.cos(rad);
  const pr = projRadius(width, height, rad);
  const cx = (width - 1) / 2;
  const cy = (height - 1) / 2;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const d = Math.abs(nx * (x - cx) + ny * (y - cy)) / pr;
      const raw = clamp((d - o.focus) / o.feather, 0, 1);
      const k = raw * raw * (3 - 2 * raw);
      if (k === 0) continue;
      const pos = k * 3;
      const i0 = Math.min(2, Math.floor(pos));
      const t = pos - i0;
      const a = layers[i0];
      const b = layers[i0 + 1];
      const i = (y * width + x) * 4;
      for (let ch = 0; ch < 3; ch++) {
        data[i + ch] = a[i + ch] + (b[i + ch] - a[i + ch]) * t;
      }
      // alpha 一律不动：boxBlur 只算 RGB（第四通道留着 0），跟着插值会把不透明的地方
      // 越虚越透，看着像被虚化成了一层雾。
    }
  }
  return true;
}
