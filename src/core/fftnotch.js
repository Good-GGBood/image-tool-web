/**
 * 频域陷波：把画面里**全局一致的周期性干扰**掐掉。
 *
 * 扫描仪的走纸条纹、打印机的 banding、纱窗/网格造成的摩尔纹、某些手机的
 * 卷帘频闪 —— 这些毛病有同一个特征：**它们在频率域里是孤立的一对亮点**。
 * 真实内容（纹理、边缘、毛发）的能量摊在整片频谱上，衰减是平滑的；周期性干扰
 * 只占一个很窄的频率，亮得像一根针扎在平滑的坡上。
 *
 * 所以判据不是「这块多花」，而是「这个频率上的能量，比它周围八个邻居高多少倍」。
 * 跟已有的几项分工：
 *   destripe  整行/整列一起偏亮偏暗 —— 只看行/列的平均值，横平竖直。
 *   descreen  印刷网点的网纹 —— 用「平移一个网点距离还长得像自己」的空间相关性。
 *   deband    8 位量化留下的色带台阶 —— 纯色调问题，跟频率无关。
 *   fftnotch  任何方向的窄带干扰，只要它**全局相位一致**：斜的、多个同时、带谐波的。
 *             空间方法做不到「斜着的一对频率」，这是它独立存在的理由。
 *
 * 三步：
 *   1. 亮度平面 → Hann 窗 → 补零到 2 的幂 → 二维 FFT → 对数幅度谱。
 *      窗只用来**找峰**（不让画面边缘的强跳变漏得到处都是），不参与定量。
 *   2. 对每个候选峰，用 Goertzel 在**未加窗**的平面上做直接投影，得到该频率的
 *      精确复幅度；再在邻域里做几步黄金分割，把频率从「格点」细化到格点之间。
 *   3. 减掉这个正弦：`x - Σ (2/n)(Re A·cosθ - Im A·sinθ)`。
 *      这就是「把那个 bin 置零再反变换」的闭式解 —— 一个被置零的 bin 反变换回去
 *      就是一条正弦，减掉它，等于做了陷波，但省掉一整个反变换。
 *
 * 为什么不用「遮罩频谱 + 反变换」：那样要多做一次全分辨率二维 FFT（约 +500 ms），
 * 还要 2×8 字节 × 补零面积的复数数组。这里只有一次正变换 + 每峰一次 O(n) 投影。
 *
 * 上游参考：npm `fft.js`（MIT，Dmitry Ivanov）是基数 4 的 1D 实现，用普通 Array 存。
 * 这里取它「预计算旋转因子表 + 位反转置换」的结构，改基数 2 + Float64Array，
 * 因为 V8 的浮点快路径是双精度 —— 实测 Float32 反而慢 30%。
 * 没有直接装依赖：项目里所有算法都是 core 里自带的，不引运行时包。
 *
 * 能测准什么：干扰是**全局相位一致**的正弦。手机拍纱窗时手一抖，相位就散了，
 * 这时候减掉一个全局正弦反而会在局部留下反向的残影 —— 那种情况要先做 descreen。
 */

export const DEFAULT = {
  amount: 0, // 强度 0–100，0 = 不动（逐字节原样）
  sensitivity: 45, // 灵敏度：峰要比周围八邻域的中位数高多少「档」，40 ≈ 2.5 倍
  minPeriod: 4, // 最短周期（原图像素）：比这更密的波动当纹理，不当干扰
  maxSpikes: 12, // 最多掐几处，防止把整片频谱都当成干扰
};

export const MIN_PERIOD = 2;
export const MAX_PERIOD = 256;

/** 补零后的工作面积上限。超过就按整数步长抽稀，省内存也省时间。 */
const MAX_AREA = 2500000;

/** 低到这个半径以内的频率是「画面本身」，一律不碰。 */
const SNIFF_RATIO = 1;

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const num = (v, fb) => {
  if (v === "" || v === null || v === undefined) return fb;
  const n = Number(v);
  return Number.isFinite(n) ? n : fb;
};

export function normalize(opts) {
  const o = opts ?? {};
  return {
    amount: clamp(num(o.amount, DEFAULT.amount), 0, 100),
    sensitivity: clamp(num(o.sensitivity, DEFAULT.sensitivity), 0, 100),
    minPeriod: clamp(num(o.minPeriod, DEFAULT.minPeriod), MIN_PERIOD, MAX_PERIOD),
    maxSpikes: clamp(Math.round(num(o.maxSpikes, DEFAULT.maxSpikes)), 1, 32),
  };
}

