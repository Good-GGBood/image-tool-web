// 法线图：把一张照片的高度起伏（明暗所暗示的凹凸）转成切线空间法线贴图，
// 可以直接丢给 3D 软件的 normal map 槽位。
//
// 它不是「浮雕效果」—— 浮雕是给人看的一张灰图，法线图是给渲染器算光照用的三个分量：
//   平坦处必须是 (128, 128, 255)：法线指向正上方，R=0.5、G=0.5、B=1.0。
//   坡的「背面」偏暗：亮度往右变大（dh/dx>0）时法线朝左倾，R 小于 128；往右变小则 R 大于 128。
//   这个符号写反了，渲出来的凹凸会整个反向 —— 该凸的地方凹下去。
//
// 三步：
//   1. 亮度当高度场（可选先糊一遍：照片自带的噪点会被当成密密麻麻的假凹凸）；
//   2. Sobel 求梯度 (gx, gy)，乘上强度当斜率；
//   3. 法线 = normalize(-gx·s, -gy·s, 1)，编码进 RGB（OpenGL 约定：+Y 朝上，绿通道朝上为正）。
// B 通道不是恒 255：坡越陡，法线越偏离正上方，蓝分量就越小 —— 渲染器靠这个算衰减。

const DEFAULT = {
  amount: 0,
  blur: 24,
  height: 60,
  flip: 0,
};

const MIN_BLUR = 1;
const MAX_BLUR = 60;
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
    blur: clamp(num(o.blur, DEFAULT.blur), MIN_BLUR, MAX_BLUR),
    height: clamp(num(o.height, DEFAULT.height), 0, 100),
    flip: clamp(Math.round(num(o.flip, DEFAULT.flip)), 0, 1),
  };
}

/**
 * 强度只决定「坡算多陡」。0 时还有一点点底噪放大，所以真正的判据是 0 就是恒等 ——
 * 否则每张图导出时都会被悄悄换成一张法线图。
 */
export function isIdentity(opts) {
  return !(normalize(opts).amount > 0.5);
}

/** 斜率系数：高度滑杆 0 是平的（全 128,128,255），100 时坡度放大 4 倍。 */
export function slopeOf(height) {
  return (clamp(height, 0, 100) / 100) * 4;
}

/** 取样半径按短边折算，大图和小图看到的凹凸尺度才一致。 */
export function radiusOf(blur, width, height) {
  const short = Math.min(width, height);
  const px = (clamp(blur, MIN_BLUR, MAX_BLUR) / MAX_BLUR) * short * 0.06;
  return clamp(Math.round(px), 1, 24);
}

function boxH(src, dst, w, h, r) {
  const span = 2 * r + 1;
  for (let y = 0; y < h; y++) {
    const row = y * w;
    let sum = 0;
    for (let k = -r; k <= r; k++) sum += src[row + clamp(k, 0, w - 1)];
    dst[row] = sum / span;
    for (let x = 1; x < w; x++) {
      sum += src[row + clamp(x + r, 0, w - 1)] - src[row + clamp(x - r - 1, 0, w - 1)];
      dst[row + x] = sum / span;
    }
  }
}

function boxV(src, dst, w, h, r) {
  const span = 2 * r + 1;
  for (let x = 0; x < w; x++) {
    let sum = 0;
    for (let k = -r; k <= r; k++) sum += src[clamp(k, 0, h - 1) * w + x];
    dst[x] = sum / span;
    for (let y = 1; y < h; y++) {
      sum += src[clamp(y + r, 0, h - 1) * w + x] - src[clamp(y - r - 1, 0, h - 1) * w + x];
      dst[y * w + x] = sum / span;
    }
  }
}

let Y = new Float32Array(0);
let SM = new Float32Array(0);
let TMP = new Float32Array(0);

function ensure(n) {
  if (Y.length === n) return;
  Y = new Float32Array(n);
  SM = new Float32Array(n);
  TMP = new Float32Array(n);
}

function safe(v) {
  return v < 0 ? 0 : v > 255 ? 255 : Math.round(v);
}

/**
 * 生成法线图。返回值里的 `flat` 是平坦处的颜色，测试与面板都用它当判据。
 *
 * @param {Uint8ClampedArray} data RGBA 像素
 * @param {number} width
 * @param {number} height
 * @param {object|null} opts
 * @returns {{touched:number, radius:number, flat:number[]}}
 */
export function normalMap(data, width, height, opts) {
  const flat = [128, 128, 255];
  if (!data || width < 1 || height < 1) return { touched: 0, radius: 0, flat };
  if (data.length < width * height * 4) return { touched: 0, radius: 0, flat };
  if (isIdentity(opts)) return { touched: 0, radius: 0, flat };

  const o = normalize(opts);
  const n = width * height;
  const r = radiusOf(o.blur, width, height);
  ensure(n);

  // 亮度当高度场；alpha 0 的像素按 0 处理（透明处不该长凹凸）
  for (let i = 0; i < n; i++) {
    const p = i * 4;
    if (data[p + 3] === 0) Y[i] = 0;
    else Y[i] = 0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2];
  }

  // 先糊一遍：照片的噪点会被 Sobel 当成满屏假凹凸，糊完只剩真正的起伏
  boxH(Y, TMP, width, height, r);
  boxV(TMP, SM, width, height, r);

  const s = slopeOf(o.height) * (o.amount / 100);
  const flipY = o.flip === 1;
  let touched = 0;

  for (let y = 0; y < height; y++) {
    const ym = clamp(y - 1, 0, height - 1) * width;
    const yp = clamp(y + 1, 0, height - 1) * width;
    for (let x = 0; x < width; x++) {
      const xm = clamp(x - 1, 0, width - 1);
      const xp = clamp(x + 1, 0, width - 1);
      const tl = SM[ym + xm];
      const tc = SM[ym + x];
      const tr = SM[ym + xp];
      const ml = SM[y * width + xm];
      const mr = SM[y * width + xp];
      const bl = SM[yp + xm];
      const bc = SM[yp + x];
      const br = SM[yp + xp];

      // Sobel：gx 指向「右边更亮」的方向，gy 指向「下边更亮」的方向
      const gx = (tr + 2 * mr + br - tl - 2 * ml - bl) / 8;
      const gy = (bl + 2 * bc + br - tl - 2 * tc - tr) / 8;

      // 上坡是「亮度变大」，法线朝上坡的反方向倾斜
      let nx = -gx * s;
      let ny = -gy * s;
      if (flipY) ny = -ny;

      const len = Math.sqrt(nx * nx + ny * ny + 1);
      const bx = nx / len;
      const by = ny / len;
      const bz = 1 / len;

      const p = (y * width + x) * 4;
      if (data[p + 3] === 0) continue;
      const rr = safe((bx * 0.5 + 0.5) * 255);
      const gg = safe((by * 0.5 + 0.5) * 255);
      const bb = safe((bz * 0.5 + 0.5) * 255);
      if (rr !== data[p] || gg !== data[p + 1] || bb !== data[p + 2]) touched += 1;
      data[p] = rr;
      data[p + 1] = gg;
      data[p + 2] = bb;
    }
  }

  return { touched, radius: r, flat };
}

export { DEFAULT, MIN_BLUR, MAX_BLUR, EPS };
