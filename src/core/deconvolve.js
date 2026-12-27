// 去模糊：按「已知的模糊形状」把丢掉的高频反推回来（Richardson–Lucy 反卷积）。
//
// 这不是锐化。锐化（反锐化掩模）只是把**已经在图上**的边缘对比拉大 —— 被模糊抹掉的
// 那部分信息它造不出来，硬拉只会把剩下的边缘拉出一条白边黑边。反卷积不一样：它有一个
// 模糊模型，反复问「如果原图是现在这个估计，模糊之后会长什么样」，再拿这个「应该长什么样」
// 去跟真正拍到的对比，按比值修正估计。迭代几次，估计就往原图收敛。
//
// 迭代式（RL）：
//   est ← est × ( obs ÷ (est ⊛ PSF) ) ⊛ PSF
// PSF 是中心对称的（圆盘、线段都是），所以「翻转」这一步等于它自己，卷积核不用另存一份。
//
// 四条必须成立：
// 1. 形状要对得上。手抖是一条线、失焦是一个圆盘，选错不是「效果差一点」，是越修越糊 ——
//    拿圆盘去修手抖，等于先补上一圈本来没有的模糊，再反推一个不存在的原图。
// 2. 只在亮度平面上反推。色度通道的信噪比低得多，一起反推会在边缘长出色斑；
//    结构是亮度的事，色度按比例跟着缩放就够。
// 3. 必须限幅、必须能提前收手。RL 每轮都在放大对比，也**等量放大噪点**；
//    迭代过头就是一张满是颗粒的硬边图。所以有迭代上限、有预平滑、还有强度混合。
// 4. 得先缩到能算的尺寸。反卷积每轮两次卷积，全分辨率几千万像素跑十几轮要几十秒；
//    缩到短边 1200 以内算完，再把「亮度该怎么改」的增益场放大回原图 —— 中频的收益
//    不会因为这一步丢掉。

export const MODES = [
  ["blur", "失焦"],
  ["motion", "手抖"],
];

export const DEFAULT = {
  // 默认必须是不动：这个对象是工作区的初始状态，写非零值等于给每张图偷偷去模糊
  strength: 0,
  kind: "blur",
  radius: 2,
  angle: 30,
  iterations: 12,
  denoise: 35,
};

export const MIN_RADIUS = 1;
export const MAX_RADIUS = 12;
export const MIN_ITER = 2;
export const MAX_ITER = 40;

/** 反卷积的工作短边。再大就是拿秒换一点点锐度，不划算。 */
export const WORK_SHORT = 1200;

const EPS = 1e-4;
const MAX_RATIO = 8;

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