export function isIdentity(opts) {
  return normalize(opts).amount <= 0;
}

export function nextPow2(n) {
  let p = 1;
  while (p < n) p <<= 1;
  return p;
}

/* ---------------- 二维 FFT（基数 2，原地，Float64Array） ---------------- */

/** 旋转因子表：一半长度的 (cos, sin) 交替，跟 fft.js 的 table 同一个排法。 */
function twiddles(n) {
  const half = n >> 1;
  const t = new Float64Array(half * 2);
  for (let i = 0; i < half; i++) {
    const a = (-2 * Math.PI * i) / n;
    t[i * 2] = Math.cos(a);
    t[i * 2 + 1] = Math.sin(a);
  }
  return t;
}

function bitrev(n) {
  const bits = Math.round(Math.log2(n));
  const rev = new Uint32Array(n);
  for (let i = 0; i < n; i++) {
    let r = 0;
    for (let b = 0; b < bits; b++) if (i & (1 << b)) r |= 1 << (bits - 1 - b);
    rev[i] = r;
  }
  return rev;
}

function fft1d(re, im, off, stride, n, tw, rev, inverse) {
  for (let i = 0; i < n; i++) {
    const j = rev[i];
    if (j > i) {
      const a = off + i * stride;
      const b = off + j * stride;
      const tr = re[a];
      re[a] = re[b];
      re[b] = tr;
      const ti = im[a];
      im[a] = im[b];
      im[b] = ti;
    }
  }
  const sg = inverse ? -1 : 1;
  for (let len = 2; len <= n; len <<= 1) {
    const half = len >> 1;
    const step = n / len;
    for (let i = 0; i < n; i += len) {
      let k = 0;
      for (let j = 0; j < half; j++, k += step) {
        const wr = tw[k * 2];
        const wi = sg * tw[k * 2 + 1];
        const a = off + (i + j) * stride;
        const b = off + (i + j + half) * stride;
        const xr = re[b] * wr - im[b] * wi;
        const xi = re[b] * wi + im[b] * wr;
        re[b] = re[a] - xr;
        im[b] = im[a] - xi;
        re[a] += xr;
        im[a] += xi;
      }
    }
  }
}

/** 二维 FFT：先按行，再按列。inverse 时**不做** 1/n 归一化，调用方自己乘。 */
export function fft2d(re, im, w, h, inverse = false) {
  const twW = twiddles(w);
  const revW = bitrev(w);
  for (let y = 0; y < h; y++) fft1d(re, im, y * w, 1, w, twW, revW, inverse);
  const twH = twiddles(h);
  const revH = bitrev(h);
  for (let x = 0; x < w; x++) fft1d(re, im, x, w, h, twH, revH, inverse);
}

/* ---------------- 取亮度平面 ---------------- */

/**
 * 把 RGBA 抽成亮度平面。步长大于 1 时做**区域平均**而不是抽点 ——
 * 抽点会把高频混叠成假峰，区域平均是低通，假峰少得多。
 */
function lumaWorking(data, w, h, capArea) {
  let stride = 1;
  while (nextPow2(Math.ceil(w / stride)) * nextPow2(Math.ceil(h / stride)) > capArea) stride++;
  const sw = Math.max(2, Math.floor(w / stride));
  const sh = Math.max(2, Math.floor(h / stride));
  const plane = new Float64Array(sw * sh);
  if (stride === 1) {
    for (let y = 0; y < sh; y++) {
      for (let x = 0; x < sw; x++) {
        const i = (y * w + x) * 4;
        plane[y * sw + x] = 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
      }
    }
  } else {
    for (let y = 0; y < sh; y++) {
      for (let x = 0; x < sw; x++) {
        let sum = 0;
        let cnt = 0;
        for (let dy = 0; dy < stride; dy++) {
          const sy = y * stride + dy;
          if (sy >= h) break;
          for (let dx = 0; dx < stride; dx++) {
            const sx = x * stride + dx;
            if (sx >= w) break;
            const i = (sy * w + sx) * 4;
            sum += 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
            cnt++;
          }
        }
        plane[y * sw + x] = cnt ? sum / cnt : 0;
      }
    }
  }
  return { plane, width: sw, height: sh, stride };
}

