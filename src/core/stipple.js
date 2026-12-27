/**
 * 点彩 —— 用一堆墨点画一张画：暗的地方点多、点大，亮的地方点稀、点小。
 *
 * 来源：撒点的算法搬自 GitHub 上的 [`kchapelier/poisson-disk-sampling`](https://github.com/kchapelier/poisson-disk-sampling)
 * （**MIT**，作者 Kevin Chapelier），`src/implementations/variable-density.js` 那份「变半径」实现。
 * 原文件里这三件事是核心，一样没改：
 *
 *   - `cellSize = maxDistance / √2`：格子边长取最大间距的 1/√2，这样任意两点的距离检查
 *     只需要看周围 5×5 格（`neighbourhood.js` 里把 4 个角格滤掉，剩 21 格）。
 *   - 候选点从「活动点」的环上取：`angle` 随机，`newPoint = p + dir × r(v)`。
 *   - 拒绝规则：候选点和已有点的密度值取 `min`（`bias` 默认 0），
 *     距离小于 `r(min(v1, v2))` 就丢掉 —— 也就是**任意两点至少相隔两者中较大的那个半径**。
 *
 * 自己接的部分是「半径从哪儿来」：原库让人传一个 `distanceFunction` 返回 0–1，
 * 这里把画面亮度喂进去 —— 亮的地方返回大值（点稀），暗的地方返回小值（点密）。
 *
 * 判据：
 *
 *   1. **点不会扎堆**：任意两点距离 ≥ 两者半径的较大者。这是 Poisson-disk 的硬保证，
 *      也是它和「随机撒点」的唯一区别 —— 纯随机撒点会结块，一眼就是噪点。
 *   2. **点不会漏空**：活动点表空了才停，所以整幅都被覆盖到，不会有大片空白。
 *   3. 暗处点多、点大；亮处点稀、点小 —— 疏密和大小两个通道一起表达明暗。
 *   4. 同一组参数 + 同一个 seed 永远是同一幅：点的位置一个不差。
 *   5. 点只画在画面里，画外不撒（`0 ≤ x < w`）。
 *
 * 排序：排在锐化之前、所有调色之后 —— 它把画面整个换成一堆点，换完再锐化没意义，
 * 所以它在锐化之后更靠后的位置；但因为它要读原图的亮度，得在降噪/调色之后。
 */

export const MIN_SIZE = 2;
export const MAX_SIZE = 20;
export const MIN_TONE = 0;
export const MAX_TONE = 100;
export const MIN_DOT = 30;
export const MAX_DOT = 180;

export const INKS = [
  ["mono", "单色墨"],
  ["color", "彩色墨"],
];

export const PAPERS = [
  ["light", "白纸"],
  ["dark", "黑纸"],
  ["none", "透明底"],
];

export const PRESETS = [
  { key: "pen", label: "钢笔墨点", amount: 100, size: 6, tone: 100, ink: "mono", paper: "light", dot: 100 },
  { key: "news", label: "报纸点画", amount: 100, size: 5, tone: 70, ink: "mono", paper: "light", dot: 110 },
  { key: "chalk", label: "白点黑纸", amount: 100, size: 6, tone: 100, ink: "mono", paper: "dark", dot: 100 },
  { key: "seurat", label: "彩色点彩", amount: 100, size: 7, tone: 60, ink: "color", paper: "light", dot: 120 },
];

export const DEFAULT = {
  amount: 0,
  size: 6,
  tone: 100,
  ink: "mono",
  paper: "light",
  dot: 100,
  seed: 11,
};

const INK_LIGHT = [26, 26, 30];
const INK_DARK = [236, 236, 232];
const PAPER_LIGHT = [250, 250, 247];
const PAPER_DARK = [22, 22, 25];

/** 最稀的地方比最密的地方稀多少倍。原库默认 maxDistance = 2 × minDistance。 */
const SPREAD = 2;

/**
 * 点数的上限。原库不管这个 —— 它不知道调用方要在一帧里同步跑完。
 * 这里必须有个顶：点径拉小以后点数按平方涨，1200×900 能到十万，
 * 光撒点就要好几秒，工作台里滑杆一拖就卡住。四万个点已经比任何真实点彩画都密了。
 */
const MAX_DOTS = 40000;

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
    size: int(o.size, DEFAULT.size, MIN_SIZE, MAX_SIZE),
    tone: int(o.tone, DEFAULT.tone, MIN_TONE, MAX_TONE),
    ink: INKS.some(([k]) => k === o.ink) ? o.ink : DEFAULT.ink,
    paper: PAPERS.some(([k]) => k === o.paper) ? o.paper : DEFAULT.paper,
    dot: int(o.dot, DEFAULT.dot, MIN_DOT, MAX_DOT),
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

