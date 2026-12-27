/**
 * 拼图 —— 把画面切成一块块拼图：每块有凸头（tab）和凹槽（slot），块与块之间有锯缝，
 * 可以整体炸开、每块自己歪一点，边缘带一道卡纸的厚度。
 *
 * 来源：搬自 GitHub 上的 [`ygongdev/jigsaw-canvas`](https://github.com/ygongdev/jigsaw-canvas)（**MIT**），
 * 三样东西原样搬了：
 *
 *   - `dist/core/edges.js`：每块的四条边取 `STRAIGHT / TAB / SLOT`，**邻块拿互补的那一种**
 *     （`oppositeEdge`），最外圈一律直边。
 *   - `dist/renderers/curves.js`：凸头和凹槽各是 6 段三次贝塞尔，归一化到「沿边 0–100、垂直 ±20」。
 *     凹槽的曲线就是凸头的 y 取反 —— 所以两块拼在一起时边界**严丝合缝**（差值为 0），
 *     锯缝是后面描出来的宽度，不是几何上本来就有的空隙。
 *   - `dist/core/layout.js`：凸头伸出去多少 = `highPeak(20) × 边长/100`，也就是**边长的 20%**。
 *     长边配大凸头、短边配小凸头，块才不会看着头重脚轻。
 *
 * 那边是给 Canvas 画矢量用的，这里翻成逐像素：先把每块的轮廓摊平成多边形，扫描线填进
 * 「这块归谁」的归属图，再沿轮廓描一圈锯缝，最后按每块自己的位移/旋转/明暗去采样源图。
 *
 * 判据：
 *
 *   1. **凸凹互补**：一条内边在两边各出现一次，一边是凸头、另一边是凹槽，曲线逐点重合。
 *      对不上就会在缝里露出背景，一眼假。
 *   2. 最外圈是直边，不往外伸凸头 —— 拼图的外框是齐的。
 *   3. 凸头大小按边长折算（20%），跟块数、跟分辨率都无关。
 *   4. 每块的位移/旋转/明暗都由 `(seed, 行, 列)` 定死：同一组参数永远长出同一副拼图，
 *      换 seed 才是另一副。
 *   5. 炸开之后空出来的地方是底（纸/深色/透明），不是把画面拉过去补 —— 拼图本来就是分开的。
 *
 * 排序：排在水波纹、径向变形这些「重采样」之后、锐化之前 —— 它同样要把像素挪位置，
 * 挪完的边缘也要靠后面的锐化补回来。
 */

export const MIN_COLS = 2;
export const MAX_COLS = 12;
export const MIN_GAP = 0;
export const MAX_GAP = 100;
export const MIN_EXPLODE = 0;
export const MAX_EXPLODE = 100;
export const MIN_TILT = 0;
export const MAX_TILT = 100;
export const MIN_SHADE = 0;
export const MAX_SHADE = 100;
export const MIN_BEVEL = 0;
export const MAX_BEVEL = 100;

/** 底板：纸白 / 深色 / 透明。 */
export const KINDS = [
  ["light", "纸底"],
  ["dark", "深底"],
  ["none", "透明缝"],
];

export const PRESETS = [
  { key: "classic", label: "标准拼图", amount: 100, cols: 5, gap: 30, explode: 0, tilt: 0, shade: 18, bevel: 55 },
  { key: "scattered", label: "散在桌上", amount: 100, cols: 5, gap: 26, explode: 55, tilt: 70, shade: 30, bevel: 55 },
  { key: "fine", label: "细密", amount: 100, cols: 10, gap: 22, explode: 0, tilt: 0, shade: 14, bevel: 45 },
  { key: "loose", label: "拆开了", amount: 100, cols: 4, gap: 45, explode: 100, tilt: 100, shade: 40, bevel: 60 },
];

export const DEFAULT = {
  amount: 0,
  cols: 5,
  gap: 30,
  explode: 0,
  tilt: 0,
  shade: 18,
  bevel: 55,
  paper: "light",
  seed: 11,
};

const STRAIGHT = 0;
const TAB = 1;
const SLOT = -1;

/** 凸头的 6 段三次贝塞尔，归一化坐标：沿边 0–100，垂直 ±20（+20 是凸出去的那一侧）。 */
const TAB_CURVE = [
  [0, 0, 35, -15, 37, -5],
  [37, -5, 40, 0, 38, 5],
  [38, 5, 20, 20, 50, 20],
  [50, 20, 80, 20, 62, 5],
  [62, 5, 60, 0, 63, -5],
  [63, -5, 65, -15, 100, 0],
];

