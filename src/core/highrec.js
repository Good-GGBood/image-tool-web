// 溢出恢复：把「三个通道都撞到 255」的高光救回一点颜色。
//
// 和已有的几个不是一回事：
//   色调映射是把整幅压进能显示的动态范围 —— 它明确承认「两个 255 之间没有层次可分」；
//   阴影高光是按低频亮度提暗压亮，两端锁死，不动 255；
//   色阶 / 曲线是整幅一条映射，撞顶的那一截怎么拉都是平的；
//   这里做的是「按周围还活着的颜色把顶上的色相补回来」。
//
// 三条必须成立：
// 1. 参考色只能从不溢出的像素里取。撞顶的像素自己已经没有色相了（三个数都一样），
//    拿它当参考等于拿白色当参考，补出来还是白的。
// 2. 参考色必须在整块撞顶区的内部也能拿到。只糊一圈窗口的话，一大片白只有边缘能被补上，
//    中间留一个白洞 —— 那比不补更难看。所以先降采样成格子，再在这张格子上把空格从边界
//    往里灌满，最后整片糊开。
// 3. 补色必须整像素等比缩放，不能只补撞顶的那个通道。只补红通道会让这个点从白变成粉，
//    亮度还挂在 255 上，比不补更假；等比缩放到「最大通道落在 clipAt」才是
//    「本来那么亮，只是被天花板截平了」。
//
// 还有一个必须留的后门：参考色几乎是中性的时候一个字都不改。一片撞顶的白天空旁边
// 全是灰云，按灰补出来是一块浅灰斑，比纯白更难看。

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const num = (v, fallback) => {
  if (v === null || v === undefined || v === "") return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
};

export const DEFAULT = { amount: 0, clipAt: 250, radius: 30 };

export const MIN_CLIP = 230;
export const MAX_CLIP = 254;
export const MIN_RADIUS = 1;
export const MAX_RADIUS = 100;

/** 从 clipAt 往下这么多级开始淡入：不这样的话补过的区域边界是一条硬缝。 */
const FEATHER = 8;
/** 参考色的通道差小于这个比例就当它是中性：本来就没有色相可补。 */
const MIN_SPREAD = 0.02;
/** 降采样后短边大约多少格。格子太细，一大片白灌不进去；太粗，颜色分不清是两个物体。 */
const GRID_SHORT = 192;

/** 参数归一化：强度 0–100、撞顶门限 230–254、扩散 1–100。 */
export function normalize(opts) {
  const o = opts ?? {};
  return {
    amount: clamp(num(o.amount, DEFAULT.amount), 0, 100),
    clipAt: Math.round(clamp(num(o.clipAt, DEFAULT.clipAt), MIN_CLIP, MAX_CLIP)),
    radius: Math.round(clamp(num(o.radius, DEFAULT.radius), MIN_RADIUS, MAX_RADIUS)),
  };
}

export function isIdentity(opts) {
  const o = normalize(opts ?? {});
  return !(o.amount > 0.5);
}

/** 降采样倍数：短边大约切成 GRID_SHORT 格。 */
export function gridOf(width, height) {
  const short = Math.min(width, height) || 1;
  return Math.max(1, Math.round(short / GRID_SHORT));
}

/** 平滑半径（格）：扩散越大糊得越开，边界越看不出是哪一格决定的。 */
export function cellsOf(radius) {
  return clamp(1 + Math.round(num(radius, DEFAULT.radius) / 10), 1, 11);
}

/** 参考色的实际取样跨度（像素），面板拿它显示。 */
export function radiusOf(radius, width, height) {
  return gridOf(width, height) * cellsOf(radius);
}

/** 溢出量：0 表示没撞顶，1 表示整个撞在门限上。 */
function maskOf(m, clipAt) {
  if (m >= clipAt) return 1;
  const lo = clipAt - FEATHER;
  if (m <= lo) return 0;
  return (m - lo) / FEATHER;
}

let GR = null;
let GG = null;
let GB = null;
let GC = null;
let TMP = null;
let QUEUE = null;

function ensureGrid(n) {
  if (!GR || GR.length < n) {
    GR = new Float32Array(n);
    GG = new Float32Array(n);
    GB = new Float32Array(n);
    GC = new Float32Array(n);
    TMP = new Float32Array(n);
  }
  if (!QUEUE || QUEUE.length < n) QUEUE = new Int32Array(n);
}