/* ---------------- 找峰 ---------------- */

/** (kx, ky) 是不是半径 r 的方形邻域里的唯一极大（环绕取，平局也算不是）。 */
function isLocalMax(lm, pw, ph, kx, ky, r) {
  const self = lm[ky * pw + kx];
  for (let dy = -r; dy <= r; dy++) {
    for (let dx = -r; dx <= r; dx++) {
      if (!dx && !dy) continue;
      const x = (kx + dx + pw) % pw;
      const y = (ky + dy + ph) % ph;
      if (lm[y * pw + x] > self) return false;
    }
  }
  return true;
}

/**
 * 在亮度平面里找「孤立尖峰」。
 * 返回的频率是**分析网格**上的 cycles/pixel；调用方再换算到原图。
 * 半径 rMin 以内的低频不参与 —— 那是画面本身的明暗结构，不是干扰。
 */
export function findPeaks(plane, w, h, opts = {}) {
  const o = normalize(opts);
  const pw = nextPow2(w);
  const ph = nextPow2(h);
  const n = pw * ph;
  const re = new Float64Array(n);
  const im = new Float64Array(n);

  // Hann 窗：只为了压住边界跳变造成的频谱泄漏，不参与后面的定量
  const wx = new Float64Array(w);
  const wy = new Float64Array(h);
  for (let x = 0; x < w; x++) wx[x] = 0.5 - 0.5 * Math.cos((2 * Math.PI * (x + 0.5)) / w);
  for (let y = 0; y < h; y++) wy[y] = 0.5 - 0.5 * Math.cos((2 * Math.PI * (y + 0.5)) / h);
  for (let y = 0; y < h; y++) {
    const wyv = wy[y];
    for (let x = 0; x < w; x++) re[y * pw + x] = plane[y * w + x] * wyv * wx[x];
  }

  fft2d(re, im, pw, ph, false);

  // 对数幅度谱（环绕居中：频率 (kx, ky) 与 (kx-pw, ky-ph) 是同一条正弦的两个 bin）
  const lm = new Float32Array(n);
  let maxLm = 0;
  for (let i = 0; i < n; i++) {
    const v = Math.log(1 + Math.sqrt(re[i] * re[i] + im[i] * im[i]));
    lm[i] = v;
    if (v > maxLm) maxLm = v;
  }

  // 频率门：两头都要挡。
  //   下界 —— 太低的频率是画面本身的明暗结构（整体亮暗、大片渐变），一律不碰。
  //   上界 —— 周期比 minPeriod 还密的波动是纹理（发丝、布纹），也不碰。
  //
  // 一律换算成 **cycles/pixel** 再比，不能拿 bin 序号直接比：x 补到 pw、y 补到 ph，
  // 两个轴的 bin 尺度不一样。混着比会同时犯两个错 —— 实测既把 8 px 的竖条纹漏掉，
  // 又把 y 方向 3.56 px 的量化噪声放进来。
  const fLow = 3 / Math.max(pw, ph);
  const fHigh = 1 / o.minPeriod;

  // 粗筛线：只在**中高频带**（频率高过 fLow）里取 99% 分位。
  // 全域取分位会被直流那一坨带偏 —— 它的对数幅度比一条干净的条纹峰还高，
  // 拿它当基准会把门抬到峰上面去（实测 gate 落到 0、候选 0 个）。
  let bandCount = 0;
  let bandMin = Infinity;
  let bandMax = 0;
  let bandMagSum = 0;
  for (let ky = 0; ky < ph; ky++) {
    const fy = ky <= ph / 2 ? ky : ky - ph;
    for (let kx = 0; kx < pw; kx++) {
      const fx = kx <= pw / 2 ? kx : kx - pw;
      if (Math.hypot(fx / pw, fy / ph) < fLow) continue;
      const v = lm[ky * pw + kx];
      bandCount++;
      bandMagSum += Math.sqrt(re[ky * pw + kx] * re[ky * pw + kx] + im[ky * pw + kx] * im[ky * pw + kx]);
      if (v < bandMin) bandMin = v;
      if (v > bandMax) bandMax = v;
    }
  }
  const bandSpan = bandMax - bandMin || 1;
  const BUCKETS = 512;
  const hist = new Uint32Array(BUCKETS);
  for (let ky = 0; ky < ph; ky++) {
    const fy = ky <= ph / 2 ? ky : ky - ph;
    for (let kx = 0; kx < pw; kx++) {
      const fx = kx <= pw / 2 ? kx : kx - pw;
      if (Math.hypot(fx / pw, fy / ph) < fLow) continue;
      const v = lm[ky * pw + kx];
      hist[Math.min(BUCKETS - 1, ((v - bandMin) / bandSpan) * BUCKETS) | 0]++;
    }
  }
  let want = Math.max(8, (bandCount * 0.01) | 0);
  let gate = bandMin;
  for (let b = BUCKETS - 1; b >= 0; b--) {
    if (want <= 0) break;
    want -= hist[b];
    gate = bandMin + (b / BUCKETS) * bandSpan;
  }

  // 灵敏度越高，门槛越低（越敢掐）。这个门对比的是「这个 bin 的幅度比起整片频谱的
  // 平均幅度高多少个数量级」（自然对数），跟频率落在哪个 bin 上无关。
  //   0 档 7.0（1100 倍）  45 档 5.2（180 倍）  100 档 3.0（20 倍）
  const need = 7.0 - (o.sensitivity / 100) * 4.0;

  // 判据用**全局比值**，不用局部环中位数。
  //
  // 局部环中位数看着更讲究，实际有个硬缺陷：Hann 窗在**整数 bin** 上的泄漏恰好是 0
  // （窗的谱只有 -1/0/+1 三根），在 bin 之间是 −48 dB。于是「频率正好落在格点上」
  // 的条纹会显得比「落在格点之间」的强三个数量级（实测 11.7 对 5.5），而真实的
  // 周期性干扰几乎永远不在格点上 —— 拿环中位数当门槛，斜条纹会被自己的主瓣挡住。
  //
  // 改用「这个 bin 的幅度 ÷ 整片频谱的平均幅度」：干净条纹约 3100–5400 倍，
  // 棋盘格 1900 倍，而量化噪声、渐变台阶这类非周期结构只有 120–250 倍。
  // 参考线：**中高频带**的平均幅度，跟频率门同一片区域。
  //
  // 不能把直流算进来：整幅图的平均亮度全落在直流上，图越亮平均值越高，
  // 同一条干扰在亮底上就会被判成「不够强」而漏掉。带上直流去比，等于把
  // 亮度混进了信噪比。只在「会参与判定的那片频谱」里取平均才是干净的。
  const ampRef = Math.log(1 + bandMagSum / Math.max(1, bandCount));

  const cands = [];
  for (let ky = 0; ky < ph; ky++) {
    const fy = ky <= ph / 2 ? ky : ky - ph;
    for (let kx = 0; kx < pw; kx++) {
      const i = ky * pw + kx;
      if (lm[i] < gate) continue;
      const fx = kx <= pw / 2 ? kx : kx - pw;
      const fm = Math.hypot(fx / pw, fy / ph);
      if (fm < fLow || fm > fHigh || fm > 0.4999) continue;
      // 必须是 5×5 邻域里的唯一极大。Hann 窗的主瓣本来就有 ±1 个 bin 宽，
      // 光看八邻域会把**同一个峰**的主瓣边缘也当成独立尖峰（实测一条 8 px
      // 竖条纹被拆成 8 处「干扰」）。半径 2 把整个主瓣算作一处。
      if (!isLocalMax(lm, pw, ph, kx, ky, 2)) continue;
      const score = lm[i] - ampRef;
      if (score < need) continue;
      // 抛物线插值：把峰值从格点挪到格点之间。窗的峰顶在对数幅度上近似抛物线，
      // 拿左右各一格就能解出偏移量，不用额外做投影。
      // 两个保险：只在上凸（分母为负）时才算，且偏移**永远不许跨过一个格点** ——
      // 邻域近零时这个式子是纯噪声，算出来会正好 ±0.5，把频率甩到隔壁 bin 上。
      const lxm = lm[ky * pw + ((kx - 1 + pw) % pw)];
      const lxp = lm[ky * pw + ((kx + 1) % pw)];
      const dnm = lxm - 2 * lm[i] + lxp;
      const ox = dnm < -1e-9 ? clamp((0.5 * (lxm - lxp)) / dnm, -0.45, 0.45) : 0;
      const lym = lm[((ky - 1 + ph) % ph) * pw + kx];
      const lyp = lm[((ky + 1) % ph) * pw + kx];
      const dyn = lym - 2 * lm[i] + lyp;
      const oy = dyn < -1e-9 ? clamp((0.5 * (lym - lyp)) / dyn, -0.45, 0.45) : 0;
      cands.push({
        kx,
        ky,
        kxFrac: fx / pw,
        kyFrac: fy / ph,
        fx: fx + ox,
        fy: fy + oy,
        score,
      });
    }
  }

  // 强的在前，做非极大值抑制（同一条正弦的两个镜像 bin 只留一个）
  cands.sort((a, b) => b.score - a.score);
  const kept = [];
  for (const c of cands) {
    if (kept.length >= o.maxSpikes) break;
    let near = false;
    for (const k of kept) {
      if (Math.abs(k.fx - c.fx) <= 1 && Math.abs(k.fy - c.fy) <= 1) { near = true; break; }
      if (Math.abs(k.fx + c.fx) <= 1 && Math.abs(k.fy + c.fy) <= 1) { near = true; break; }
    }
    if (near) continue;
    kept.push(c);
  }

  // 频率验证：抛物线只是猜测，在真实平面（未加窗、已去直流）上各投一次，
  // 谁的 |X| 大就用谁。这样细化**永远不会比格点更差** —— 邻近的直流泄漏
  // 会把抛物线带偏（实测周期 32 px 的弱峰被估成 28.4 px），这一步兜住。
  for (const k of kept) {
    const binFx = k.kxFrac; // 见下：格点频率，用候选自己的 bin 坐标，不用四舍五入去猜
    const binFy = k.kyFrac;
    const fineFx = k.fx / pw;
    const fineFy = k.fy / ph;
    const a = projectAt(plane, w, h, binFx, binFy);
    const ma = Math.sqrt(a.re * a.re + a.im * a.im);
    const b = projectAt(plane, w, h, fineFx, fineFy);
    const mb = Math.sqrt(b.re * b.re + b.im * b.im);
    if (mb > ma) {
      k.fx = fineFx;
      k.fy = fineFy;
      k.mag = mb;
      k.re = b.re;
      k.im = b.im;
    } else {
      k.fx = binFx;
      k.fy = binFy;
      k.mag = ma;
      k.re = a.re;
      k.im = a.im;
    }
  }

  return {
    peaks: kept.map((c) => ({
      // 已经是 cycles / 分析网格像素（k.fx 在验证那一步就换算过了）
      fx: c.fx,
      fy: c.fy,
      score: c.score,
      mag: c.mag,
      // 已经在这一频率上投过一次了，调用方直接用，别再算一遍
      re: c.re,
      im: c.im,
    })),
    width: w,
    height: h,
    padded: [pw, ph],
    gate,
    scale: maxLm,
    gateSpan: bandSpan,
    candidates: cands.length,
  };
}

