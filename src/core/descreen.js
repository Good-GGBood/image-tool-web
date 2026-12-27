// 去网纹：扫描印刷品（杂志、报纸、画册、包装）时，印刷的网点会被采样成一圈圈龟纹。
// 它不是噪点 —— 噪点是随机的，网点是**周期性的**，每隔一个网点点距就会重复一次。
//
// 所以判据不能是「这一块有多花」，而是「把这一块平移一个点距之后，还长得像不像自己」：
//   像 → 这是周期性花纹，抹掉；不像 → 这是真实细节（纹理、毛发、文字边缘），留着。
//
// 三步：
//   1. 用盒式均值当基准（窗口宽度 ≥ 一个点距，一个周期内的明暗自己抵消掉），
//      偏差 h = 图像 − 基准，网点就在 h 里；
//   2. 求 h 与「平移一个点距后的 h」的相关度，相关度高才认作网点；
//   3. 只在**基准本身平坦**的地方动手 —— 真实边缘处的 h 也能碰巧自相关，
//      但那里的基准有大梯度，一票否决。
// 最后按相关度把 h 按比例减掉，相关度低的像素一个字节都不改。

export const DEFAULT = { amount: 0, period: 4, threshold: 30, edge: 12 };
export const MIN_PERIOD = 2;
export const MAX_PERIOD = 24;
const EPS = 1e-6;

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

