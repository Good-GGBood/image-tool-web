// 低多边形：把画面切成一片片三角形，每片填一个平均色。
//
// 跟已有的几个"把画面变形状"的滤镜不是一回事：
//   像素化是把整块压成一个方块（矩形网格、每格一色）；
//   半调网点是把明暗换成点的大小；
//   木刻版画是把明暗换成线与面。
// 这里换的是"面的形状"：三角形顶点被抖过，每片是一整块纯色，边界是斜的。
//
// 三条必须成立：
// 1. 顶点必须共享。每个格点只抖一次，相邻两个三角形用的是同一个顶点 ——
//    各三角形自己抖自己的话接缝处会撕开，露出底下的原图，看着像破网。
// 2. 抖动幅度不能超过格子的一半。超了顶点会跑到邻居那格去，三角形会翻面（法线方向反了），
//    这时候按包围盒填充会把整片涂错色。所以上限锁在 0.45 个格宽。
// 3. 每片取的是这一片里的平均色，不是中心点的色：中心点踩在一根线上，整片就变成那根线的色。
//
// 零 DOM 依赖，纯数组运算。

export const DEFAULT = { cell: 0, jitter: 40, edge: 0, seed: 11 };

/** 格子小于这个尺寸就不是风格化而是噪点了 */
export const MIN_CELL = 4;
export const MAX_CELL = 120;

/** 顶点抖动的硬上限（占格宽的比例）。见文件头第 2 条 */
const JITTER_CAP = 0.45;

export const PRESETS = [
  { key: "none", label: "不做", cell: 0, jitter: 40, edge: 0, seed: 11 },
  { key: "fine", label: "细腻", cell: 10, jitter: 35, edge: 0, seed: 11 },
  { key: "bold", label: "大块", cell: 28, jitter: 45, edge: 0, seed: 11 },
  { key: "glass", label: "彩色玻璃", cell: 20, jitter: 30, edge: 62, seed: 7 },
  { key: "mosaic", label: "碎瓷", cell: 7, jitter: 55, edge: 34, seed: 23 },
];

const clamp = (n, lo, hi) => (n < lo ? lo : n > hi ? hi : n);