/**
 * 在平面上把频率 (fx, fy) 的复幅度直接投影出来（cycles/pixel，不要求是格点）。
 *
 *   X = Σ x·e^{-iθ}，θ = 2π(fx·x + fy·y)
 *
 * 用分离的 cos/sin 表 + 和角公式，避免每像素两次三角函数调用。
 * **先把均值减掉**：直流分量在非格点频率上的求和不为 0，会偏进幅度里
 * （实测能让幅度虚高 3%）。
 */
export function projectAt(plane, w, h, fx, fy) {
  const cx = new Float64Array(w);
  const sx = new Float64Array(w);
  const cy = new Float64Array(h);
  const sy = new Float64Array(h);
  for (let x = 0; x < w; x++) {
    const a = 2 * Math.PI * fx * x;
    cx[x] = Math.cos(a);
    sx[x] = Math.sin(a);
  }
  for (let y = 0; y < h; y++) {
    const a = 2 * Math.PI * fy * y;
    cy[y] = Math.cos(a);
    sy[y] = Math.sin(a);
  }
  let mean = 0;
  for (let i = 0; i < w * h; i++) mean += plane[i];
  mean /= w * h;

  let ar = 0;
  let ai = 0;
  for (let y = 0; y < h; y++) {
    const cr = cy[y];
    const ci = sy[y];
    const row = y * w;
    for (let x = 0; x < w; x++) {
      // θ = ax + ay → cosθ = cx·cy - sx·sy，sinθ = sx·cy + cx·sy
      const c = cx[x];
      const s = sx[x];
      const ct = c * cr - s * ci;
      const st = s * cr + c * ci;
      const v = plane[row + x] - mean;
      ar += v * ct;
      ai -= v * st;
    }
  }
  return { re: ar, im: ai };
}

