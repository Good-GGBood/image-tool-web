// 色域分布图：这张图的颜色落在色域的哪里，有多少跑到 sRGB 外面去了。
//
// 上一项能告诉你「这是 Display P3」，也能把它转成 sRGB。但"P3 的图"不等于"每个像素都用到了 P3 才有的颜色" ——
// 一张 P3 拍的灰调照片，可能 99% 的颜色都在 sRGB 里，那它转不转都一样。
// 这个工具就是把这件事画出来：xy 色度图上叠三个色域三角形，再把图里的颜色点上去。
//
// 为什么用 xy 色度而不是 RGB 立方体：色域是色度学概念，RGB 立方体里"超出"是看不出来的，
// 而 xy 平面上一个点是否在三角形内，就是它是否在那个色域内 —— 判定和看图是同一件事。
//
// 一个容易搞错的地方：画色域图要用**没做过白点适配**的矩阵。
// ICC 里的基色矩阵是适配到 D50 的（为了跨设备对账），但 xy 色度图上 sRGB 的红就是 (0.64, 0.33)，
// 用的是 D65 下的 XYZ。两者混用会让三角形歪一点点，看着不明显的错才是最坏的那种错。
//
// 零 DOM。

import { SPACES, matrixFromPrimaries } from "./colorspace.js";

/** 画图用的矩阵：按空间自己的白点算，不做 D50 适配 */
export function plotMatrix(space) {
  return matrixFromPrimaries(space.primaries, space.white);
}

/** 一个空间在 xy 图上的三个顶点（红、绿、蓝） */
export function triangleOf(space) {
  const m = plotMatrix(space);
  return [
    [m[0][0] / (m[0][0] + m[1][0] + m[2][0]), m[1][0] / (m[0][0] + m[1][0] + m[2][0])],
    [m[0][1] / (m[0][1] + m[1][1] + m[2][1]), m[1][1] / (m[0][1] + m[1][1] + m[2][1])],
    [m[0][2] / (m[0][2] + m[1][2] + m[2][2]), m[1][2] / (m[0][2] + m[1][2] + m[2][2])],
  ];
}

/** 8 位 RGB → xy（按给定空间的矩阵） */
export function xyOf(space, r, g, b) {
  const m = plotMatrix(space);
  const X = m[0][0] * r + m[0][1] * g + m[0][2] * b;
  const Y = m[1][0] * r + m[1][1] * g + m[1][2] * b;
  const Z = m[2][0] * r + m[2][1] * g + m[2][2] * b;
  const s = X + Y + Z;
  if (!s) return null; // 纯黑没有色度
  return [X / s, Y / s];
}

/** 重心坐标：三个分量都 ≥0 就在三角形内 */
export function barycentric(tri, x, y) {
  const [[ax, ay], [bx, by], [cx, cy]] = tri;
  const d = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy);
  if (!d) return [0, 0, 0];
  const a = ((by - cy) * (x - cx) + (cx - bx) * (y - cy)) / d;
  const b = ((cy - ay) * (x - cx) + (ax - cx) * (y - cy)) / d;
  return [a, b, 1 - a - b];
}

/** 顶点落在边界上算在界内：浮点算出来的重心坐标会有 1e-9 级的负值 */
const EDGE_EPS = 1e-6;

export function insideTriangle(tri, x, y) {
  const w = barycentric(tri, x, y);
  return w[0] >= -EDGE_EPS && w[1] >= -EDGE_EPS && w[2] >= -EDGE_EPS;
}

/** 超出多少：重心坐标里最负的那个（0 表示在界内） */
export function outsideAmount(tri, x, y) {
  const w = barycentric(tri, x, y);
  return Math.max(0, -Math.min(w[0], w[1], w[2]) - EDGE_EPS);
}

/**
 * 采样：按步长跳着取像素，落到 1/1024 的 xy 网格里数密度。
 * 全量统计没必要 —— 一张 4000×3000 的图有 1200 万像素，色度分布看 5 万个点足够。
 */
