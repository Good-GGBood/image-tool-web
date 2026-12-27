// 色调曲线：一条 0-255 的映射，横轴是原亮度、纵轴是改后的亮度。
// 零 DOM：只吃 {data,width,height}，产出 256 项查表。

import { clamp } from "./format.js";

/** 起手就是一条直线：不改任何像素 */
export const DEFAULT = { points: [{ x: 0, y: 0 }, { x: 255, y: 255 }] };

export const PRESETS = [
  { key: "line", label: "直线", points: [{ x: 0, y: 0 }, { x: 255, y: 255 }] },
  { key: "bright", label: "提亮", points: [{ x: 0, y: 0 }, { x: 96, y: 132 }, { x: 255, y: 255 }] },
  { key: "dark", label: "压暗", points: [{ x: 0, y: 0 }, { x: 150, y: 112 }, { x: 255, y: 255 }] },
  // S 形是曲线的看家本领：暗部压下去、亮部提上来，中间调不动，比拉对比度干净
  { key: "s", label: "S 形", points: [{ x: 0, y: 0 }, { x: 64, y: 48 }, { x: 192, y: 208 }, { x: 255, y: 255 }] },
  // 反 S：降对比，做"褪色胶片"的底子
  { key: "flat", label: "褪色", points: [{ x: 0, y: 26 }, { x: 64, y: 78 }, { x: 192, y: 180 }, { x: 255, y: 236 }] },
  { key: "invert", label: "反相", points: [{ x: 0, y: 255 }, { x: 255, y: 0 }] },
];

export const MIN_POINTS = 2;
export const MAX_POINTS = 12;

/** 点按 x 排好、夹回 0-255、去掉重复与过近的点。控制点顺序乱了曲线会打结。 */
export function sanitizePoints(points) {
  const list = (Array.isArray(points) ? points : [])
    .map((p) => ({ x: clamp(Math.round(p?.x ?? 0), 0, 255), y: clamp(Math.round(p?.y ?? 0), 0, 255) }))
    .sort((a, b) => a.x - b.x);
  const out = [];
  for (const p of list) {
    // 同一个 x 只能有一个 y，否则查表时不知道该听谁的
    if (out.length && p.x - out[out.length - 1].x < 2) continue;
    out.push(p);
  }
  if (out.length < MIN_POINTS) return DEFAULT.points.map((p) => ({ ...p }));
  return out.slice(0, MAX_POINTS);
}

export function isIdentity(points) {
  const list = sanitizePoints(points);
  if (list.length !== 2) return false;
  return list[0].x === 0 && list[0].y === 0 && list[1].x === 255 && list[1].y === 255;
}

/**
 * 单调三次插值（Fritsch–Carlson）。
 * 不用 Catmull-Rom：它会过冲 —— 控制点附近冲到 255 以上再回落，成片会出一圈死白/死黑的环。
 */
export function buildCurveLut(points) {
  const pts = sanitizePoints(points);
  const n = pts.length;
  const lut = new Uint8ClampedArray(256);

  if (n === 2) {
    // 两点之间就是直线，不用算斜率
    const [a, b] = pts;
    const span = b.x - a.x || 1;
    for (let i = 0; i < 256; i++) lut[i] = a.y + ((i - a.x) * (b.y - a.y)) / span;
    return lut;
  }

  const dx = new Array(n - 1);
  const slope = new Array(n - 1);
  for (let i = 0; i < n - 1; i++) {
    dx[i] = pts[i + 1].x - pts[i].x || 1;
    slope[i] = (pts[i + 1].y - pts[i].y) / dx[i];
  }

  const m = new Array(n);
  m[0] = slope[0];
  m[n - 1] = slope[n - 2];
  for (let i = 1; i < n - 1; i++) {
    // 两侧斜率反号说明这是拐点，切线取 0，曲线才不会被拉成回头弯
    m[i] = slope[i - 1] * slope[i] <= 0 ? 0 : (slope[i - 1] + slope[i]) / 2;
  }
  // Fritsch–Carlson 限幅：保证每段单调，不出现超出控制点范围的鼓包
  for (let i = 0; i < n - 1; i++) {
    if (slope[i] === 0) {
      m[i] = 0;
      m[i + 1] = 0;
      continue;
    }
    const a = m[i] / slope[i];
    const b = m[i + 1] / slope[i];
    const h = Math.hypot(a, b);
    if (h > 3) {
      const t = 3 / h;
      m[i] = t * a * slope[i];
      m[i + 1] = t * b * slope[i];
    }
  }

  let seg = 0;
  for (let x = 0; x < 256; x++) {
    if (x <= pts[0].x) {
      lut[x] = pts[0].y;
      continue;
    }
    if (x >= pts[n - 1].x) {
      lut[x] = pts[n - 1].y;
      continue;
    }
    while (seg < n - 2 && x > pts[seg + 1].x) seg++;
    const x0 = pts[seg].x;
    const x1 = pts[seg + 1].x;
    const h = x1 - x0 || 1;
    const t = (x - x0) / h;
    const t2 = t * t;
    const t3 = t2 * t;
    // 三次 Hermite 基函数
    const h00 = 2 * t3 - 3 * t2 + 1;
    const h10 = t3 - 2 * t2 + t;
    const h01 = -2 * t3 + 3 * t2;
    const h11 = t3 - t2;
    lut[x] = h00 * pts[seg].y + h10 * h * m[seg] + h01 * pts[seg + 1].y + h11 * h * m[seg + 1];
  }
  return lut;
}

/** 原地映射三个色彩通道。返回是否真的改了像素。 */
export function applyCurves(data, width, height, points) {
  if (isIdentity(points)) return false;
  const lut = buildCurveLut(points);
  const len = width * height * 4;
  for (let i = 0; i < len; i += 4) {
    if (data[i + 3] === 0) continue;
    data[i] = lut[data[i]];
    data[i + 1] = lut[data[i + 1]];
    data[i + 2] = lut[data[i + 2]];
  }
  return true;
}

/**
 * 把曲线画成一条路径用的采样点（面板预览用，不入管线）。
 * @returns {{x:number,y:number}[]} 长度 256，坐标仍是 0-255 值域
 */
export function sampleCurve(points) {
  const lut = buildCurveLut(points);
  return Array.from(lut, (y, x) => ({ x, y }));
}
