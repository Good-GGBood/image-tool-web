// 色度降噪：高感光度照片上的红绿花斑。零 DOM，只吃 RGBA 数组。
//
// 它和「降噪」（中值滤波）不是一回事：
//   中值降噪治的是**孤立坏点** —— 一个像素突然亮一大截，中值把它当离群值扔掉。
//   色度降噪治的是**成片的色斑** —— 五像素、十几像素一团暗红暗绿，团里每个像素
//   都和邻居差不多，中值（3×3、5×5）看了根本不算离群，一个都不动。
// 实测：ISO 6400 的彩噪团直径 6–14 像素，中值半径 3 只把团边缘磨圆，团的中心原样还在。
//
// 为什么可以放开手糊色度：
// 人眼对色度的空间分辨率远低于亮度 —— JPEG 与视频敢把色度抽成一半分辨率（4:2:0）
// 就是这么来的，没人看得出。所以亮度一个像素都不能糊（那是细节所在），
// 色度却可以糊十几像素，代价几乎全是好处。
//
// 但**不能无脑糊**：直接把色度均值抹开，红衣和白墙的交界会糊出一圈脏粉色，
// 而且这圈会跟着半径一起变宽。做法是以**亮度为导向**做引导滤波：
//   局部亮度平（皮肤、墙面）→ 方差小 → a≈0 → 色度取邻域均值，花斑被摊平；
//   局部亮度有边（衣服轮廓）→ 方差大 → a≈1 → 色度跟着这条边保留，不横向渗色。
// 代价与半径无关（只用两次盒式滑动和），半径 40 像素和 4 像素一样快。
//
// 两个必须守住的地方：
// ① 重建用「亮度 + 色差」，绿通道反算（`g = (y − 0.299r − 0.114b) / 0.587`），
//    这样亮度一个数都不变；三通道各改一点会把整片区域提亮或压暗。
// ② 色差放大后可能把 r 或 b 顶出 0–255，这时**按比例缩色差**，不能夹通道：
//    直接夹会让这一点的色相偏掉、亮度也掉（夹完的 r、b 反算出的 g 已经对不上原亮度）。

export const DEFAULT = {
  // 默认必须是不动：这个对象是工作区的初始状态，写非零值等于给每张图偷偷糊一遍
  amount: 0, // 0–100，平滑后的色度混回原图的比例
  radius: 40, // 0–100，映射成画面短边的 0–5%
  edge: 40, // 0–100，边缘保护：越大越贴着亮度边走，越小越接近纯糊
  luma: 0, // 0–100，顺手给亮度去一点噪（半径封顶 LUMA_MAX_RADIUS）
};

/** 色度窗口半径上限（像素）。再大就把整幅的色都摊成一个平均值。 */
export const MAX_RADIUS_PX = 40;
/** 半径占短边的比例上限 5%。彩噪团是短边的 0.1%–0.4%，窗口得比它大好几倍才摊得平。 */
export const RADIUS_RATIO = 0.05;
/** 亮度去噪的半径封顶。亮度糊过 3 像素就开始丢细节了，那不是这个工具该干的事。 */
export const LUMA_MAX_RADIUS = 3;
/** 边缘保护两头对应的 eps（导向滤波的方差门限，单位是亮度级的平方）。 */
export const EPS_SPAN = [1, 400];

const KR = 0.299;
const KG = 0.587;
const KB = 0.114;

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