export function sample(data, width, height, opts = {}) {
  const w = Math.max(0, Math.floor(width));
  const h = Math.max(0, Math.floor(height));
  const space = SPACES[opts.space || "srgb"];
  const step = Math.max(1, Math.floor(opts.step || Math.ceil(Math.sqrt((w * h) / 50000))));
  const bins = new Map();
  let pixels = 0;
  let skipped = 0;
  if (!data || !w || !h) return { points: [], pixels, skipped, step, space: space.key };
  for (let y = 0; y < h; y += step) {
    for (let x = 0; x < w; x += step) {
      const i = (y * w + x) * 4;
      if (data[i + 3] === 0) continue;
      const xy = xyOf(space, data[i], data[i + 1], data[i + 2]);
      pixels += 1;
      if (!xy) {
        skipped += 1;
        continue;
      }
      const bx = Math.round(xy[0] * 1024);
      const by = Math.round(xy[1] * 1024);
      const key = bx * 2048 + by;
      const hit = bins.get(key);
      // 存的是这一格第一次出现的**真实** xy，不是格子中心：
      // 用中心会把正好落在三角形顶点上的颜色挪到外面去（1/1024 的量化误差就够越界了）
      if (hit) hit.count += 1;
      else bins.set(key, { x: xy[0], y: xy[1], count: 1, r: data[i], g: data[i + 1], b: data[i + 2] });
    }
  }
  const points = [...bins.values()].sort((p, q) => q.count - p.count);
  return { points, pixels, skipped, step, space: space.key };
}

/**
 * 一份完整报告：三角形 + 采样点 + 覆盖比例 + 最超界的那一点。
 * @param {{space?:string, ref?:string, step?:number}} opts space = 图像自己的空间，ref = 用来判定的参考色域
 */
export function report(data, width, height, opts = {}) {
  const spaceKey = opts.space || "srgb";
  const refKey = opts.ref || "srgb";
  const s = sample(data, width, height, { space: spaceKey, step: opts.step });
  const tri = triangleOf(SPACES[refKey]);
  let inside = 0;
  let outside = 0;
  let worst = null;
  let worstAmount = 0;
  for (const p of s.points) {
    if (insideTriangle(tri, p.x, p.y)) inside += p.count;
    else {
      outside += p.count;
      const amount = outsideAmount(tri, p.x, p.y);
      if (amount > worstAmount) {
        worstAmount = amount;
        worst = p;
      }
    }
  }
  const total = inside + outside;
  return {
    space: spaceKey,
    ref: refKey,
    triangle: tri,
    points: s.points,
    pixels: s.pixels,
    skipped: s.skipped,
    step: s.step,
    total,
    inside,
    outside,
    coverage: total ? inside / total : 0,
    worst,
    worstAmount,
  };
}

/** 一句话结论 */
export function verdictOf(r) {
  if (!r.total) return "这张图里没有可用像素。";
  // 只有真的贴近 0/100% 时才去掉小数位，否则 0.5% 会被四舍五入成 0%
  const pct = (v) => `${(v * 100).toFixed(v >= 0.9995 || v <= 0.0005 ? 0 : 1)}%`;
  const refLabel = SPACES[r.ref]?.label || r.ref;
  const spaceLabel = SPACES[r.space]?.label || r.space;
  if (r.outside === 0) {
    return `按 ${spaceLabel} 解释，这张图的颜色**全在 ${refLabel} 里**：转成 ${refLabel} 不会丢任何颜色。`;
  }
  const head = `按 ${spaceLabel} 解释，**${pct(r.outside / r.total)}** 的取样点落在 ${refLabel} 外面。`;
  if (r.coverage >= 0.99) return `${head}只差一点点，转过去基本看不出差别。`;
  if (r.coverage >= 0.95) return `${head}转换后这些颜色会被压到边界上，深色饱和区能看出差别。`;
  return `${head}比例不小，转换是有损的 —— 要么接受，要么只在需要的地方转换。`;
}

/** 最超界那一点的描述 */
export function worstText(r) {
  if (!r.worst) return "没有超界的点。";
  const p = r.worst;
  return `最超界的一点：rgb(${p.r}, ${p.g}, ${p.b}) → xy(${p.x.toFixed(3)}, ${p.y.toFixed(3)})，出界 ${(r.worstAmount * 100).toFixed(1)}%。`;
}
