// 去紫边 / 绿边：镜头把不同波长的光聚不到同一个点上，高对比的边缘就会拖出一圈紫边（红蓝偏高）
// 或绿边（绿偏高）。它只在边缘上出现，宽度通常一两个像素。
//
// 判据是「这个像素的色差比它周围的『干净处』高多少」，不是「这个颜色像不像紫」：
// 一件紫色的衣服色差很大，但整片都是一样大 —— 邻域里找得到同样紫的像素，差值接近 0；
// 紫边是贴着一条边的窄带，邻域里一定有一侧是干净的。所以取邻域**最小值**当基准，
// 差值就是「比干净处多出来的那部分」。这比拿模糊值当基准稳：模糊会被彩边自己污染，
// 彩边越宽越是被自己糊掉一大半，用户把强度拉满却几乎看不出变化。
//
// 三件事：
//   ① 基准取邻域极值（紫边取最小、绿边取最大），差值只在彩边那一带才大；
//   ② 红蓝必须同向（两者都比基准高才是紫边；一正一负是「红 → 蓝」的过渡，不是紫边）；
//   ③ 只在亮度不变的前提下压色差，绿通道由 y / cr / cb 反算 —— 直接把 r、b 往 g 拉会压暗边缘，
//      在原本就是白边的位置留下一条灰线。

export const MODES = [
  { key: "purple", label: "紫边" },
  { key: "green", label: "绿边" },
  { key: "both", label: "两者都要" },
];

export const DEFAULT = { mode: "purple", strength: 0, threshold: 30, band: 3 };

export const MIN_BAND = 1;
export const MAX_BAND = 14;
export const MIN_THRESHOLD = 0.8;
export const MAX_THRESHOLD = 26;
export const GAIN = 1.15;