/** 凹槽 = 凸头的垂直坐标取反，这样两块拼上去严丝合缝。 */
const SLOT_CURVE = TAB_CURVE.map(([a, b, c, d, e, f]) => [a, -b, c, -d, e, -f]);

const PAPER_LIGHT = [244, 240, 232];
const PAPER_DARK = [30, 30, 34];
const RIM_LIGHT = 1.16;
const RIM_DARK = 0.84;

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
    cols: int(o.cols, DEFAULT.cols, MIN_COLS, MAX_COLS),
    gap: int(o.gap, DEFAULT.gap, MIN_GAP, MAX_GAP),
    explode: int(o.explode, DEFAULT.explode, MIN_EXPLODE, MAX_EXPLODE),
    tilt: int(o.tilt, DEFAULT.tilt, MIN_TILT, MAX_TILT),
    shade: int(o.shade, DEFAULT.shade, MIN_SHADE, MAX_SHADE),
    bevel: int(o.bevel, DEFAULT.bevel, MIN_BEVEL, MAX_BEVEL),
    paper: KINDS.some(([k]) => k === o.paper) ? o.paper : DEFAULT.paper,
    seed: int(o.seed, DEFAULT.seed, 0, 99999),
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
  return Number(o.amount ?? 0) <= 0.5;
}

/** 切几行几列：列数给定，行数按画面比例折算（块尽量接近正方形）。 */
export function gridOf(width, height, cols) {
  const c = int(cols, DEFAULT.cols, MIN_COLS, MAX_COLS);
  if (!(width > 0) || !(height > 0)) return { cols: c, rows: c };
  const rows = clamp(Math.round((c * height) / width), MIN_COLS, MAX_COLS * 2);
  return { cols: c, rows };
}

/** 锯缝有多宽（像素）：按块短边的百分比。 */
export function gapPx(gap, amount, pieceW, pieceH) {
  const k = clamp(amount, 0, 100) / 100;
  const base = Math.max(1, Math.min(pieceW, pieceH));
  return Math.round((clamp(gap, MIN_GAP, MAX_GAP) / 100) * 0.1 * base * k * 100) / 100;
}