function boxH(src, dst, w, h, r) {
  const span = r * 2 + 1;
  for (let y = 0; y < h; y++) {
    const row = y * w;
    let sum = 0;
    for (let k = -r; k <= r; k++) sum += src[row + (k < 0 ? 0 : k >= w ? w - 1 : k)];
    for (let x = 0; x < w; x++) {
      dst[row + x] = sum / span;
      const out = x - r;
      const inn = x + r + 1;
      sum -= src[row + (out < 0 ? 0 : out)];
      sum += src[row + (inn >= w ? w - 1 : inn)];
    }
  }
}

function boxV(src, dst, w, h, r) {
  const span = r * 2 + 1;
  for (let x = 0; x < w; x++) {
    let sum = 0;
    for (let k = -r; k <= r; k++) sum += src[(k < 0 ? 0 : k >= h ? h - 1 : k) * w + x];
    for (let y = 0; y < h; y++) {
      dst[y * w + x] = sum / span;
      const out = y - r;
      const inn = y + r + 1;
      sum -= src[(out < 0 ? 0 : out) * w + x];
      sum += src[(inn >= h ? h - 1 : inn) * w + x];
    }
  }
}

function blurGrid(w, h, r) {
  if (r < 1) return;
  for (const buf of [GR, GG, GB]) {
    boxH(buf, TMP, w, h, r);
    boxV(TMP, buf, w, h, r);
  }
}

/**
 * 把空格子从边界往里灌满：多源 BFS，每个空格取最先到它的那格的颜色。
 * 一整片撞顶的白斑只有边界上有参考色，不灌的话中间永远是空的。
 */
function fillHoles(w, h) {
  const n = w * h;
  let head = 0;
  let tail = 0;
  for (let i = 0; i < n; i++) if (GC[i] > 0) QUEUE[tail++] = i;
  if (tail === 0) return 0;
  const start = tail;
  while (head < tail) {
    const i = QUEUE[head++];
    const x = i % w;
    const y = (i - x) / w;
    const r = GR[i];
    const g = GG[i];
    const b = GB[i];
    if (x > 0 && GC[i - 1] === 0) {
      GC[i - 1] = 1;
      GR[i - 1] = r;
      GG[i - 1] = g;
      GB[i - 1] = b;
      QUEUE[tail++] = i - 1;
    }
    if (x + 1 < w && GC[i + 1] === 0) {
      GC[i + 1] = 1;
      GR[i + 1] = r;
      GG[i + 1] = g;
      GB[i + 1] = b;
      QUEUE[tail++] = i + 1;
    }
    if (y > 0 && GC[i - w] === 0) {
      GC[i - w] = 1;
      GR[i - w] = r;
      GG[i - w] = g;
      GB[i - w] = b;
      QUEUE[tail++] = i - w;
    }
    if (y + 1 < h && GC[i + w] === 0) {
      GC[i + w] = 1;
      GR[i + w] = r;
      GG[i + w] = g;
      GB[i + w] = b;
      QUEUE[tail++] = i + w;
    }
  }
  return start;
}

/**
 * 高光溢出恢复。
 * @param {Uint8ClampedArray|Uint8Array} data RGBA 像素，就地改写
 * @param {{amount?:number, clipAt?:number, radius?:number}} [opts]
 * @returns {{touched:number, radius:number, clipped:number, hint:number}} clipped 撞顶像素数，hint 有真参考色的格子占比（0–1）
 */