/**
 * 一次遍历同时求出 R/G/B 三个通道在频率 (fx, fy) 上的复幅度。
 *
 * 同一条物理干扰落在三个通道上的**强度不同**（彩色摩尔纹就是典型），但频率和相位
 * 是同一个，所以三张 cos/sin 表共用，只是各累加各的。
 * 一样先减每通道自己的均值。
 */
function projectRgb(data, w, h, fx, fy) {
  const cx = new Float64Array(w);
  const sx = new Float64Array(w);
  const cy = new Float64Array(h);
  const sy = new Float64Array(h);
  for (let x = 0; x < w; x++) {
    const a = 2 * Math.PI * fx * x;
    cx[x] = Math.cos(a);
    sx[x] = Math.sin(a);
  }
  for (let y = 0; y < h; y++) {
    const a = 2 * Math.PI * fy * y;
    cy[y] = Math.cos(a);
    sy[y] = Math.sin(a);
  }
  let mr = 0;
  let mg = 0;
  let mb = 0;
  for (let i = 0; i < w * h; i++) {
    mr += data[i * 4];
    mg += data[i * 4 + 1];
    mb += data[i * 4 + 2];
  }
  const n = w * h;
  mr /= n;
  mg /= n;
  mb /= n;

  const acc = [0, 0, 0, 0, 0, 0]; // ar, ai × 3
  for (let y = 0; y < h; y++) {
    const cr = cy[y];
    const ci = sy[y];
    const row = y * w;
    for (let x = 0; x < w; x++) {
      const c = cx[x];
      const s = sx[x];
      const ct = c * cr - s * ci;
      const st = s * cr + c * ci;
      const i = (row + x) * 4;
      const vr = data[i] - mr;
      const vg = data[i + 1] - mg;
      const vb = data[i + 2] - mb;
      acc[0] += vr * ct;
      acc[1] -= vr * st;
      acc[2] += vg * ct;
      acc[3] -= vg * st;
      acc[4] += vb * ct;
      acc[5] -= vb * st;
    }
  }
  return {
    r: { re: acc[0], im: acc[1] },
    g: { re: acc[2], im: acc[3] },
    b: { re: acc[4], im: acc[5] },
  };
}