function hash3(a, b, seed) {
  let h = Math.imul(a | 0, 668265263) ^ Math.imul(b | 0, 374761393) ^ Math.imul(seed | 0, 1442695041);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** 一段三次贝塞尔的点（t = 1/steps … 1），p0 是上一段的终点。归一化坐标。 */
function bezierPoints(px, py, seg, steps) {
  const pts = [];
  for (let i = 1; i <= steps; i += 1) {
    const t = i / steps;
    const u = 1 - t;
    const b0 = u * u * u;
    const b1 = 3 * u * u * t;
    const b2 = 3 * u * t * t;
    const b3 = t * t * t;
    pts.push(b0 * px + b1 * seg[0] + b2 * seg[2] + b3 * seg[4], b0 * py + b1 * seg[1] + b2 * seg[3] + b3 * seg[5]);
  }
  return pts;
}

/**
 * 一条边摊平成点序列（不含起点、含终点）。
 * 归一化坐标 (u, v)：u 沿边走 0–100，v 垂直 ±20；映射到世界就是 起点 + 沿边方向×u×s + 外法线×v×s。
 * s = 边长/100，所以凸头伸出去正好是边长的 20%。
 */
function edgePoints(x0, y0, dx, dy, nx, ny, len, shape, steps) {
  if (shape === STRAIGHT) return [x0 + dx * len, y0 + dy * len];
  const curve = shape === TAB ? TAB_CURVE : SLOT_CURVE;
  const s = len / 100;
  const out = [];
  let ux = 0;
  let uy = 0;
  for (const seg of curve) {
    const pts = bezierPoints(ux, uy, seg, steps);
    for (let i = 0; i < pts.length; i += 2) {
      out.push(x0 + dx * pts[i] * s + nx * pts[i + 1] * s, y0 + dy * pts[i] * s + ny * pts[i + 1] * s);
    }
    ux = seg[4];
    uy = seg[5];
  }
  return out;
}

/**
 * 算出整副拼图的几何：每块的轮廓多边形、外法线、位移与转角。不碰像素，纯几何。
 * 测试直接拿它对「凸凹互补」，面板也拿它显示块数。
 *
 * @returns {{rows:number, cols:number, pieceW:number, pieceH:number, gap:number, rimW:number,
 *            pieces:Array<{row:number, col:number, poly:Float64Array, normals:Float64Array, ranges:object,
 *                          cx:number, cy:number, cos:number, sin:number, ox:number, oy:number, shade:number}>}}
 */
export function layout(width, height, opts) {
  const o = normalize(opts);
  const k = o.amount / 100;
  const { cols, rows } = gridOf(width, height, o.cols);
  const pw = width / cols;
  const ph = height / rows;
  const shortPiece = Math.min(pw, ph);
  const gap = gapPx(o.gap, o.amount, pw, ph);
  const rimW = (o.bevel / 100) * 3 * k;
  const explodePx = (o.explode / 100) * 0.35 * shortPiece * k;
  const tiltRad = ((o.tilt / 100) * 12 * k * Math.PI) / 180;
  const shadeK = (o.shade / 100) * 0.12 * k;

  // 1. 每块的四条边取凸/凹/直 —— 邻块拿互补的那一种
  const shapes = new Array(rows * cols);
  for (let r = 0; r < rows; r += 1) {
    for (let c = 0; c < cols; c += 1) {
      const top = r === 0 ? STRAIGHT : -shapes[(r - 1) * cols + c].BOTTOM;
      const left = c === 0 ? STRAIGHT : -shapes[r * cols + c - 1].RIGHT;
      const right = c === cols - 1 ? STRAIGHT : hash3(r, c, o.seed) < 0.5 ? TAB : SLOT;
      const bottom = r === rows - 1 ? STRAIGHT : hash3(r + 977, c + 131, o.seed) < 0.5 ? TAB : SLOT;
      shapes[r * cols + c] = { TOP: top, RIGHT: right, BOTTOM: bottom, LEFT: left };
    }
  }

  // 2. 每块摊成多边形，顺带记下每条边往外的那一侧（倒角用）
  const pieces = [];
  const steps = 5;
  for (let r = 0; r < rows; r += 1) {
    for (let c = 0; c < cols; c += 1) {
      const x0 = c * pw;
      const y0 = r * ph;
      const x1 = x0 + pw;
      const y1 = y0 + ph;
      const sh = shapes[r * cols + c];
      const ccx = (x0 + x1) / 2;
      const ccy = (y0 + y1) / 2;
      const poly = [];
      const normals = [];
      const edges = [
        [x0, y0, 1, 0, 0, -1, pw, sh.TOP],
        [x1, y0, 0, 1, 1, 0, ph, sh.RIGHT],
        [x1, y1, -1, 0, 0, 1, pw, sh.BOTTOM],
        [x0, y1, 0, -1, -1, 0, ph, sh.LEFT],
      ];
      const ranges = {};
      const names = ["TOP", "RIGHT", "BOTTOM", "LEFT"];
      for (let e = 0; e < edges.length; e += 1) {
        const [ex, ey, dx, dy, nx, ny, len, shape] = edges[e];
        const from = poly.length / 2;
        const pts = edgePoints(ex, ey, dx, dy, nx, ny, len, shape, steps);
        for (let i = 0; i < pts.length; i += 2) {
          poly.push(pts[i], pts[i + 1]);
          normals.push(nx, ny);
        }
        ranges[names[e]] = [from, poly.length / 2];
      }
      // 每块自己的位移、转角、明暗：全由 (seed, 行, 列) 定死，同一组参数永远同一副
      const h1 = hash3(r * 31 + 7, c * 17 + 3, o.seed);
      const h2 = hash3(c * 53 + 11, r * 29 + 5, o.seed);
      const h3 = hash3(r + 401, c + 907, o.seed);
      const dirX = ccx - width / 2;
      const dirY = ccy - height / 2;
      const dirLen = Math.hypot(dirX, dirY) || 1;
      const jitter = explodePx * 0.35;
      const ox = (dirX / dirLen) * explodePx + (h1 - 0.5) * 2 * jitter;
      const oy = (dirY / dirLen) * explodePx + (h2 - 0.5) * 2 * jitter;
      const theta = (h3 - 0.5) * 2 * tiltRad;
      const shade = 1 + (h1 - 0.5) * 2 * shadeK;

      const cos = Math.cos(theta);
      const sin = Math.sin(theta);
      const moved = new Float64Array(poly.length);
      const movedN = new Float64Array(poly.length);
      for (let i = 0; i < poly.length; i += 2) {
        const px = poly[i] - ccx;
        const py = poly[i + 1] - ccy;
        moved[i] = ccx + px * cos - py * sin + ox;
        moved[i + 1] = ccy + px * sin + py * cos + oy;
        const nx0 = normals[i];
        const ny0 = normals[i + 1];
        movedN[i] = nx0 * cos - ny0 * sin;
        movedN[i + 1] = nx0 * sin + ny0 * cos;
      }
      pieces.push({ row: r, col: c, poly: moved, normals: movedN, ranges, cx: ccx + ox, cy: ccy + oy, cos, sin, ox, oy, shade });
    }
  }

  return { rows, cols, pieceW: pw, pieceH: ph, gap, rimW, pieces };
}

let OWNER = new Int32Array(0);
let CUT = new Uint8Array(0);
let RIM = new Int8Array(0);
let SRC = new Uint8ClampedArray(0);

/**
 * 切一副拼图。
 * @returns {{touched:number, pieces:number, rows:number, cols:number, gap:number, covered:number}}
 */
export function jigsaw(data, width, height, opts) {
  const o = normalize(opts);
  const out = { touched: 0, pieces: 0, rows: 0, cols: 0, gap: 0, covered: 0 };
  if (width <= 0 || height <= 0 || !data || data.length < width * height * 4) return out;
  if (isIdentity(o)) return out;

  const k = o.amount / 100;

  const n = width * height;
  if (OWNER.length !== n) {
    OWNER = new Int32Array(n);
    CUT = new Uint8Array(n);
    RIM = new Int8Array(n);
  }
  OWNER.fill(-1);
  CUT.fill(0);
  RIM.fill(0);
  if (SRC.length !== data.length) SRC = new Uint8ClampedArray(data.length);
  SRC.set(data);

  const lay = layout(width, height, o);
  const pieces = lay.pieces;
  const rows = lay.rows;
  const cols = lay.cols;
  const gap = lay.gap;
  const half = gap / 2;
  const rimW = lay.rimW;

  // 3. 扫描线填归属图
  for (let p = 0; p < pieces.length; p += 1) {
    const poly = pieces[p].poly;
    const count = poly.length / 2;
    let minY = Infinity;
    let maxY = -Infinity;
    let minX = Infinity;
    let maxX = -Infinity;
    for (let i = 0; i < count; i += 1) {
      const x = poly[i * 2];
      const y = poly[i * 2 + 1];
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
    }
    const ys = Math.max(0, Math.floor(minY));
    const ye = Math.min(height - 1, Math.ceil(maxY));
    const xs = Math.max(0, Math.floor(minX));
    const xe = Math.min(width - 1, Math.ceil(maxX));
    if (ys > ye || xs > xe) continue;
    const xsArr = [];
    for (let y = ys; y <= ye; y += 1) {
      const sy = y + 0.5;
      xsArr.length = 0;
      for (let i = 0; i < count; i += 1) {
        const ax = poly[i * 2];
        const ay = poly[i * 2 + 1];
        const bx = poly[((i + 1) % count) * 2];
        const by = poly[((i + 1) % count) * 2 + 1];
        if (ay === by) continue;
        if (sy < Math.min(ay, by) || sy >= Math.max(ay, by)) continue;
        xsArr.push(ax + ((sy - ay) / (by - ay)) * (bx - ax));
      }
      if (xsArr.length < 2) continue;
      xsArr.sort((a, b) => a - b);
      for (let i = 0; i + 1 < xsArr.length; i += 2) {
        const a = Math.max(xs, Math.ceil(xsArr[i] - 0.5));
        const b = Math.min(xe, Math.floor(xsArr[i + 1] - 0.5));
        for (let x = a; x <= b; x += 1) OWNER[y * width + x] = p;
      }
    }
  }

  // 3.5 补针孔：相邻两块的边界点集是重合的，但扫描线在斜边上偶尔会把某个像素中心判给谁都不算，
  // 留下一根 1 像素的虚线。缝宽为 0 时那根虚线就成了「没切开的拼图上有一道白缝」，所以补一遍：
  // 没归属的像素，认它右边/下边/左边/上边的邻居。
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const idx = y * width + x;
      if (OWNER[idx] >= 0) continue;
      const right = x + 1 < width ? OWNER[idx + 1] : -1;
      const down = y + 1 < height ? OWNER[idx + width] : -1;
      const left = x > 0 ? OWNER[idx - 1] : -1;
      const up = y > 0 ? OWNER[idx - width] : -1;
      const take = right >= 0 ? right : down >= 0 ? down : left >= 0 ? left : up;
      if (take >= 0) OWNER[idx] = take;
    }
  }

  // 4. 沿轮廓描锯缝 + 倒角圈（只在块内那侧留倒角）
  if (gap > 0 || rimW > 0) {
    const strokeR = half + Math.max(0, rimW);
    const stepLen = Math.max(0.6, strokeR * 0.5);
    for (let p = 0; p < pieces.length; p += 1) {
      const poly = pieces[p].poly;
      const normals = pieces[p].normals;
      const count = poly.length / 2;
      for (let i = 0; i < count; i += 1) {
        const ax = poly[i * 2];
        const ay = poly[i * 2 + 1];
        const bx = poly[((i + 1) % count) * 2];
        const by = poly[((i + 1) % count) * 2 + 1];
        const nx = normals[i * 2];
        const ny = normals[i * 2 + 1];
        const len = Math.hypot(bx - ax, by - ay);
        const stepsN = Math.max(1, Math.ceil(len / stepLen));
        for (let s = 0; s < stepsN; s += 1) {
          const t = s / stepsN;
          const px = ax + (bx - ax) * t;
          const py = ay + (by - ay) * t;
          const x0 = Math.max(0, Math.floor(px - strokeR));
          const x1 = Math.min(width - 1, Math.ceil(px + strokeR));
          const y0 = Math.max(0, Math.floor(py - strokeR));
          const y1 = Math.min(height - 1, Math.ceil(py + strokeR));
          // 光从左上来：朝光的那侧描亮，背光那侧描暗
          const lit = nx * -0.7071 + ny * -0.7071 > 0 ? 1 : -1;
          for (let y = y0; y <= y1; y += 1) {
            for (let x = x0; x <= x1; x += 1) {
              const dx = x + 0.5 - px;
              const dy = y + 0.5 - py;
              const d = Math.sqrt(dx * dx + dy * dy);
              const idx = y * width + x;
              if (d <= half) {
                CUT[idx] = 1;
              } else if (d <= half + rimW && OWNER[idx] === p) {
                // 倒角只描自己这一侧的像素：缝两边各有一条自己的边，
                // 谁也别去写对方那侧，否则后画的块会把邻居的倒角盖掉
                RIM[idx] = lit;
              }
            }
          }
        }
      }
    }
  }

  // 5. 合成
  const base = o.paper === "dark" ? PAPER_DARK : PAPER_LIGHT;
  const transparent = o.paper === "none";
  const rimAmt = (o.bevel / 100) * k;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const idx = y * width + x;
      const j = idx * 4;
      if (data[j + 3] === 0) continue;
      const p = OWNER[idx];
      if (p < 0 || CUT[idx]) {
        // 缝里和炸开后空出来的地方：补底
        if (transparent) {
          data[j] = 0;
          data[j + 1] = 0;
          data[j + 2] = 0;
          data[j + 3] = 0;
        } else {
          data[j] += (base[0] - data[j]) * k;
          data[j + 1] += (base[1] - data[j + 1]) * k;
          data[j + 2] += (base[2] - data[j + 2]) * k;
        }
        out.touched += 1;
        continue;
      }
      // 这块自己的位移/转角 → 反着算源坐标
      const pc = pieces[p];
      const px = x + 0.5 - pc.cx;
      const py = y + 0.5 - pc.cy;
      const sx = pc.cx + px * pc.cos + py * pc.sin - pc.ox;
      const sy = pc.cy - px * pc.sin + py * pc.cos - pc.oy;
      const fx = sx - 0.5;
      const fy = sy - 0.5;
      const xa = clamp(Math.floor(fx), 0, width - 1);
      const ya = clamp(Math.floor(fy), 0, height - 1);
      const xb = clamp(xa + 1, 0, width - 1);
      const yb = clamp(ya + 1, 0, height - 1);
      const tx = clamp(fx - xa, 0, 1);
      const ty = clamp(fy - ya, 0, 1);
      const i00 = (ya * width + xa) * 4;
      const i10 = (ya * width + xb) * 4;
      const i01 = (yb * width + xa) * 4;
      const i11 = (yb * width + xb) * 4;
      const w00 = (1 - tx) * (1 - ty);
      const w10 = tx * (1 - ty);
      const w01 = (1 - tx) * ty;
      const w11 = tx * ty;
      const rim = RIM[idx];
      const rimF = rim === 0 ? 1 : 1 + (rim > 0 ? RIM_LIGHT - 1 : RIM_DARK - 1) * rimAmt;
      const f = pc.shade * rimF;
      for (let ch = 0; ch < 3; ch += 1) {
        const v = (SRC[i00 + ch] * w00 + SRC[i10 + ch] * w10 + SRC[i01 + ch] * w01 + SRC[i11 + ch] * w11) * f;
        data[j + ch] = v < 0 ? 0 : v > 255 ? 255 : v;
      }
      out.covered += 1;
      out.touched += 1;
    }
  }

  out.pieces = pieces.length;
  out.rows = rows;
  out.cols = cols;
  out.gap = gap;
  return out;
}