function num(value, fallback) {
  if (value === null || value === undefined || value === "") return fallback;
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

export function normalize(opts) {
  const o = opts ?? {};
  return {
    strength: clamp(num(o.strength, DEFAULT.strength), 0, 100),
    kind: o.kind === "motion" ? "motion" : "blur",
    radius: clamp(Math.round(num(o.radius, DEFAULT.radius)), MIN_RADIUS, MAX_RADIUS),
    angle: ((Math.round(num(o.angle, DEFAULT.angle)) % 180) + 180) % 180,
    iterations: clamp(Math.round(num(o.iterations, DEFAULT.iterations)), MIN_ITER, MAX_ITER),
    denoise: clamp(num(o.denoise, DEFAULT.denoise), 0, 100),
  };
}

export function isIdentity(opts) {
  return !(normalize(opts).strength > 0.5);
}

// ---- 平面卷积：失焦用三趟盒式近似高斯，手抖沿角度方向平均 ----

// 三块来回倒的临时平面：TBUF 是 boxPass 内部的横趟出口，另外两块给调用方倒手。
// 绝不能出现 dst === TBUF：boxV 边读边写同一块缓冲，滑动和会拿已经改过的值继续累加。
let TBUF = new Float32Array(0);
let SCR_A = new Float32Array(0);
let SCR_B = new Float32Array(0);

function ensure(n) {
  if (TBUF.length !== n) {
    TBUF = new Float32Array(n);
    SCR_A = new Float32Array(n);
    SCR_B = new Float32Array(n);
  }
}

/** 横向盒式滑动和，边缘夹取（补零会在画布边上造一条假边）。 */
function boxH(src, dst, w, h, r) {
  const win = r * 2 + 1;
  const inv = 1 / win;
  for (let y = 0; y < h; y++) {
    const row = y * w;
    let sum = 0;
    for (let i = -r; i <= r; i++) sum += src[row + clamp(i, 0, w - 1)];
    for (let x = 0; x < w; x++) {
      dst[row + x] = sum * inv;
      const out = x - r;
      const inn = x + r + 1;
      sum += src[row + clamp(inn, 0, w - 1)] - src[row + clamp(out, 0, w - 1)];
    }
  }
}

function boxV(src, dst, w, h, r) {
  const win = r * 2 + 1;
  const inv = 1 / win;
  for (let x = 0; x < w; x++) {
    let sum = 0;
    for (let i = -r; i <= r; i++) sum += src[clamp(i, 0, h - 1) * w + x];
    for (let y = 0; y < h; y++) {
      dst[y * w + x] = sum * inv;
      const out = y - r;
      const inn = y + r + 1;
      sum += src[clamp(inn, 0, h - 1) * w + x] - src[clamp(out, 0, h - 1) * w + x];
    }
  }
}

/** 一趟双向盒式（横 + 竖），是「三趟近似高斯」的一次。 */
function boxPass(src, dst, w, h, r) {
  boxH(src, TBUF, w, h, r);
  boxV(TBUF, dst, w, h, r);
}

/** 双线性取样，越界夹取。 */
function sampleAt(src, w, h, fx, fy) {
  const x = clamp(fx, 0, w - 1);
  const y = clamp(fy, 0, h - 1);
  const x0 = x | 0;
  const y0 = y | 0;
  const x1 = x0 + 1 < w ? x0 + 1 : x0;
  const y1 = y0 + 1 < h ? y0 + 1 : y0;
  const tx = x - x0;
  const ty = y - y0;
  const a = src[y0 * w + x0];
  const b = src[y0 * w + x1];
  const c = src[y1 * w + x0];
  const d = src[y1 * w + x1];
  return a + (b - a) * tx + (c - a) * ty + (a - b - c + d) * tx * ty;
}

/** 沿一个角度做线段平均。len 是单侧长度，总拍数 2len+1。 */
function linePass(src, dst, w, h, len, angle) {
  const rad = (angle * Math.PI) / 180;
  const dx = Math.cos(rad);
  const dy = Math.sin(rad);
  const taps = len * 2 + 1;
  const inv = 1 / taps;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let sum = 0;
      for (let k = -len; k <= len; k++) {
        sum += sampleAt(src, w, h, x + dx * k, y + dy * k);
      }
      dst[y * w + x] = sum * inv;
    }
  }
}

/**
 * 把 src 按 PSF 卷一遍写进 dst。blur 用三趟盒式（半径 r 时 σ≈r/2），motion 用线段。
 * 两种都作用在亮度平面上，尺寸一致。
 */
function spread(src, dst, w, h, o, scale) {
  if (o.kind === "motion") {
    linePass(src, dst, w, h, Math.max(1, Math.round(o.radius * scale)), o.angle);
    return;
  }
  const br = Math.max(1, Math.round(o.radius * scale));
  boxPass(src, dst, w, h, br);
  boxPass(dst, SCR_B, w, h, br);
  boxPass(SCR_B, dst, w, h, br);
}

// ---- 缩图 / 放大：只搬亮度，够用且便宜 ----