function num(value, fallback) {
  if (value === null || value === undefined || value === "") return fallback;
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

export function normalize(opts) {
  const o = opts ?? {};
  return {
    amount: clamp(num(o.amount, DEFAULT.amount), 0, 100),
    period: clamp(Math.round(num(o.period, DEFAULT.period)), MIN_PERIOD, MAX_PERIOD),
    threshold: clamp(num(o.threshold, DEFAULT.threshold), 0, 90),
    edge: clamp(num(o.edge, DEFAULT.edge), 1, 60),
  };
}

export function isIdentity(opts) {
  return !(normalize(opts).amount > 0.5);
}

/**
 * 盒式模糊的半径：窗口宽度 2p+1 盖住两个完整点距再多一个像素，两个周期的明暗自己抵消，
 * 只剩 1/(2p+1) 的残差。取 (p-1)/2 那种「刚好一个窗口」的写法不行 ——
 * 窗口 5 盖不满点距 4，残差留在画面上（实测 std 40 只降到 22）。
 */
export function radiusOf(period) {
  return clamp(Math.round(num(period, DEFAULT.period)), MIN_PERIOD, MAX_PERIOD);
}

let Y = new Float32Array(0);
let LOW = new Float32Array(0);
let H = new Float32Array(0);
let PX = new Float32Array(0);
let PY = new Float32Array(0);
let P2 = new Float32Array(0);
let GATE = new Float32Array(0);
let TMP = new Float32Array(0);

function ensure(n) {
  if (Y.length === n) return;
  Y = new Float32Array(n);
  LOW = new Float32Array(n);
  H = new Float32Array(n);
  PX = new Float32Array(n);
  PY = new Float32Array(n);
  P2 = new Float32Array(n);
  GATE = new Float32Array(n);
  TMP = new Float32Array(n);
}

/** 横趟盒式求和：窗口按最近像素延拓，不补零（补零会在画面边上压出一条暗边）。 */
function boxH(src, dst, w, h, r) {
  const span = r * 2 + 1;
  for (let y = 0; y < h; y++) {
    const row = y * w;
    let sum = 0;
    for (let i = -r; i <= r; i++) sum += src[row + (i < 0 ? 0 : i >= w ? w - 1 : i)];
    for (let x = 0; x < w; x++) {
      dst[row + x] = sum / span;
      const out = x - r;
      const inn = x + r + 1;
      sum += src[row + (inn >= w ? w - 1 : inn)] - src[row + (out < 0 ? 0 : out)];
    }
  }
}

/** 竖趟：从 TMP 读到 dst。读写必须分开，否则会把刚写进去的值再读回来。 */
function boxV(src, dst, w, h, r) {
  const span = r * 2 + 1;
  for (let x = 0; x < w; x++) {
    let sum = 0;
    for (let i = -r; i <= r; i++) sum += src[(i < 0 ? 0 : i >= h ? h - 1 : i) * w + x];
    for (let y = 0; y < h; y++) {
      dst[y * w + x] = sum / span;
      const out = y - r;
      const inn = y + r + 1;
      sum += src[(inn >= h ? h - 1 : inn) * w + x] - src[(out < 0 ? 0 : out) * w + x];
    }
  }
}

function blur(src, dst, w, h, r) {
  if (r < 1) {
    dst.set(src.subarray(0, w * h));
    return;
  }
  boxH(src, TMP, w, h, r);
  boxV(TMP, dst, w, h, r);
}

/**
 * 算「每个像素该减掉多少周期性成分」的门（0–1）。
 * 三个条件相乘：自相关足够高（像网点）、基准足够平（不是边缘）、强度旋钮。
 */
function gateOf(data, w, h, o) {
  const n = w * h;
  const r = radiusOf(o.period);
  const p = o.period;

  for (let i = 0, j = 0; i < n; i++, j += 4) {
    Y[i] = 0.299 * data[j] + 0.587 * data[j + 1] + 0.114 * data[j + 2];
  }

  blur(Y, LOW, w, h, r);
  for (let i = 0; i < n; i++) H[i] = Y[i] - LOW[i];

  // 平移一个点距后的乘积；横竖各算一份，取大的那个（网点是格子，两个方向都重复）
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      const i = row + x;
      const sx = x + p < w ? x + p : w - 1;
      const sy = y + p < h ? y + p : h - 1;
      PX[i] = H[i] * H[row + sx];
      PY[i] = H[i] * H[sy * w + x];
      P2[i] = H[i] * H[i];
    }
  }
  blur(PX, PX, w, h, r);
  blur(PY, PY, w, h, r);
  blur(P2, P2, w, h, r);

  // 基准的梯度：真实边缘在这里一票否决
  const gate = GATE;
  const t0 = o.threshold / 100;
  const t1 = 1 - t0;
  const k = o.amount / 100;
  const edge = o.edge;
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      const i = row + x;
      const corr = Math.max(PX[i], PY[i]) / (P2[i] + EPS);
      if (corr <= t0) {
        gate[i] = 0;
        continue;
      }
      let u = (corr - t0) / (t1 > EPS ? t1 : EPS);
      if (u > 1) u = 1;
      const smooth = u * u * (3 - 2 * u);

      const xl = x > 0 ? x - 1 : 0;
      const xr = x + 1 < w ? x + 1 : w - 1;
      const yt = y > 0 ? y - 1 : 0;
      const yb = y + 1 < h ? y + 1 : h - 1;
      const gx = LOW[row + xr] - LOW[row + xl];
      const gy = LOW[yb * w + x] - LOW[yt * w + x];
      const grad = Math.abs(gx) + Math.abs(gy);
      const flat = grad >= edge ? 0 : 1 - grad / edge;
      gate[i] = smooth * flat * k;
    }
  }
  return gate;
}

/**
 * @returns {{touched:number, radius:number, period:number}}
 *   touched 是被改动过的像素数（三个通道任一变过就计一次）。
 */
export function descreen(data, width, height, opts) {
  const w = width | 0;
  const h = height | 0;
  if (isIdentity(opts) || w < 1 || h < 1 || data.length < w * h * 4) {
    return { touched: 0, radius: 0, period: 0 };
  }
  const o = normalize(opts);
  const n = w * h;
  ensure(n);
  const gate = gateOf(data, w, h, o);
  const r = radiusOf(o.period);

  let touched = 0;
  const ch = new Float32Array(n);
  for (let c = 0; c < 3; c++) {
    for (let i = 0, j = c; i < n; i++, j += 4) ch[i] = data[j];
    blur(ch, LOW, w, h, r);
    for (let i = 0, j = c; i < n; i++, j += 4) {
      if (data[i * 4 + 3] === 0) continue;   // 透明像素不参与，也不改 alpha
      const g = gate[i];
      if (g < 0.004) continue;
      const v = data[j] - (data[j] - LOW[i]) * g;
      data[j] = v < 0 ? 0 : v > 255 ? 255 : v;
      if (c === 0) touched++;
    }
  }
  return { touched, radius: r, period: o.period };
}