/* ---------------- 主函数 ---------------- */

/**
 * 去掉周期性干扰。返回**同尺寸**新数组。
 *
 * 输出尺寸恒等于输入（`pipeline.js` 的 px 链契约）。
 */
export function fftnotch(data, width, height, opts) {
  const w = Math.max(1, Math.floor(width));
  const h = Math.max(1, Math.floor(height));
  const out = new Uint8ClampedArray(w * h * 4);
  if (!data || data.length < w * h * 4) return out;

  const o = normalize(opts);
  if (isIdentity(o)) {
    out.set(data.subarray(0, out.length));
    return out;
  }

  const work = lumaWorking(data, w, h, MAX_AREA);
  // minPeriod 是**原图**像素，分析网格抽稀过就得跟着缩，否则大图会把 4–8 px 的
  // 干扰整片漏掉（stride=2 时网格上的 4 px 已经是原图的 8 px 了）。
  const found = findPeaks(work.plane, work.width, work.height, {
    ...o,
    minPeriod: Math.max(MIN_PERIOD, o.minPeriod / work.stride),
  });
  if (!found.peaks.length) {
    out.set(data.subarray(0, out.length));
    return out;
  }

  // 分析网格上的频率 → 原图像素上的频率（cycles/px 不变，因为周期是按像素算的）
  // 每个峰在**原图全分辨率**上逐通道投一次。
  //
  // 只估亮度再三个通道一起减，对纯色条纹会剩 28%（G 的亮度权重是 0.7152）——
  // 彩色摩尔纹正是这种情况。一次遍历同时累加三个通道，代价约等于只投亮度。
  const freqs = [];
  for (const p of found.peaks) {
    const fx = p.fx / work.stride;
    const fy = p.fy / work.stride;
    const rgb = projectRgb(data, w, h, fx, fy);
    freqs.push({ fx, fy, ...rgb });
  }

  // 减掉的量：delta(x,y) = Σ (2/n)(Re A·cosθ - Im A·sinθ)，θ = 2π(fx·x + fy·y)
  const gain = (o.amount / 100) * (2 / (w * h));
  const K = freqs.length;
  const coef = new Float64Array(K * 6);
  for (let k = 0; k < K; k++) {
    coef[k * 6] = freqs[k].r.re * gain;
    coef[k * 6 + 1] = freqs[k].r.im * gain;
    coef[k * 6 + 2] = freqs[k].g.re * gain;
    coef[k * 6 + 3] = freqs[k].g.im * gain;
    coef[k * 6 + 4] = freqs[k].b.re * gain;
    coef[k * 6 + 5] = freqs[k].b.im * gain;
  }
  const cosX = [];
  const sinX = [];
  const cosY = [];
  const sinY = [];
  for (let k = 0; k < K; k++) {
    const cx = new Float64Array(w);
    const sx = new Float64Array(w);
    const cy = new Float64Array(h);
    const sy = new Float64Array(h);
    for (let x = 0; x < w; x++) {
      const a = 2 * Math.PI * freqs[k].fx * x;
      cx[x] = Math.cos(a);
      sx[x] = Math.sin(a);
    }
    for (let y = 0; y < h; y++) {
      const a = 2 * Math.PI * freqs[k].fy * y;
      cy[y] = Math.cos(a);
      sy[y] = Math.sin(a);
    }
    cosX.push(cx); sinX.push(sx); cosY.push(cy); sinY.push(sy);
  }

  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      let dr = 0;
      let dg = 0;
      let db = 0;
      for (let k = 0; k < K; k++) {
        const cx = cosX[k][x];
        const sxx = sinX[k][x];
        const cy = cosY[k][y];
        const syy = sinY[k][y];
        // cos(ax+ay) 与 sin(ax+ay)
        const c = cx * cy - sxx * syy;
        const s = sxx * cy + cx * syy;
        const o6 = k * 6;
        dr += coef[o6] * c - coef[o6 + 1] * s;
        dg += coef[o6 + 2] * c - coef[o6 + 3] * s;
        db += coef[o6 + 4] * c - coef[o6 + 5] * s;
      }
      const i = (row + x) * 4;
      out[i] = data[i] - dr;
      out[i + 1] = data[i + 1] - dg;
      out[i + 2] = data[i + 2] - db;
      out[i + 3] = data[i + 3];
    }
  }
  return out;
}

