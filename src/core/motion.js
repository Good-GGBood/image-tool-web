// 动感模糊：沿一个方向把像素拉开，像快门期间相机平移、或者被摄体横穿画面。
// 和径向模糊的区别是轨迹 —— 径向是绕一个点发散/旋转，这里是全图同向的平行直线。
// 零 DOM：只吃 ImageData 形状的对象。

export const DEFAULT = {
  angle: 0, // 度，0 是横向拉、90 是竖向拉
  length: 0, // 短边的百分比，0 表示不动像素
  mode: "both", // both 两头都拉（平移跟拍）| tail 只往一边拖（拖影）
  samples: 9, // 采样点数，越多越顺滑也越慢
};

export const MODES = [
  { key: "both", label: "两头拉" },
  { key: "tail", label: "拖影" },
];

export const MAX_LENGTH = 100;
export const MIN_SAMPLES = 3;
export const MAX_SAMPLES = 25;

function num(v, fallback) {
  if (v === null || v === undefined || v === "") return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

/**
 * 参数归一化。角度不夹在 0–180：拖影模式下 0° 与 180° 是相反的两个方向
 * （往右拖和往左拖），夹掉一半就把一半的方向选择给没收了。
 * @param {object} src
 * @returns {{angle:number, length:number, mode:string, samples:number}}
 */
export function normalize(src) {
  const s = src && typeof src === "object" ? src : {};
  const angle = num(s.angle, DEFAULT.angle) % 360;
  return {
    angle: angle < 0 ? angle + 360 : angle,
    length: clamp(num(s.length, DEFAULT.length), 0, MAX_LENGTH),
    mode: s.mode === "tail" ? "tail" : "both",
    samples: Math.round(clamp(num(s.samples, DEFAULT.samples), MIN_SAMPLES, MAX_SAMPLES)),
  };
}

/** 没设置或长度是 0 就当作不动 */
export function isIdentity(motion) {
  if (!motion) return true;
  return !(num(motion.length, 0) > 0.01);
}

/** 实际拉开多少像素（按短边换算，横竖图观感一致） */
export function smearPixels(motion, width, height) {
  const o = normalize(motion);
  if (!o.length) return 0;
  return (o.length / 100) * Math.min(width, height);
}

/**
 * 采样点的相对位置（−1..1 覆盖整条轨迹，或 0..1 只覆盖半边）。
 * 两头拉是 0 居中对称：−0.5..0.5；拖影只往采样轴的负向取 0..−1，
 * 于是糊出来的尾巴落在 angle 指向的那一侧（角度就是"朝哪边拖"）。
 * @returns {Float64Array}
 */
function tapOffsets(samples, mode) {
  const n = Math.max(MIN_SAMPLES, Math.round(samples));
  const out = new Float64Array(n);
  if (mode === "tail") {
    for (let i = 0; i < n; i += 1) out[i] = -(i / (n - 1));
  } else {
    for (let i = 0; i < n; i += 1) out[i] = i / (n - 1) - 0.5;
  }
  return out;
}

/**
 * 沿方向重采样。采样用双线性 + 边缘夹取：夹取不会在画面边上拖出一圈黑边，
 * 代价是边缘像素会被"冻住"在边上一点点 —— 比补零好看得多。
 * @param {Uint8ClampedArray} data
 * @param {number} width
 * @param {number} height
 * @param {object} opts
 * @returns {{touched:boolean, dirX:number, dirY:number, taps:number}}
 */
export function motionBlur(data, width, height, opts) {
  const o = normalize(opts);
  const w = Math.max(1, Math.floor(width));
  const h = Math.max(1, Math.floor(height));
  if (!data || data.length < w * h * 4) return { touched: false, dirX:0, dirY:0, taps:0 };
  if (!o.length) return { touched: false, dirX:0, dirY:0, taps:0 };

  const dist = smearPixels(o, w, h);
  const rad = (o.angle * Math.PI) / 180;
  const dirX = Math.cos(rad);
  const dirY = Math.sin(rad);
  const taps = tapOffsets(o.samples, o.mode);
  const n = taps.length;
  const inv = 1 / n;

  // 读写分离：采样要读邻居，直接原地写会把前面的拖影再拉一次，
  // 一条线会被越拖越长而且越拖越淡。
  const src = new Uint8ClampedArray(data);

  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const base = (y * w + x) * 4;
      if (src[base + 3] === 0) continue;
      let r = 0, g = 0, b = 0, a = 0;
      for (let i = 0; i < n; i += 1) {
        const step = taps[i] * dist;
        let fx = x + dirX * step;
        let fy = y + dirY * step;
        if (fx < 0) fx = 0; else if (fx > w - 1) fx = w - 1;
        if (fy < 0) fy = 0; else if (fy > h - 1) fy = h - 1;
        const x0 = fx | 0;
        const y0 = fy | 0;
        const x1 = x0 + 1 < w ? x0 + 1 : x0;
        const y1 = y0 + 1 < h ? y0 + 1 : y0;
        const ax = fx - x0;
        const ay = fy - y0;
        const i00 = (y0 * w + x0) * 4;
        const i10 = (y0 * w + x1) * 4;
        const i01 = (y1 * w + x0) * 4;
        const i11 = (y1 * w + x1) * 4;
        const w00 = (1 - ax) * (1 - ay);
        const w10 = ax * (1 - ay);
        const w01 = (1 - ax) * ay;
        const w11 = ax * ay;
        r += src[i00] * w00 + src[i10] * w10 + src[i01] * w01 + src[i11] * w11;
        g += src[i00 + 1] * w00 + src[i10 + 1] * w10 + src[i01 + 1] * w01 + src[i11 + 1] * w11;
        b += src[i00 + 2] * w00 + src[i10 + 2] * w10 + src[i01 + 2] * w01 + src[i11 + 2] * w11;
        a += src[i00 + 3] * w00 + src[i10 + 3] * w10 + src[i01 + 3] * w01 + src[i11 + 3] * w11;
      }
      data[base] = r * inv;
      data[base + 1] = g * inv;
      data[base + 2] = b * inv;
      data[base + 3] = a * inv;
    }
  }
  return { touched: true, dirX, dirY, taps: n };
}