/** 最密处的点间距（像素）：按短边折算，跟分辨率无关。 */
export function minDistanceOf(size, width, height) {
  const short = Math.max(1, Math.min(width, height));
  const s = int(size, DEFAULT.size, MIN_SIZE, MAX_SIZE);
  return Math.max(1.2, (short * s) / 1000);
}

/**
 * 亮度 → 间距。亮的地方间距大（点稀），暗的地方间距小（点密）。
 * tone 是「明暗参与多少」：0 就是整幅一样密。
 */
export function distanceFor(lum, tone, minDist) {
  const maxDist = minDist * SPREAD;
  const t = clamp(tone, MIN_TONE, MAX_TONE) / 100;
  const v = 0.5 + (clamp(lum, 0, 255) / 255 - 0.5) * t;
  return minDist + (maxDist - minDist) * v;
}

function mulberry(seed) {
  let a = (seed | 0) + 0x6d2b79f5;
  return function next() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

let LUM = new Uint8Array(0);
let SRC = new Uint8ClampedArray(0);
let WROTE = new Uint8Array(0);

/**
 * 只撒点，不画。测试直接拿它验「任意两点至少相隔两者中较大的那个半径」。
 *
 * @param lum 亮度图（Uint8Array，长度 width×height）；不给就按中灰均匀撒。
 * @returns {{points:Float64Array, count:number, minDist:number, maxDist:number, capped:boolean}}
 *          points 是 [x, y, r] 三连，长度 = count × 3。
 */
export function samplePoints(width, height, opts, lum) {
  const o = normalize(opts);
  const empty = { points: new Float64Array(0), count: 0, minDist: 0, maxDist: 0, capped: false };
  if (width <= 0 || height <= 0) return empty;

  const n = width * height;
  const minDist = minDistanceOf(o.size, width, height);
  const maxDist = minDist * SPREAD;
  const cell = maxDist / Math.SQRT2;
  const gcols = Math.max(1, Math.ceil(width / cell));
  const grows = Math.max(1, Math.ceil(height / cell));
  const grid = new Array(gcols * grows);
  for (let i = 0; i < grid.length; i += 1) grid[i] = null;

  const px = [];
  const py = [];
  const pr = [];
  const rand = mulberry(o.seed);

  const hasLum = lum && lum.length >= n;
  const distAt = (x, y) => {
    const ix = x < 0 ? 0 : x >= width ? width - 1 : x | 0;
    const iy = y < 0 ? 0 : y >= height ? height - 1 : y | 0;
    return distanceFor(hasLum ? lum[iy * width + ix] : 128, o.tone, minDist);
  };

  const fits = (x, y, r) => {
    const cx = (x / cell) | 0;
    const cy = (y / cell) | 0;
    for (let gy = cy - 2; gy <= cy + 2; gy += 1) {
      if (gy < 0 || gy >= grows) continue;
      for (let gx = cx - 2; gx <= cx + 2; gx += 1) {
        if (gx < 0 || gx >= gcols) continue;
        // 四个角格离得太远，原库的 neighbourhood 也把它们滤掉了
        if ((gx - cx === 2 || gx - cx === -2) && (gy - cy === 2 || gy - cy === -2)) continue;
        const bucket = grid[gy * gcols + gx];
        if (!bucket) continue;
        for (let b = 0; b < bucket.length; b += 1) {
          const idx = bucket[b];
          const dx = px[idx] - x;
          const dy = py[idx] - y;
          // 原库 bias=0：两个点的密度值取 min，也就是按较小的那个半径判
          const need = r < pr[idx] ? r : pr[idx];
          if (dx * dx + dy * dy < need * need) return false;
        }
      }
    }
    return true;
  };

  const push = (x, y, r) => {
    const idx = px.length;
    px.push(x);
    py.push(y);
    pr.push(r);
    const key = ((y / cell) | 0) * gcols + ((x / cell) | 0);
    if (!grid[key]) grid[key] = [];
    grid[key].push(idx);
  };

  const startX = width * (0.2 + rand() * 0.6);
  const startY = height * (0.2 + rand() * 0.6);
  push(startX, startY, distAt(startX, startY));

  const active = [0];
  const tries = 20;
  while (active.length > 0 && px.length < MAX_DOTS) {
    const pick = (rand() * active.length) | 0;
    const from = active[pick];
    const fx = px[from];
    const fy = py[from];
    const fr = pr[from];
    let placed = false;
    for (let t = 0; t < tries; t += 1) {
      const angle = rand() * Math.PI * 2;
      const dist = fr * (1 + rand());
      const nx = fx + Math.cos(angle) * dist;
      const ny = fy + Math.sin(angle) * dist;
      if (nx < 0 || nx >= width || ny < 0 || ny >= height) continue;
      const nr = distAt(nx, ny);
      if (!fits(nx, ny, nr)) continue;
      push(nx, ny, nr);
      active.push(px.length - 1);
      placed = true;
      break;
    }
    if (!placed) {
      active[pick] = active[active.length - 1];
      active.pop();
    }
  }

  const points = new Float64Array(px.length * 3);
  for (let i = 0; i < px.length; i += 1) {
    points[i * 3] = px[i];
    points[i * 3 + 1] = py[i];
    points[i * 3 + 2] = pr[i];
  }
  return { points, count: px.length, minDist, maxDist, capped: px.length >= MAX_DOTS };
}

/**
 * 撒点画。
 * @returns {{touched:number, dots:number, minDist:number, maxDist:number, capped:boolean}}
 */

/**
 * 撒点画。
 * @returns {{touched:number, dots:number, minDist:number, maxDist:number, capped:boolean}}
 */
export function stipple(data, width, height, opts) {
  const o = normalize(opts);
  const out = { touched: 0, dots: 0, minDist: 0, maxDist: 0, capped: false };
  if (width <= 0 || height <= 0 || !data || data.length < width * height * 4) return out;
  if (isIdentity(o)) return out;

  const n = width * height;
  if (LUM.length !== n) {
    LUM = new Uint8Array(n);
    WROTE = new Uint8Array(n);
  }
  WROTE.fill(0);
  if (SRC.length !== data.length) SRC = new Uint8ClampedArray(data.length);
  SRC.set(data);

  for (let i = 0; i < n; i += 1) {
    const j = i * 4;
    // 透明的地方当纸：亮，不撒点
    LUM[i] = data[j + 3] === 0 ? 255 : (data[j] * 77 + data[j + 1] * 151 + data[j + 2] * 28) >> 8;
  }

  const lay = samplePoints(width, height, o, LUM);
  const pts = lay.points;

  // 画：先铺底，再点墨
  const k = o.amount / 100;
  const paper = o.paper === "dark" ? PAPER_DARK : PAPER_LIGHT;
  const inkMono = o.paper === "dark" ? INK_DARK : INK_LIGHT;
  const dotScale = o.dot / 100;

  if (o.paper !== "none") {
    for (let i = 0; i < n; i += 1) {
      const j = i * 4;
      if (data[j + 3] === 0) continue;
      data[j] += (paper[0] - data[j]) * k;
      data[j + 1] += (paper[1] - data[j + 1]) * k;
      data[j + 2] += (paper[2] - data[j + 2]) * k;
      WROTE[i] = 1;
    }
  }

  const rMin = lay.minDist;
  const rMax = lay.maxDist;
  const span = Math.max(1e-6, rMax - rMin);
  for (let d = 0; d < lay.count; d += 1) {
    const x = pts[d * 3];
    const y = pts[d * 3 + 1];
    const r = pts[d * 3 + 2];
    const v = clamp((r - rMin) / span, 0, 1);
    // 暗处（v 小）点大，亮处点小
    const dotR = Math.max(0.7, r * 0.46 * dotScale * (1.05 - 0.5 * v));
    const cxi = x | 0;
    const cyi = y | 0;
    const src = (cyi * width + cxi) * 4;
    const inkR = o.ink === "color" ? SRC[src] : inkMono[0];
    const inkG = o.ink === "color" ? SRC[src + 1] : inkMono[1];
    const inkB = o.ink === "color" ? SRC[src + 2] : inkMono[2];
    const r0 = Math.ceil(dotR);
    const rr = dotR * dotR;
    const x0 = Math.max(0, cxi - r0);
    const x1 = Math.min(width - 1, cxi + r0);
    const y0 = Math.max(0, cyi - r0);
    const y1 = Math.min(height - 1, cyi + r0);
    for (let yy = y0; yy <= y1; yy += 1) {
      const dy = yy + 0.5 - y;
      for (let xx = x0; xx <= x1; xx += 1) {
        const dx = xx + 0.5 - x;
        if (dx * dx + dy * dy > rr) continue;
        const idx = yy * width + xx;
        const j = idx * 4;
        if (data[j + 3] === 0) continue;
        data[j] += (inkR - data[j]) * k;
        data[j + 1] += (inkG - data[j + 1]) * k;
        data[j + 2] += (inkB - data[j + 2]) * k;
        WROTE[idx] = 2;
      }
    }
  }

  // 透明底：没被点盖住的像素整个挖空 —— 「透明底」得真是透明的，
  // 只留底下的原图那不叫透明，叫没铺底
  if (o.paper === "none") {
    for (let i = 0; i < n; i += 1) {
      if (WROTE[i] === 2) continue;
      const j = i * 4;
      data[j + 3] = Math.round(data[j + 3] * (1 - k));
    }
  }

  for (let i = 0; i < n; i += 1) if (WROTE[i]) out.touched += 1;
  out.dots = lay.count;
  out.minDist = lay.minDist;
  out.maxDist = lay.maxDist;
  out.capped = lay.capped;
  return out;
}