/** 面板读数：当前画面里还剩几处强周期干扰、各自的周期。 */
export function analyze(data, width, height, opts) {
  const w = Math.max(1, Math.floor(width));
  const h = Math.max(1, Math.floor(height));
  if (!data || data.length < w * h * 4) return { peaks: [], width: w, height: h, stride: 1 };
  const o = normalize(opts);
  const work = lumaWorking(data, w, h, MAX_AREA);
  const found = findPeaks(work.plane, work.width, work.height, {
    ...o,
    minPeriod: Math.max(MIN_PERIOD, o.minPeriod / work.stride),
  });
  return {
    peaks: found.peaks.map((p) => {
      const fx = p.fx / work.stride;
      const fy = p.fy / work.stride;
      const f = Math.sqrt(fx * fx + fy * fy);
      return {
        period: f > 1e-9 ? 1 / f : Infinity,
        angle: (Math.atan2(fy, fx) * 180) / Math.PI,
        score: p.score,
        fx,
        fy,
      };
    }),
    width: w,
    height: h,
    stride: work.stride,
    candidates: found.candidates,
  };
}

export function describe(opts) {
  const o = normalize(opts);
  if (isIdentity(o)) return "还没滤 —— 画面保持原样";
  return `滤掉周期性干扰 ${o.amount}% · 最短周期 ${o.minPeriod} px · 最多 ${o.maxSpikes} 处`;
}
