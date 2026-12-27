// 网格变形：在一张 4×4 的节点网上拖点，画面跟着那一片弯过去。
//
// 和透视校正、液化的分工：
// - 透视校正动的是**四个角**，只能把梯形掰成矩形（单应变换，直线还是直线）；
// - 液化是**笔刷**，按住往一个方向推，作用范围是一块圆；
// - 这里是**一张完整的网**：16 个点各自可以挪，挪完中间自动补平，能把直的东西掰弯、
//   把平的东西鼓起来 —— 前两个都做不到「中间弯、两头不动」。
//
// 存的是节点位移（归一化坐标），不存位移场：预览按屏宽缩、导出按全分辨率，位移场是按
// 目标尺寸现算的，两边永远对齐。
// 零 DOM：只吃 ImageData 形状的对象。

/** 每轴切几格。4 格 = 5×5 = 25 个节点：正中那个点正好落在 0.5 上，能一把把中间顶起来。 */
export const SIZE = 4;

/** 节点数（每轴 SIZE+1 个） */
export const NODES = SIZE + 1;

/** 每个节点两个分量（dx, dy），所以数组长度 = NODES² × 2 */
export const POINTS = NODES * NODES * 2;

/** 单个节点最多挪多远（归一化，0.5 = 半幅） */
export const MAX_OFFSET = 0.5;

export const DEFAULT = { amount: 100, points: [] };

/**
 * 预设按「要掰成什么样」给，不按「动了哪几个点」给。
 * 每条都返回完整的 points 数组（POINTS 个数字），所以点完预设还能接着拖节点微调。
 */