export function highlightRecovery(data, width, height, opts) {
  const o = normalize(opts);
  const n = width * height;
  const radius = radiusOf(o.radius, width, height);
  if (!data || n <= 0 || data.length < n * 4) return { touched: 0, radius, clipped: 0, hint: 0 };

  let clipped = 0;
  for (let i = 0; i < n; i++) {
    const p = i * 4;
    if (data[p + 3] === 0) continue;
    const r = data[p];
    const g = data[p + 1];
    const b = data[p + 2];
    const m = r > g ? (r > b ? r : b) : g > b ? g : b;
    if (m >= o.clipAt) clipped++;
  }
  if (clipped === 0) return { touched: 0, radius, clipped: 0, hint: 0 };
  if (!(o.amount > 0.5)) return { touched: 0, radius, clipped, hint: 0 };

  // 第一步：降采样成格子，只在没撞顶的像素上量「这一带是什么颜色」
  const s = gridOf(width, height);
  const gw = Math.max(1, Math.ceil(width / s));
  const gh = Math.max(1, Math.ceil(height / s));
  const gn = gw * gh;
  ensureGrid(gn);
  GR.fill(0, 0, gn);
  GG.fill(0, 0, gn);
  GB.fill(0, 0, gn);
  GC.fill(0, 0, gn);

  for (let y = 0; y < height; y++) {
    const gy = Math.min(gh - 1, (y / s) | 0) * gw;
    for (let x = 0; x < width; x++) {
      const p = (y * width + x) * 4;
      if (data[p + 3] === 0) continue;
      const r = data[p];
      const g = data[p + 1];
      const b = data[p + 2];
      const m = r > g ? (r > b ? r : b) : g > b ? g : b;
      if (m >= o.clipAt || m <= 0) continue;
      // 除以最大值：三个数落在 0–1，最大那个恰好是 1，记的是「颜色方向」不是亮度
      const inv = 1 / m;
      const cell = gy + Math.min(gw - 1, (x / s) | 0);
      GR[cell] += r * inv;
      GG[cell] += g * inv;
      GB[cell] += b * inv;
      GC[cell] += 1;
    }
  }

  let seeded = 0;
  for (let i = 0; i < gn; i++) {
    const c = GC[i];
    if (c > 0) {
      GR[i] /= c;
      GG[i] /= c;
      GB[i] /= c;
      seeded++;
    }
  }
  if (seeded === 0) return { touched: 0, radius, clipped, hint: 0 };

  // 第二步：空格子从边界灌满，再整片糊开
  fillHoles(gw, gh);
  blurGrid(gw, gh, cellsOf(o.radius));
  blurGrid(gw, gh, cellsOf(o.radius));

  // 第三步：按参考色把撞顶的像素等比缩回门限，色相留下、亮度认命
  const k0 = o.amount / 100;
  const target = o.clipAt;
  let touched = 0;
  for (let y = 0; y < height; y++) {
    const fy = clamp((y + 0.5) / s - 0.5, 0, gh - 1);
    const y0 = Math.floor(fy);
    const y1 = Math.min(gh - 1, y0 + 1);
    const ty = fy - y0;
    for (let x = 0; x < width; x++) {
      const p = (y * width + x) * 4;
      if (data[p + 3] === 0) continue;
      const r = data[p];
      const g = data[p + 1];
      const b = data[p + 2];
      const m = r > g ? (r > b ? r : b) : g > b ? g : b;
      const mask = maskOf(m, o.clipAt);
      if (mask <= 0) continue;
      const fx = clamp((x + 0.5) / s - 0.5, 0, gw - 1);
      const x0 = Math.floor(fx);
      const x1 = Math.min(gw - 1, x0 + 1);
      const tx = fx - x0;
      const i00 = y0 * gw + x0;
      const i01 = y0 * gw + x1;
      const i10 = y1 * gw + x0;
      const i11 = y1 * gw + x1;
      const w00 = (1 - tx) * (1 - ty);
      const w01 = tx * (1 - ty);
      const w10 = (1 - tx) * ty;
      const w11 = tx * ty;
      const hr = GR[i00] * w00 + GR[i01] * w01 + GR[i10] * w10 + GR[i11] * w11;
      const hg = GG[i00] * w00 + GG[i01] * w01 + GG[i10] * w10 + GG[i11] * w11;
      const hb = GB[i00] * w00 + GB[i01] * w01 + GB[i10] * w10 + GB[i11] * w11;
      const hi = hr > hg ? (hr > hb ? hr : hb) : hg > hb ? hg : hb;
      const lo = hr < hg ? (hr < hb ? hr : hb) : hg < hb ? hg : hb;
      if (hi <= 0 || (hi - lo) / hi < MIN_SPREAD) continue;
      const k = mask * k0;
      if (k < 1 / 512) continue;
      const nr = (hr / hi) * target;
      const ng = (hg / hi) * target;
      const nb = (hb / hi) * target;
      data[p] = r + (nr - r) * k;
      data[p + 1] = g + (ng - g) * k;
      data[p + 2] = b + (nb - b) * k;
      touched++;
    }
  }

  return { touched, radius, clipped, hint: seeded / gn };
}
