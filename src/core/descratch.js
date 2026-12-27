// 划痕与灰尘修复：扫描下来的老照片、底片上常有一道道竖直细线和小白点。纯计算，零 DOM。
//
// 为什么要单独一个模块：这条路和「修补」「降噪」都不一样 ——
// 修补是用户画一块区域、整块重画；降噪是把所有细小的东西当噪声磨掉。
// 划痕有很确定的形状：**一条又细又长、竖直、常常通到底的线**。认形状比认大小可靠得多。

export const DEFAULT = { strength: 0, tolerance: 45, width: 3, length: 30, dust: 40 };

/** 划痕最宽按几个像素算。再宽就不是划痕了，该用修补。 */
export const MAX_WIDTH = 8;

/** 一道线至少要占画面高度的这个比例才当划痕（防止把一根柱子当划痕）。 */
export const MIN_RUN_RATIO = 0.06;

const GAP_FLOOR = 1;
const THR_BASE = 6;
const THR_SPAN = 0.62;
const EDGE_LIMIT = 1.6;
const DUST_BASE = 10;
const DUST_SPAN = 0.34;
const MAX_REACH = 24;

function num(v, fallback) {
  if (v === null || v === undefined || v === "") return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

export function normalize(opts) {
  const o = opts ?? {};
  return {
    strength: clamp(num(o.strength, DEFAULT.strength), 0, 100),
    tolerance: clamp(num(o.tolerance, DEFAULT.tolerance), 0, 100),
    width: clamp(Math.round(num(o.width, DEFAULT.width)), 1, MAX_WIDTH),
    length: clamp(num(o.length, DEFAULT.length), 5, 100),
    dust: clamp(num(o.dust, DEFAULT.dust), 0, 100),
  };
}

export function isIdentity(opts) {
  const o = normalize(opts);
  return !(o.strength > 0.5);
}

/** 判定阈值：容差越大越保守（越不容易被当成划痕）。 */
export function thresholdOf(tolerance) {
  const t = clamp(num(tolerance, DEFAULT.tolerance), 0, 100);
  return THR_BASE + t * THR_SPAN;
}

/** 灰尘的点要比四周亮（暗）出这么多才算。 */
export function dustThresholdOf(tolerance) {
  const t = clamp(num(tolerance, DEFAULT.tolerance), 0, 100);
  return DUST_BASE + t * DUST_SPAN;
}

/** 一道线至少要连续这么多个像素。 */
export function minRunOf(length, height) {
  const ratio = clamp(num(length, DEFAULT.length), 5, 100) / 100;
  return Math.max(4, Math.round(Math.max(0, height) * Math.max(MIN_RUN_RATIO, ratio)));
}

let LUMA = null;
let SUM = null;
let HIT = null;
let FIX = null;

function ensure(n, width) {
  if (!LUMA || LUMA.length < n) {
    LUMA = new Float32Array(n);
    SUM = new Float64Array(width + 1);
    HIT = new Uint8Array(n);
    FIX = new Uint8Array(n);
  }
}

/**
 * 找竖直细线：中心比左右两侧亮/暗很多，但**左右两侧彼此相近**。
 * 后一条是关键：真实竖直边缘（墙角和背景）中心也偏，但两侧差得远；
 * 划痕两侧都是同一片背景，所以两侧几乎相等。
 */
function findScratches(width, height, o) {
  const gap = Math.max(GAP_FLOOR, Math.ceil(o.width / 2));
  const reach = Math.max(2, o.width);
  const thr = thresholdOf(o.tolerance);
  const edgeLimit = thr * EDGE_LIMIT;
  const need = minRunOf(o.length, height);
  let columns = 0;

  for (let y = 0; y < height; y++) {
    const row = y * width;
    let acc = 0;
    SUM[0] = 0;
    for (let x = 0; x < width; x++) {
      acc += LUMA[row + x];
      SUM[x + 1] = acc;
    }
    for (let x = 0; x < width; x++) {
      const rEnd = x - gap;
      const lStart = x + gap + 1;
      if (rEnd < 0 || lStart >= width) continue;
      const rFrom = Math.max(0, rEnd - reach);
      const rCount = rEnd - rFrom;
      const lTo = Math.min(width - 1, lStart + reach - 1);
      const lCount = lTo - lStart + 1;
      if (rCount < 1 || lCount < 1) continue;
      const left = (SUM[rEnd] - SUM[rFrom]) / rCount;
      const right = (SUM[lTo + 1] - SUM[lStart]) / lCount;
      const mid = (left + right) * 0.5;
      const dev = Math.abs(LUMA[row + x] - mid);
      if (dev < thr) continue;
      if (Math.abs(left - right) > edgeLimit) continue;
      HIT[row + x] = 1;
    }
  }

  // 竖直方向连成一串才算：真实的一条划痕会连续几十上百个像素，眼睛、柱子不会。
  for (let x = 0; x < width; x++) {
    let run = 0;
    let start = 0;
    for (let y = 0; y <= height; y++) {
      const on = y < height && HIT[y * width + x] === 1;
      if (on) {
        if (run === 0) start = y;
        run++;
        continue;
      }
      if (run >= need) {
        columns++;
        // 标记成 2：既进了修复掩膜，也记下「这一个像素是被当成划痕收下的」，
        // 直接留着 1 的话，那根没连成长串的候选点会被算进划痕计数里。
        for (let k = start; k < start + run; k++) {
          FIX[k * width + x] = 1;
          HIT[k * width + x] = 2;
        }
      }
      run = 0;
    }
  }
  return columns;
}

/**
 * 灰尘：四周八个邻居全在它的一侧、且差得够多 —— 一个孤立的小点。
 * 用「严格极值」当判据而不是「跟中值差多少」，因为后者在真实边缘上也会成立。
 */
function findDust(width, height, o) {
  if (!(o.dust > 0)) return 0;
  const thr = dustThresholdOf(o.tolerance) * (0.4 + (o.dust / 100) * 1.6);
  let count = 0;
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const i = y * width + x;
      if (FIX[i] === 1) continue;
      const c = LUMA[i];
      let lo = Infinity;
      let hi = -Infinity;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dy === 0) continue;
          const v = LUMA[i + dy * width + dx];
          if (v < lo) lo = v;
          if (v > hi) hi = v;
        }
      }
      const brighter = c - hi;
      const darker = lo - c;
      if (brighter < thr && darker < thr) continue;
      FIX[i] = 1;
      count++;
    }
  }
  return count;
}