export const PRESETS = [
  { key: "none", label: "不弯", amount: 100, points: [] },
  { key: "bend", label: "掰弯（弧形）", amount: 100, points: bendPoints(0.22) },
  { key: "arch", label: "上拱", amount: 100, points: archPoints(0.14) },
  { key: "bulge", label: "中间鼓起", amount: 100, points: bulgePoints(0.18) },
  { key: "wave", label: "波浪", amount: 100, points: wavePoints(0.1) },
  { key: "taper", label: "上窄下宽", amount: 100, points: taperPoints(0.16) },
];

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function num(v, fallback) {
  if (v === null || v === undefined || v === "") return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

/** 把网格节点写成「位移量」数组：grid[i][j] = [dx, dy]，越界/缺项补 0。 */
function pack(grid) {
  const out = new Array(POINTS).fill(0);
  for (let j = 0; j < NODES; j++) {
    for (let i = 0; i < NODES; i++) {
      const g = grid[j] && grid[j][i];
      if (!g) continue;
      const k = (j * NODES + i) * 2;
      out[k] = g[0];
      out[k + 1] = g[1];
    }
  }
  return out;
}

/** 掰弯：越靠上越往右，中间那列再加倍，形成一条两头不动、中间弯出去的弧。 */
function bendPoints(k) {
  const grid = [];
  for (let j = 0; j < NODES; j++) {
    const row = [];
    const t = j / SIZE; // 0 顶、1 底
    for (let i = 0; i < NODES; i++) {
      const s = 1 - Math.abs(i / SIZE - 0.5) * 2; // 中间 1、两边 0
      row.push([k * s * (1 - t), 0]);
    }
    grid.push(row);
  }
  return pack(grid);
}

/** 上拱：中间往上顶，两边不动。 */
function archPoints(k) {
  const grid = [];
  for (let j = 0; j < NODES; j++) {
    const row = [];
    for (let i = 0; i < NODES; i++) {
      const s = 1 - Math.abs(i / SIZE - 0.5) * 2;
      row.push([0, -k * s]);
    }
    grid.push(row);
  }
  return pack(grid);
}

/** 鼓起：中间那一圈往外推，中心和外框都不动 —— 像一个球从画面里顶出来。 */
function bulgePoints(k) {
  // 峰值落在 |u| = 0.25 上，两头与正中间都是 0，所以是「往外鼓」不是「整体放大」
  const bump = (t) => t * (1 - Math.abs(t) * 2);
  const grid = [];
  for (let j = 0; j < NODES; j++) {
    const row = [];
    const v = j / SIZE - 0.5;
    for (let i = 0; i < NODES; i++) {
      const u = i / SIZE - 0.5;
      row.push([bump(u) * k * 8, bump(v) * k * 8]);
    }
    grid.push(row);
  }
  return pack(grid);
}

/** 波浪：横着走正余弦，上下两条起伏反相。 */
function wavePoints(k) {
  const grid = [];
  for (let j = 0; j < NODES; j++) {
    const row = [];
    for (let i = 0; i < NODES; i++) {
      const s = Math.sin((i / SIZE) * Math.PI * 2);
      const sy = j === 0 ? -1 : j === SIZE ? 1 : 0;
      row.push([0, s * k * sy]);
    }
    grid.push(row);
  }
  return pack(grid);
}

/** 上窄下宽：顶上两点往中间收，底下两点往外放。 */
function taperPoints(k) {
  const grid = [];
  for (let j = 0; j < NODES; j++) {
    const row = [];
    const t = j / SIZE;
    for (let i = 0; i < NODES; i++) {
      const u = i / SIZE - 0.5;
      row.push([u * k * (1 - t) * 2, 0]);
    }
    grid.push(row);
  }
  return pack(grid);
}

export function normalize(opts = {}) {
  const o = opts ?? {};
  const raw = Array.isArray(o.points) ? o.points : [];
  const points = new Array(POINTS);
  for (let k = 0; k < POINTS; k++) {
    points[k] = clamp(num(raw[k], 0), -MAX_OFFSET, MAX_OFFSET);
  }
  return {
    amount: clamp(num(o.amount, DEFAULT.amount), 0, 100),
    points,
  };
}

export function isIdentity(opts) {
  const o = normalize(opts);
  if (o.amount <= 0.5) return true;
  for (let k = 0; k < POINTS; k++) {
    if (Math.abs(o.points[k]) > 0.002) return false;
  }
  return true;
}

export function presetOf(key) {
  const hit = PRESETS.find((p) => p.key === key);
  if (!hit) return { ...DEFAULT, points: new Array(POINTS).fill(0) };
  return normalize(hit);
}

/** 节点 (i,j) 的位移，越界索引按最近节点取。 */
export function nodeAt(points, i, j) {
  const ci = clamp(Math.round(i), 0, SIZE);
  const cj = clamp(Math.round(j), 0, SIZE);
  const k = (cj * NODES + ci) * 2;
  return { dx: points[k] ?? 0, dy: points[k + 1] ?? 0 };
}

/** 把节点 (i,j) 挪到 dx,dy（写回一份新数组，方便撤销）。 */
export function moveNode(opts, i, j, dx, dy) {
  const o = normalize(opts);
  const points = o.points.slice();
  const k = (clamp(Math.round(j), 0, SIZE) * NODES + clamp(Math.round(i), 0, SIZE)) * 2;
  points[k] = clamp(dx, -MAX_OFFSET, MAX_OFFSET);
  points[k + 1] = clamp(dy, -MAX_OFFSET, MAX_OFFSET);
  return { amount: o.amount, points };
}

export function resetNodes(opts) {
  const o = normalize(opts);
  return { amount: o.amount, points: new Array(POINTS).fill(0) };
}

function smoothstep(t) {
  return t * t * (3 - 2 * t);
}

/**
 * 归一化坐标 (u,v) 处的位移 —— 说的是**这块内容要挪到哪儿去**（正向位移）。
 * 采样时要用它的相反数（反向映射），见 meshWarp 里的注释。
 * 格内用 smoothstep 过渡而不是线性：线性插值会在格线上留下一道看得见的折痕
 * （拖中间那个点时，上下两条格线像被折了一下），smoothstep 让位移在格线处一阶连续。
 */
export function offsetAt(opts, u, v) {
  const o = normalize(opts);
  const k = o.amount / 100;
  const fx = clamp(u, 0, 1) * SIZE;
  const fy = clamp(v, 0, 1) * SIZE;
  const i = clamp(Math.floor(fx), 0, SIZE - 1);
  const j = clamp(Math.floor(fy), 0, SIZE - 1);
  const tx = smoothstep(clamp(fx - i, 0, 1));
  const ty = smoothstep(clamp(fy - j, 0, 1));
  const p = o.points;
  const a = nodeAt(p, i, j);
  const b = nodeAt(p, i + 1, j);
  const c = nodeAt(p, i, j + 1);
  const d = nodeAt(p, i + 1, j + 1);
  const w00 = (1 - tx) * (1 - ty);
  const w10 = tx * (1 - ty);
  const w01 = (1 - tx) * ty;
  const w11 = tx * ty;
  return {
    dx: (a.dx * w00 + b.dx * w10 + c.dx * w01 + d.dx * w11) * k,
    dy: (a.dy * w00 + b.dy * w10 + c.dy * w01 + d.dy * w11) * k,
  };
}

/** 双线性取样，边缘夹取。 */
function samplePixel(data, w, h, fx, fy, out) {
  const x0 = clamp(Math.floor(fx), 0, w - 1);
  const y0 = clamp(Math.floor(fy), 0, h - 1);
  const x1 = clamp(x0 + 1, 0, w - 1);
  const y1 = clamp(y0 + 1, 0, h - 1);
  const tx = clamp(fx - x0, 0, 1);
  const ty = clamp(fy - y0, 0, 1);
  const i00 = (y0 * w + x0) * 4;
  const i10 = (y0 * w + x1) * 4;
  const i01 = (y1 * w + x0) * 4;
  const i11 = (y1 * w + x1) * 4;
  const w00 = (1 - tx) * (1 - ty);
  const w10 = tx * (1 - ty);
  const w01 = (1 - tx) * ty;
  const w11 = tx * ty;
  for (let c = 0; c < 4; c++) {
    out[c] =
      data[i00 + c] * w00 + data[i10 + c] * w10 + data[i01 + c] * w01 + data[i11 + c] * w11;
  }
}

/**
 * 按位移场重采样。
 *
 * 反向映射：`offsetAt` 说的是「源图这块内容要挪到输出图的哪儿」，所以输出像素 (x,y)
 * 该去源图的 `x − dx` 处取 —— 取 `x + dx` 会让拖动的方向和画面动的方向相反
 * （往右拖，画面往左跑），第一版就是这么翻的。
 *
 * 采样点越界按边缘夹取，不补透明 —— 变形不该在画面边上撕出一圈空洞
 * （跟液化同一个取舍；真要在外面留白，用「留白填充」把画布先撑开）。
 */
export function meshWarp(data, width, height, opts) {
  const o = normalize(opts);
  if (width <= 0 || height <= 0 || data.length < width * height * 4) {
    return { touched: 0, maxShift: 0, identity: true };
  }
  if (isIdentity(o)) return { touched: 0, maxShift: 0, identity: true };

  const src = data.slice();
  const tmp = new Float64Array(4);
  const w = width;
  const h = height;
  let touched = 0;
  let maxShift = 0;

  for (let y = 0; y < h; y++) {
    const v = (y + 0.5) / h;
    for (let x = 0; x < w; x++) {
      const u = (x + 0.5) / w;
      const off = offsetAt(o, u, v);
      const mag = Math.max(Math.abs(off.dx) * w, Math.abs(off.dy) * h);
      const i = (y * w + x) * 4;
      if (mag < 0.02) continue;
      if (mag > maxShift) maxShift = mag;
      samplePixel(src, w, h, x - off.dx * w, y - off.dy * h, tmp);
      data[i] = tmp[0];
      data[i + 1] = tmp[1];
      data[i + 2] = tmp[2];
      data[i + 3] = tmp[3];
      touched += 1;
    }
  }
  return { touched, maxShift, identity: false };
}