const KR = 0.299;
const KG = 0.587;
const KB = 0.114;

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function num(v, fallback) {
  if (v === null || v === undefined || v === "") return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

export function normalize(opts = {}) {
  const o = opts ?? {};
  const mode = MODES.some((m) => m.key === o.mode) ? o.mode : DEFAULT.mode;
  return {
    mode,
    strength: clamp(num(o.strength, DEFAULT.strength), 0, 100),
    threshold: clamp(num(o.threshold, DEFAULT.threshold), 0, 100),
    band: clamp(Math.round(num(o.band, DEFAULT.band)), MIN_BAND, MAX_BAND),
  };
}

export function isIdentity(opts) {
  const o = normalize(opts ?? {});
  return !(o.strength > 0.5);
}

/** 门槛按滑杆位置折算成「色差级数」：0 → 最难触发，100 → 连很淡的边也算。 */
export function thresholdOf(threshold) {
  const t = clamp(num(threshold, DEFAULT.threshold), 0, 100) / 100;
  return MAX_THRESHOLD + (MIN_THRESHOLD - MAX_THRESHOLD) * t;
}

// 七块缓冲复用：色差本身、邻域极值、两个方向的偏差、合成后的强度、极值的横趟暂存。
let CR = new Float32Array(0);
let CB = new Float32Array(0);
let EXT = new Float32Array(0);
let FR = new Float32Array(0);
let FB = new Float32Array(0);
let MAG = new Float32Array(0);
let GR = new Float32Array(0);
let TMP = new Float32Array(0);

function ensure(n) {
  if (CR.length === n) return;
  CR = new Float32Array(n);
  CB = new Float32Array(n);
  EXT = new Float32Array(n);
  FR = new Float32Array(n);
  FB = new Float32Array(n);
  MAG = new Float32Array(n);
  GR = new Float32Array(n);
  TMP = new Float32Array(n);
}

// 滑动窗口极值（单调队列）：横趟写 TMP，竖趟从 TMP 读到 dst。读写分开，别共用一块缓冲。
function morphH(src, dst, w, h, r, wantMin) {
  const cap = Math.max(2, w);
  const dq = new Int32Array(cap);
  for (let y = 0; y < h; y++) {
    const row = y * w;
    let head = 0;
    let tail = 0;
    for (let j = 0; j < w + r; j++) {
      const add = j < w ? j : w - 1;
      const v = src[row + add];
      while (tail > head) {
        const back = src[row + dq[(tail - 1) % cap]];
        if (wantMin ? back >= v : back <= v) tail--;
        else break;
      }
      dq[tail % cap] = add;
      tail++;
      const x = j - r;
      if (x < 0) continue;
      const lo = x - r > 0 ? x - r : 0;
      while (dq[head % cap] < lo) head++;
      dst[row + x] = src[row + dq[head % cap]];
    }
  }
}

function morphV(src, dst, w, h, r, wantMin) {
  const cap = Math.max(2, h);
  const dq = new Int32Array(cap);
  for (let x = 0; x < w; x++) {
    let head = 0;
    let tail = 0;
    for (let j = 0; j < h + r; j++) {
      const add = j < h ? j : h - 1;
      const v = src[add * w + x];
      while (tail > head) {
        const back = src[dq[(tail - 1) % cap] * w + x];
        if (wantMin ? back >= v : back <= v) tail--;
        else break;
      }
      dq[tail % cap] = add;
      tail++;
      const y = j - r;
      if (y < 0) continue;
      const lo = y - r > 0 ? y - r : 0;
      while (dq[head % cap] < lo) head++;
      dst[y * w + x] = src[dq[head % cap] * w + x];
    }
  }
}

function morph(src, dst, w, h, r, wantMin) {
  if (r < 1) {
    dst.set(src.subarray(0, w * h));
    return;
  }
  morphH(src, TMP, w, h, r, wantMin);
  morphV(TMP, dst, w, h, r, wantMin);
}

/** 一个像素的「紫/绿」倾向，用的是相对邻域的偏差。返回正数表示这一侧偏了多少。 */
export function fringeAt(crHigh, cbHigh, mode = "purple") {
  if (mode === "green") return Math.max(0, Math.min(-crHigh, -cbHigh));
  if (mode === "both") {
    return Math.max(0, Math.min(crHigh, cbHigh), Math.min(-crHigh, -cbHigh));
  }
  return Math.max(0, Math.min(crHigh, cbHigh));
}

/**
 * @param {Uint8ClampedArray} data RGBA
 * @param {number} width
 * @param {number} height
 * @param {object|null} opts
 * @returns {{touched:number, band:number, threshold:number}}
 */
export function defringe(data, width, height, opts = {}) {
  const o = normalize(opts ?? {});
  const thr = thresholdOf(o.threshold);
  if (isIdentity(o) || width < 1 || height < 1) {
    return { touched: 0, band: o.band, threshold: thr };
  }
  const n = width * height;
  if (data.length < n * 4) {
    return { touched: 0, band: o.band, threshold: thr };
  }

  ensure(n);
  for (let i = 0, p = 0; i < n; i++, p += 4) {
    if (data[p + 3] === 0) {
      CR[i] = 0;
      CB[i] = 0;
      continue;
    }
    const r = data[p];
    const g = data[p + 1];
    const b = data[p + 2];
    const y = KR * r + KG * g + KB * b;
    CR[i] = r - y;
    CB[i] = b - y;
  }

  // 紫边：基准是邻域最小值，偏差 = 比干净处多出来的那部分
  const wantPurple = o.mode !== "green";
  const wantGreen = o.mode !== "purple";
  if (wantPurple) {
    morph(CR, EXT, width, height, o.band, true);
    for (let i = 0; i < n; i++) FR[i] = CR[i] - EXT[i];
    morph(CB, EXT, width, height, o.band, true);
    for (let i = 0; i < n; i++) {
      FB[i] = CB[i] - EXT[i];
      MAG[i] = Math.min(FR[i], FB[i]);
    }
  }
  // 绿边：基准是邻域最大值，偏差是负的，取绝对值当强度
  if (wantGreen) {
    morph(CR, EXT, width, height, o.band, false);
    for (let i = 0; i < n; i++) {
      GR[i] = CR[i] - EXT[i];
      if (!wantPurple) FR[i] = GR[i];
    }
    morph(CB, EXT, width, height, o.band, false);
    for (let i = 0; i < n; i++) {
      const fb = CB[i] - EXT[i];
      const mag = Math.min(-GR[i], -fb);
      if (!wantPurple) {
        FB[i] = fb;
        MAG[i] = mag;
      } else if (mag > MAG[i]) {
        // 两边偏得一样多时按紫边（更常见），绿边更狠才换方向
        MAG[i] = mag;
        FR[i] = GR[i];
        FB[i] = fb;
      }
    }
  }

  const span = Math.max(2, thr * 0.65);
  const k0 = (o.strength / 100) * GAIN;

  let touched = 0;
  for (let i = 0, p = 0; i < n; i++, p += 4) {
    if (data[p + 3] === 0) continue;
    const mag = MAG[i];
    if (mag <= thr) continue;
    // k 封在 1：彩边这一像素本来就该减到和干净处一样，再往上减就是往反方向压出色偏
    const k = Math.min(1, clamp((mag - thr) / span, 0, 1) * k0);
    if (k <= 0.004) continue;
    const y = KR * data[p] + KG * data[p + 1] + KB * data[p + 2];
    const cr = CR[i] - FR[i] * k;
    const cb = CB[i] - FB[i] * k;
    const r = y + cr;
    const b = y + cb;
    const g = (y - KR * r - KB * b) / KG;
    data[p] = r;
    data[p + 1] = g;
    data[p + 2] = b;
    touched++;
  }

  return { touched, band: o.band, threshold: thr };
}