function num(value, fallback) {
  if (value === null || value === undefined || value === "") return fallback;
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

export function normalize(opts) {
  const o = opts ?? {};
  return {
    cell: Math.round(clamp(num(o.cell, DEFAULT.cell), 0, MAX_CELL)),
    jitter: Math.round(clamp(num(o.jitter, DEFAULT.jitter), 0, 100)),
    edge: Math.round(clamp(num(o.edge, DEFAULT.edge), 0, 100)),
    seed: Math.round(clamp(num(o.seed, DEFAULT.seed), 0, 9999)),
  };
}

export function isIdentity(opts) {
  return normalize(opts).cell < MIN_CELL;
}

export function presetOf(key) {
  return PRESETS.find((p) => p.key === key) ?? null;
}

/** 整数哈希：同一个 (格子, 种子) 永远得到同一个数，导出与预览才一致 */
function hash2(x, y, seed) {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(seed + 1, 2246822519);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** 顶点坐标表：((cols+1) × (rows+1)) 个，格点共享 */
export function vertexGrid(cell, width, height, jitter, seed) {
  const cols = Math.max(1, Math.ceil(width / cell));
  const rows = Math.max(1, Math.ceil(height / cell));
  const xs = new Float32Array((cols + 1) * (rows + 1));
  const ys = new Float32Array((cols + 1) * (rows + 1));
  const amp = cell * JITTER_CAP * (clamp(jitter, 0, 100) / 100);
  // 最外一圈顶点钉在画面边界上（0 与 width/height，不是 width-1）：
  // 抖动是双向的，边上那一圈要是也被抖，往外抖的那一半会让最外一圈像素落在所有
  // 三角形之外，露出底下的原图 —— 看着就是画面上多了几道没被风格化的细缝。
  // 钉在 width / height 而不是 width-1，是因为轮廓内测拿像素中心 (px+0.5) 比，
  // 钉在 width-1 会把最右一列的像素中心（width-0.5）也留在外面。
  for (let j = 0; j <= rows; j += 1) {
    for (let i = 0; i <= cols; i += 1) {
      const k = j * (cols + 1) + i;
      const jx = (hash2(i, j, seed) - 0.5) * 2 * amp;
      const jy = (hash2(i + 97, j + 131, seed) - 0.5) * 2 * amp;
      xs[k] = i === 0 ? 0 : i === cols ? width : clamp(i * cell + jx, 0, width);
      ys[k] = j === 0 ? 0 : j === rows ? height : clamp(j * cell + jy, 0, height);
    }
  }
  return { cols, rows, xs, ys };
}

/** 这一片里的平均色：重心两票 + 三条边中点各一票，透明样本跳过 */
function triangleColor(src, width, height, ax, ay, bx, by, cx, cy) {
  const gx = (ax + bx + cx) / 3;
  const gy = (ay + by + cy) / 3;
  const pts = [
    [gx, gy, 2],
    [(ax + bx) / 2, (ay + by) / 2, 1],
    [(bx + cx) / 2, (by + cy) / 2, 1],
    [(cx + ax) / 2, (cy + ay) / 2, 1],
  ];
  let r = 0;
  let g = 0;
  let b = 0;
  let wsum = 0;
  for (const [x, y, w] of pts) {
    const sx = clamp(Math.round(x), 0, width - 1);
    const sy = clamp(Math.round(y), 0, height - 1);
    const o = ((sy * width) + sx) * 4;
    if (src[o + 3] === 0) continue;
    r += src[o] * w;
    g += src[o + 1] * w;
    b += src[o + 2] * w;
    wsum += w;
  }
  if (wsum === 0) return null;
  return [r / wsum, g / wsum, b / wsum];
}

/**
 * 把画面重画成一片片三角形。
 * @param {Uint8ClampedArray} data
 * @returns {{touched:boolean, triangles:number}}
 */
export function lowpoly(data, width, height, opts) {
  const o = normalize(opts);
  if (o.cell < MIN_CELL || width < 2 || height < 2) return { touched: false, triangles: 0 };

  const src = new Uint8ClampedArray(data);
  const { cols, rows, xs, ys } = vertexGrid(o.cell, width, height, o.jitter, o.seed);
  const edgePx = o.edge > 0 ? (o.edge / 100) * Math.max(1, o.cell * 0.14) : 0;
  let triangles = 0;
  let touched = false;

  const paint = (ax, ay, bx, by, cx, cy) => {
    const col = triangleColor(src, width, height, ax, ay, bx, by, cx, cy);
    if (!col) return; // 整片都在透明区，原样留着
    let x0 = Math.floor(Math.min(ax, bx, cx));
    let x1 = Math.ceil(Math.max(ax, bx, cx));
    let y0 = Math.floor(Math.min(ay, by, cy));
    let y1 = Math.ceil(Math.max(ay, by, cy));
    if (x0 < 0) x0 = 0;
    if (y0 < 0) y0 = 0;
    if (x1 > width - 1) x1 = width - 1;
    if (y1 > height - 1) y1 = height - 1;
    if (x1 < x0 || y1 < y0) return;
    const [cr, cg, cb] = col;
    // 三条边的长度，算点到边的距离时要用
    const lab = Math.hypot(bx - ax, by - ay) || 1;
    const lbc = Math.hypot(cx - bx, cy - by) || 1;
    const lca = Math.hypot(ax - cx, ay - cy) || 1;
    for (let py = y0; py <= y1; py += 1) {
      const fy = py + 0.5;
      for (let px = x0; px <= x1; px += 1) {
        const fx = px + 0.5;
        const w0 = (bx - ax) * (fy - ay) - (by - ay) * (fx - ax);
        const w1 = (cx - bx) * (fy - by) - (cy - by) * (fx - bx);
        const w2 = (ax - cx) * (fy - cy) - (ay - cy) * (fx - cx);
        const inside = (w0 >= 0 && w1 >= 0 && w2 >= 0) || (w0 <= 0 && w1 <= 0 && w2 <= 0);
        if (!inside) continue;
        let r = cr;
        let g = cg;
        let b = cb;
        if (edgePx > 0) {
          const d = Math.min(Math.abs(w0) / lab, Math.abs(w1) / lbc, Math.abs(w2) / lca);
          if (d < edgePx) {
            // 越靠边压得越黑：0.7 是最深的那一档，再深就成墨线了
            const k = 1 - (d / edgePx);
            const f = 1 - 0.7 * k;
            r *= f;
            g *= f;
            b *= f;
          }
        }
        const p = ((py * width) + px) * 4;
        data[p] = r;
        data[p + 1] = g;
        data[p + 2] = b;
        touched = true;
      }
    }
  };

  for (let j = 0; j < rows; j += 1) {
    for (let i = 0; i < cols; i += 1) {
      const k00 = j * (cols + 1) + i;
      const k10 = k00 + 1;
      const k01 = k00 + cols + 1;
      const k11 = k01 + 1;
      const ax = xs[k00];
      const ay = ys[k00];
      const bx = xs[k10];
      const by = ys[k10];
      const cx = xs[k01];
      const cy = ys[k01];
      const dx = xs[k11];
      const dy = ys[k11];
      // 沿短的那条对角线切：长对角线上切出来的三角形又细又长，平均色会被两边拉花
      const dAD = (ax - dx) ** 2 + (ay - dy) ** 2;
      const dBC = (bx - cx) ** 2 + (by - cy) ** 2;
      if (dAD <= dBC) {
        paint(ax, ay, bx, by, dx, dy);
        paint(ax, ay, dx, dy, cx, cy);
      } else {
        paint(ax, ay, bx, by, cx, cy);
        paint(bx, by, dx, dy, cx, cy);
      }
      triangles += 2;
    }
  }

  return { touched, triangles };
}