function shrink(src, sw, sh, dw, dh) {
  const out = new Float32Array(dw * dh);
  const kx = sw / dw;
  const ky = sh / dh;
  for (let y = 0; y < dh; y++) {
    const y0 = Math.floor(y * ky);
    const y1 = Math.max(y0 + 1, Math.min(sh, Math.floor((y + 1) * ky)));
    for (let x = 0; x < dw; x++) {
      const x0 = Math.floor(x * kx);
      const x1 = Math.max(x0 + 1, Math.min(sw, Math.floor((x + 1) * kx)));
      let sum = 0;
      let n = 0;
      for (let yy = y0; yy < y1; yy++) {
        for (let xx = x0; xx < x1; xx++) {
          sum += src[yy * sw + xx];
          n++;
        }
      }
      out[y * dw + x] = n ? sum / n : src[y0 * sw + x0];
    }
  }
  return out;
}

/**
 * 去模糊主函数。
 * 返回 { touched, iterations, work }，work 是实际反卷积用的工作尺寸。
 */
export function deconvolve(data, width, height, opts) {
  const o = normalize(opts);
  if (isIdentity(o) || width < 3 || height < 3) return { touched: 0, iterations: 0, work: 0 };

  const n = width * height;
  const luma = new Float32Array(n);
  for (let i = 0, p = 0; i < n; i++, p += 4) {
    luma[i] = 0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2];
  }

  // 工作尺寸：短边不超过 WORK_SHORT，长边等比
  const short = Math.min(width, height);
  const scale = short > WORK_SHORT ? WORK_SHORT / short : 1;
  const ww = Math.max(3, Math.round(width * scale));
  const wh = Math.max(3, Math.round(height * scale));
  const small = scale < 1 ? shrink(luma, width, height, ww, wh) : luma.slice();

  // 预平滑：拿掉一点噪点再反推，否则每轮迭代都在放大颗粒
  ensure(ww * wh);
  let obs = small;
  if (o.denoise > 0.5) {
    const br = Math.max(1, Math.round((o.denoise / 100) * 2));
    boxPass(small, SCR_A, ww, wh, br);
    obs = SCR_A;
  }

  // RL 迭代。est 与 buf 是两块工作缓冲，conv / ratio 复用 SCR_B 与 HSC 那块命名空间。
  let est = Float32Array.from(obs);
  const conv = new Float32Array(ww * wh);
  const ratio = new Float32Array(ww * wh);
  const corr = new Float32Array(ww * wh);

  for (let it = 0; it < o.iterations; it++) {
    spread(est, conv, ww, wh, o, scale);
    let change = 0;
    for (let i = 0; i < conv.length; i++) {
      const c = conv[i] > EPS ? conv[i] : EPS;
      const r = obs[i] / c;
      ratio[i] = r > MAX_RATIO ? MAX_RATIO : r;
    }
    spread(ratio, corr, ww, wh, o, scale);
    for (let i = 0; i < est.length; i++) {
      const v = est[i] * corr[i];
      const next = v < 0 ? 0 : v > 255 ? 255 : v;
      change += Math.abs(next - est[i]);
      est[i] = next;
    }
    // 已经不再变化就提前收手：再迭代只会放大噪点
    if (change / est.length < 0.002) break;
  }

  // 增益场放大回原分辨率，再按比例乘回三通道
  const k = o.strength / 100;
  let touched = 0;
  for (let y = 0; y < height; y++) {
    const sy = wh === height ? y : (y * wh) / height;
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      const p = i * 4;
      if (data[p + 3] === 0) continue;
      const want = sampleAt(est, ww, wh, (x * ww) / width, sy);
      const have = luma[i];
      const mul = 1 + ((want + EPS) / (have + EPS) - 1) * k;
      if (!(mul > 0.02) || Math.abs(mul - 1) < 0.004) continue;
      const r = have * mul;
      // 比例乘，色相不动；亮度按新值走
      const g0 = data[p] + data[p + 1] + data[p + 2];
      if (g0 < 3) continue;
      const f = r / (have + EPS);
      data[p] = clamp(data[p] * f, 0, 255);
      data[p + 1] = clamp(data[p + 1] * f, 0, 255);
      data[p + 2] = clamp(data[p + 2] * f, 0, 255);
      touched++;
    }
  }

  return { touched, iterations: o.iterations, work: ww };
}