/** 缺值回落。`Number(null)` 与 `Number("")` 都是 0，"没给"会变成"给了 0"。 */
function num(v, fallback) {
  if (v === null || v === undefined || v === "") return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

/** 参数归一：四项都夹 0–100，坏值回落 DEFAULT 的对应项。 */
export function normalize(opts) {
  const o = opts ?? {};
  return {
    amount: clamp(Math.round(num(o.amount, DEFAULT.amount)), 0, 100),
    radius: clamp(Math.round(num(o.radius, DEFAULT.radius)), 0, 100),
    edge: clamp(Math.round(num(o.edge, DEFAULT.edge)), 0, 100),
    luma: clamp(Math.round(num(o.luma, DEFAULT.luma)), 0, 100),
  };
}

/** 什么都不做的判据。必须用原始参数 —— 先 normalize 会把"没给"变成默认值再判。 */
export function isIdentity(opts) {
  if (!opts) return true;
  return !(num(opts.amount, DEFAULT.amount) > 0.5 || num(opts.luma, DEFAULT.luma) > 0.5);
}

/** 半径换算成像素：按画面短边的百分比，至少 1 像素，不超过 MAX_RADIUS_PX。 */
export function radiusPx(radius, width, height) {
  const short = Math.max(1, Math.min(width, height));
  const r = Math.round((clamp(num(radius, DEFAULT.radius), 0, 100) / 100) * short * RADIUS_RATIO);
  return clamp(r, 1, MAX_RADIUS_PX);
}

/**
 * 边缘保护换算成 eps：保护越强，eps 越小（局部方差只要超过 eps 就当作边）。
 * eps 大 → a≈0 → 输出就是邻域均值（纯糊）；eps 小 → 跟着亮度边走。
 * 所以滑杆 0 → eps 400（不保边，糊成一片），100 → eps 1（只糊亮度完全平坦的地方）。
 */
export function epsFor(edge) {
  const t = clamp(num(edge, DEFAULT.edge), 0, 100) / 100;
  const span = Math.sqrt(EPS_SPAN[1]) + t * (Math.sqrt(EPS_SPAN[0]) - Math.sqrt(EPS_SPAN[1]));
  return span * span;
}

// 平面缓冲：一个像素一个浮点，滑窗跑几十遍，直接在 RGBA 上算要跨 4 字节跳。
let Y = null;
let G = null;
let VG = null;
let CB = null;
let CR = null;
let P = null;
let Q1 = null;
let P2 = null;
let P3 = null;
let SCR = null;
let TMP = null;

function ensure(n) {
  if (Y && Y.length === n) return;
  Y = new Float32Array(n);
  G = new Float32Array(n);
  VG = new Float32Array(n);
  CB = new Float32Array(n);
  CR = new Float32Array(n);
  P = new Float32Array(n);
  Q1 = new Float32Array(n);
  P2 = new Float32Array(n);
  P3 = new Float32Array(n);
  SCR = new Float32Array(n);
  TMP = new Float32Array(n);
}

/**
 * 盒式模糊（两次一维滑动和）。边界按最近像素延拓，不补零 ——
 * 补零等于在画面外放了一圈黑，靠近边缘的色会被拽暗，整圈边缘泛出一层脏色。
 * 读写必须分离：src 与 dst 是不同缓冲，TMP 不能等于其中任何一个。
 */
function boxH(src, dst, w, h, r) {
  const span = r * 2 + 1;
  for (let y = 0; y < h; y++) {
    const row = y * w;
    let sum = 0;
    for (let k = -r; k <= r; k++) sum += src[row + (k < 0 ? 0 : k >= w ? w - 1 : k)];
    dst[row] = sum / span;
    for (let x = 1; x < w; x++) {
      const out = x - 1 - r;
      const inn = x + r;
      sum -= src[row + (out < 0 ? 0 : out)];
      sum += src[row + (inn >= w ? w - 1 : inn)];
      dst[row + x] = sum / span;
    }
  }
}

function boxV(src, dst, w, h, r) {
  const span = r * 2 + 1;
  for (let x = 0; x < w; x++) {
    let sum = 0;
    for (let k = -r; k <= r; k++) sum += src[(k < 0 ? 0 : k >= h ? h - 1 : k) * w + x];
    dst[x] = sum / span;
    for (let y = 1; y < h; y++) {
      const out = y - 1 - r;
      const inn = y + r;
      sum -= src[(out < 0 ? 0 : out) * w + x];
      sum += src[(inn >= h ? h - 1 : inn) * w + x];
      dst[y * w + x] = sum / span;
    }
  }
}

function box(src, dst, w, h, r) {
  boxH(src, TMP, w, h, r);
  boxV(TMP, dst, w, h, r);
}

/**
 * 色度降噪。
 *
 * @param {Uint8ClampedArray} data
 * @param {number} width
 * @param {number} height
 * @param {{amount?:number, radius?:number, edge?:number, luma?:number}} [opts]
 * @returns {{touched:number, radius:number}}
 */
export function chromaDenoise(data, width, height, opts) {
  const w = width | 0;
  const h = height | 0;
  const n = w * h;
  const empty = { touched: 0, radius: 0 };
  if (!w || !h || !data || data.length < n * 4) return empty;
  if (isIdentity(opts)) return empty;

  const o = normalize(opts);
  const r = radiusPx(o.radius, w, h);
  const eps = epsFor(o.edge);
  const k = o.amount / 100;
  const kl = o.luma / 100;

  ensure(n);

  // 1. 拆成亮度 + 两个色差（BT.601 的 r−y、b−y，色差是「这个像素比同亮度的灰偏多少」）
  for (let i = 0, p = 0; i < n; i++, p += 4) {
    const yi = KR * data[p] + KG * data[p + 1] + KB * data[p + 2];
    Y[i] = yi;
    CR[i] = data[p] - yi;
    CB[i] = data[p + 2] - yi;
  }

  // 2. 亮度先去噪（可选）。必须先做：它是后面引导滤波的「向导」，
  //    向导自己满是噪点的话，局部方差判不出「这里是平坦皮肤还是这是一条轮廓」。
  if (kl > 0.004) {
    const rl = Math.min(r, LUMA_MAX_RADIUS);
    box(Y, SCR, w, h, rl);
    for (let i = 0; i < n; i++) Y[i] += (SCR[i] - Y[i]) * kl;
  }

  // 3. 导向滤波的公共量：向导的均值与方差。两个色度通道共用，只算一次。
  box(Y, G, w, h, r);
  for (let i = 0; i < n; i++) SCR[i] = Y[i] * Y[i];
  box(SCR, VG, w, h, r);
  for (let i = 0; i < n; i++) {
    const v = VG[i] - G[i] * G[i];
    VG[i] = v > 0 ? v : 0; // 浮点误差可能让方差微负
  }

  // 4. 两个色度通道各跑一遍：a = cov(I, Y) / (var(Y) + eps)，b = meanI − a·meanY，
  //    再对 a、b 各糊一次（这一步才是引导滤波，没有它 a 的接缝会留下方块）。
  for (const plane of [CB, CR]) {
    box(plane, P, w, h, r); // meanI
    for (let i = 0; i < n; i++) SCR[i] = plane[i] * Y[i];
    box(SCR, Q1, w, h, r); // mean(I·Y)
    for (let i = 0; i < n; i++) Q1[i] = (Q1[i] - G[i] * P[i]) / (VG[i] + eps); // a
    box(Q1, P2, w, h, r); // meanA
    for (let i = 0; i < n; i++) Q1[i] = P[i] - Q1[i] * G[i]; // b（同一格读 a 再写回，安全）
    box(Q1, P3, w, h, r); // meanB
    for (let i = 0; i < n; i++) plane[i] = P2[i] * Y[i] + P3[i]; // q
  }

  // 5. 混回原图并重建。原色差从 data 现算 —— 第 2 步动过 Y，不能拿它当原亮度。
  let touched = 0;
  for (let i = 0, p = 0; i < n; i++, p += 4) {
    if (data[p + 3] === 0) continue; // 透明像素不参与，也不能当黑参与
    const r0 = data[p];
    const g0 = data[p + 1];
    const b0 = data[p + 2];
    const y0 = KR * r0 + KG * g0 + KB * b0;
    const cr0 = r0 - y0;
    const cb0 = b0 - y0;
    const cr = cr0 + (CR[i] - cr0) * k;
    const cb = cb0 + (CB[i] - cb0) * k;
    const y = Y[i];
    // 亮度也算进「动没动」：只开亮度滑杆（色度滑杆 0）时色差没变，光看色差会把整张图跳过。
    if (Math.abs(cr - cr0) + Math.abs(cb - cb0) + Math.abs(y - y0) * 2 < 0.5) continue;

    let rr = y + cr;
    let bb = y + cb;
    let gg = (y - KR * rr - KB * bb) / KG;

    // 色差过大把某个通道顶出去 → 按比例缩色差。夹通道会让色相偏掉、亮度也掉。
    let t = 1;
    if (rr > 255) t = Math.min(t, (255 - y) / (rr - y));
    if (bb > 255) t = Math.min(t, (255 - y) / (bb - y));
    if (rr < 0) t = Math.min(t, y / (y - rr));
    if (bb < 0) t = Math.min(t, y / (y - bb));
    if (gg > 255) t = Math.min(t, (255 - y) / (gg - y));
    if (gg < 0) t = Math.min(t, y / (y - gg));
    if (t < 1) {
      t = t < 0 ? 0 : t;
      rr = y + (rr - y) * t;
      bb = y + (bb - y) * t;
      gg = y + (gg - y) * t;
    }

    data[p] = rr + 0.5;
    data[p + 1] = gg + 0.5;
    data[p + 2] = bb + 0.5;
    touched++;
  }

  return { touched, radius: r };
}