/** 沿着这一行往两边找最近的好像素，按距离线性混。划痕是竖的，横着补最不容易出错。 */
function repairRow(data, width, y, x0, x1) {
  const row = y * width;
  let left = -1;
  for (let x = x0 - 1, n = 0; x >= 0 && n < MAX_REACH; x--, n++) {
    if (FIX[row + x] === 1) continue;
    left = x;
    break;
  }
  let right = -1;
  for (let x = x1 + 1, n = 0; x < width && n < MAX_REACH; x++, n++) {
    if (FIX[row + x] === 1) continue;
    right = x;
    break;
  }
  if (left < 0 && right < 0) return;
  const pL = left >= 0 ? (row + left) * 4 : -1;
  const pR = right >= 0 ? (row + right) * 4 : -1;
  const span = left >= 0 && right >= 0 ? right - left : 0;
  for (let x = x0; x <= x1; x++) {
    const p = (row + x) * 4;
    for (let c = 0; c < 3; c++) {
      let v;
      if (pL < 0) v = data[pR + c];
      else if (pR < 0) v = data[pL + c];
      else v = data[pL + c] + ((data[pR + c] - data[pL + c]) * (x - left)) / span;
      data[p + c] = v;
    }
  }
}

/**
 * @param {Uint8ClampedArray} data
 * @param {number} width
 * @param {number} height
 * @param {object} opts
 * @returns {{touched:boolean, scratched:number, columns:number, dusted:number}}
 */
export function descratch(data, width, height, opts) {
  const o = normalize(opts);
  const none = { touched: false, scratched: 0, columns: 0, dusted: 0 };
  if (!(o.strength > 0.5)) return none;
  if (!(width > 0) || !(height > 0)) return none;
  if (data.length < width * height * 4) return none;

  const n = width * height;
  ensure(n, width);
  HIT.fill(0, 0, n);
  FIX.fill(0, 0, n);

  for (let i = 0; i < n; i++) {
    const p = i * 4;
    if (data[p + 3] === 0) {
      LUMA[i] = 0;
      continue;
    }
    LUMA[i] = data[p] * 0.299 + data[p + 1] * 0.587 + data[p + 2] * 0.114;
  }

  const columns = findScratches(width, height, o);
  const dusted = findDust(width, height, o);

  let damaged = 0;
  for (let i = 0; i < n; i++) if (FIX[i] === 1) damaged++;
  if (!damaged) return { ...none, columns, dusted };

  const k = o.strength / 100;
  const keep = 1 - k;
  for (let y = 0; y < height; y++) {
    const row = y * width;
    let x = 0;
    while (x < width) {
      if (FIX[row + x] !== 1) {
        x++;
        continue;
      }
      const start = x;
      while (x < width && FIX[row + x] === 1) x++;
      const end = x - 1;
      const band = [];
      for (let q = start; q <= end; q++) {
        const p = (row + q) * 4;
        band.push(data[p], data[p + 1], data[p + 2]);
      }
      repairRow(data, width, y, start, end);
      if (keep > 0) {
        for (let q = start, j = 0; q <= end; q++, j += 3) {
          const p = (row + q) * 4;
          if (data[p + 3] === 0) continue;
          data[p] = data[p] * k + band[j] * keep;
          data[p + 1] = data[p + 1] * k + band[j + 1] * keep;
          data[p + 2] = data[p + 2] * k + band[j + 2] * keep;
        }
      }
    }
  }

  let scratched = 0;
  let dustedPx = 0;
  for (let i = 0; i < n; i++) {
    if (FIX[i] !== 1) continue;
    if (HIT[i] === 2) scratched++;
    else dustedPx++;
  }
  return { touched: true, scratched, columns, dusted: dustedPx };
}
