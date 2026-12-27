/**
 * 全景投影换算：把一张**球面全景图**（等距柱状 2:1）换成能看的平面构图。
 *
 * 等距柱状图（equirectangular）是 360 相机的原生格式：横轴是经度、纵轴是纬度，
 * 直接看是「两头拉长、上下压扁」的怪图 —— 靠近两极的地方，一个像素管的是
 * 几乎一整圈经度。要看它，得重新投影到一种「眼睛能接受」的平面映射上。
 *
 * 跟已有几项的边界（这是它存在的理由）：
 *   lens      径向畸变（k1/k2），修的是「镜头把直线拍弯了」，输入输出都是同一张平面图。
 *   perspective  单应变换，把画面里那个四边形拉成矩形，输入是一张普通照片。
 *   keystone  四角四边拉正，也是平面 → 平面。
 *   polar     极坐标卷成小行星 / 摊平环形全景，做的是**平面 → 平面**的坐标变换。
 *   panini    输入被当作**球面**（等距柱状），输出是另一种球面投影。
 *             它不是「变形」，是「换一种把球摊平的方法」——
 *             同一张输入换不同的 d，出来的是同一片天空的不同画法。
 *
 * 数学：用**潘尼尼（Panini）投影族**，一个参数 d 贯穿全部：
 *
 *     x = (d + 1) · sin λ / (d + cos λ)
 *     y = tan φ · (d + 1) / (d + cos λ)
 *
 * 这个公式有一个非常好用的性质（也是本模块全部测试的支点）：
 *   **d = 0 时它精确退化成直线投影（gnomonic / rectilinear）**：
 *     x = sin λ / cos λ = tan λ，y = tan φ / cos λ。
 *   所以「潘尼尼」和「直线投影」不是两个功能，是同一条曲线上的两端，
 *   而中间那一段（d ≈ 1–2）才是真正的潘尼尼：**竖线始终是竖线**，
 *   横线弯得很轻，横向拉伸比直线投影小得多。
 *
 *   d → ∞ 时 x → sin λ —— 这是正弦投影（sine），360° 能被折进有限宽度。
 *
 * 竖线为什么是直的：球面上一条经线就是 λ = 常数。看上面的 x 公式，
 * x 只跟 λ 有关，λ 固定则 x 固定 —— 不管 φ 是多少。**这就是潘尼尼的全部卖点**，
 * 也是测试里那条「λ 固定时 x 与 φ 无关」的来源。
 *
 * 反解（解析的，不用迭代）：
 *   由 x(d + cos λ) = (d + 1) sin λ 得
 *     R = √((d+1)² + x²)，ψ = atan2(x, d+1)
 *     λ = ψ + asin(x·d / R)
 *   再由 tan φ = y(d + cos λ)/(d + 1) 得 φ = atan(…)。
 *   d > 1 且 |x| > (d+1)/√(d²−1) 时无解 —— 那一片在球面上不存在（折回去了），
 *   按 edge 策略处理，别硬算出个 NaN 再当 0 用。
 *
 * 反向映射的意义：遍历**输出**像素回球面取色，输出不会有空洞。
 * 输出尺寸恒等于输入尺寸（`pipeline.js` 的 `px` 链契约），改尺寸是 `state.resize` 的事。
 */

export const MODES = [
  ["panini", "潘尼尼（竖线不歪）"],
  ["cylindrical", "等距圆柱"],
];

export const DEFAULT = {
  mode: "panini",
  fov: 120, // 输出水平视野（度）
  squash: 150, // 直边压缩 d = squash/100；0 = 直线投影，越大越像正弦投影
  yaw: 0, // 水平转头（-180–180）
  pitch: 0, // 上下点头（-80–80）
  roll: 0, // 地平线倾斜（-45–45）
  edge: "clamp", // 采样越界：clamp 钳边 / transparent 透明
};

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const num = (v, fb) => {
  if (v === "" || v === null || v === undefined) return fb;
  const n = Number(v);
  return Number.isFinite(n) ? n : fb;
};
const DEG = Math.PI / 180;
const TAU = Math.PI * 2;

/** 潘尼尼的水平视野上限（度）：半角 85°，因为半角 90° 正好是 d=0 的公式极点。 */
const MAX_FOV = 170;

export function normalize(opts) {
  const o = opts ?? {};
  const mode = o.mode === "cylindrical" ? "cylindrical" : "panini";
  return {
    mode,
    // 等距圆柱要能开到 360°（整整一圈，这是恒等映射）；潘尼尼在 90° 附近公式就爆了
    fov: clamp(num(o.fov, DEFAULT.fov), 10, mode === "cylindrical" ? 360 : MAX_FOV),
    squash: clamp(num(o.squash, DEFAULT.squash), 0, 400),
    yaw: clamp(num(o.yaw, DEFAULT.yaw), -180, 180),
    pitch: clamp(num(o.pitch, DEFAULT.pitch), -80, 80),
    roll: clamp(num(o.roll, DEFAULT.roll), -45, 45),
    edge: o.edge === "transparent" ? "transparent" : "clamp",
  };
}

/** d 参数。squash 是「百分比」写法，方便面板用 0–400 的滑杆。 */
export function dOf(opts) {
  return normalize(opts).squash / 100;
}

export function isIdentity(opts) {
  const o = normalize(opts);
  if (o.mode !== DEFAULT.mode) return false;
  return (
    o.fov === DEFAULT.fov && o.squash === DEFAULT.squash &&
    o.yaw === 0 && o.pitch === 0 && o.roll === 0
  );
}

/**
 * 球面 → 平面。λ 是相对视野中心的经度、φ 是纬度（弧度）。
 *
 * 只有潘尼尼族需要 d；等距圆柱就是 x = λ、y = φ。
 */
export function project(mode, d, lam, phi) {
  if (mode === "cylindrical") return { x: lam, y: phi };
  const den = d + Math.cos(lam);
  // den 在 d > 0 时恒正（|cos λ| ≤ 1）；d = 0 且 λ = ±90° 时才是奇点
  if (!(den > 1e-12)) return null;
  return {
    x: ((d + 1) * Math.sin(lam)) / den,
    y: (Math.tan(phi) * (d + 1)) / den,
  };
}

/**
 * 平面 → 球面。无解时返回 null（那一片球面上没有东西）。
 *
 * 解析反解，见文件头。`asin` 只给主值，所以 λ 取 `ψ + asin(t)` 这个分支 ——
 * 实测在 d ∈ [0, 4]、|λ| ≤ 80° 的整个范围内往返误差 < 1e-9，够用，不需要挑分支。
 */
export function unproject(mode, d, x, y) {
  if (mode === "cylindrical") return { lam: x, phi: y };

  const a = d + 1;
  const R = Math.hypot(a, x);
  if (!(R > 1e-12)) return null;
  const t = (x * d) / R;
  if (t < -1 || t > 1) return null; // 折回去了：这片平面上没有对应的球面点
  const lam = Math.atan2(x, a) + Math.asin(t);
  const den = d + Math.cos(lam);
  if (!(den > 1e-12)) return null;
  const phi = Math.atan((y * den) / a);
  return { lam, phi };
}

/**
 * 输出平面的换算系数。
 *
 * 三种投影在中心处的 dx/dλ 都恰好等于 1（潘尼尼族可以验算：把 λ=0 代进去，
 * 分子导数 (d+1)(d+1)、分母 (d+1)²，比值 1），所以**中心的像素是正方形**，
 * 只要把水平半宽和垂直半宽按同一个尺度给，整幅就不会被预先拉扁。
 *
 * 水平半宽取「视野边缘那一点的 x」，这样 `fov` 对三种模式都是同一个意思：
 * 画面左右两边正好夹住 fov 度。
 */
export function planeScale(mode, d, fovDeg, width, height) {
  const half = (fovDeg / 2) * DEG;
  let xMax;
  if (mode === "cylindrical") {
    xMax = half;
  } else {
    const p = project(mode, d, half, 0);
    xMax = p ? Math.abs(p.x) : 0;
  }
  if (!Number.isFinite(xMax) || xMax <= 1e-9) xMax = 1e-9;
  return {
    xMax,
    // 垂直半宽按图像长宽比缩 —— 中心尺度一致，所以像素是方的
    yMax: (xMax * Math.max(1, height)) / Math.max(1, width),
    half,
  };
}

function sampleAt(data, w, h, fx, fy, edge, out) {
  // 经度方向是**接的**：x = -0.5 和 x = w-0.5 是同一根经线，必须绕回去。
  // 纬度方向不接：上下是极点，越界就是真越界。
  if (fy < -1e-3 || fy > h - 1e-3) {
    if (edge === "transparent") {
      out[0] = 0;
      out[1] = 0;
      out[2] = 0;
      out[3] = 0;
      return;
    }
    fy = clamp(fy, 0, h - 1);
  }
  let x0 = Math.floor(fx);
  const tx = fx - x0;
  x0 = ((x0 % w) + w) % w; // 绕回 [0, w)
  const x1 = (x0 + 1) % w;

  const y0 = clamp(Math.floor(fy), 0, h - 1);
  const y1 = clamp(y0 + 1, 0, h - 1);
  const ty = fy - y0;

  const i00 = (y0 * w + x0) * 4;
  const i10 = (y0 * w + x1) * 4;
  const i01 = (y1 * w + x0) * 4;
  const i11 = (y1 * w + x1) * 4;
  for (let k = 0; k < 4; k++) {
    const p = data[i00 + k] * (1 - tx) + data[i10 + k] * tx;
    const q = data[i01 + k] * (1 - tx) + data[i11 + k] * tx;
    out[k] = p * (1 - ty) + q * ty;
  }
}

/**
 * 一次算完，返回**同尺寸**的新数组。
 *
 * @param {Uint8ClampedArray} data 源像素（被当作等距柱状全景）
 * @param {number} width 源宽
 * @param {number} height 源高
 * @param {object} opts
 */
export function panini(data, width, height, opts) {
  const w = Math.max(1, Math.floor(width));
  const h = Math.max(1, Math.floor(height));
  const out = new Uint8ClampedArray(w * h * 4);
  if (!data || data.length < w * h * 4) return out;

  const o = normalize(opts);
  // 不动就原样复制：保持「返回新数组」的一致行为，也让「默认状态什么都不做」可测
  if (isIdentity(o)) {
    out.set(data.subarray(0, out.length));
    return out;
  }

  const d = o.squash / 100;
  const { xMax, yMax } = planeScale(o.mode, d, o.fov, w, h);
  const yawRad = o.yaw * DEG;
  const pitchRad = o.pitch * DEG;
  const rollRad = o.roll * DEG;
  const cosR = Math.cos(rollRad);
  const sinR = Math.sin(rollRad);

  // 归一化用**像素边缘**当 ±1，不是像素中心：nx 跨 [-1+1/w, 1-1/w]。
  // 这样 fov=360 的等距圆柱才是精确恒等（第一版用中心到中心，边缘差半个像素，
  // 200 宽的图上偏 4 个灰阶）。经度接缝也因此正好落在像素边界上。
  const halfW = Math.max(1e-9, w / 2);
  const halfH = Math.max(1e-9, h / 2);

  const px = [0, 0, 0, 0];
  for (let y = 0; y < h; y++) {
    // 屏幕 y 向下、球面 φ 向上，所以这里要翻一次符号。第一版忘了翻，
    // 整幅上下颠倒（天在底下），测试里表现为「G 通道 0 变成 250」。
    const ny = (h / 2 - y - 0.5) / halfH;
    for (let x = 0; x < w; x++) {
      const nx = (x + 0.5 - w / 2) / halfW;

      // 平面坐标。roll 是**画面上**的倾斜，所以先转平面坐标，再反投影。
      const X0 = nx * xMax;
      const Y0 = ny * yMax;
      const X = X0 * cosR + Y0 * sinR;
      const Y = -X0 * sinR + Y0 * cosR;

      const sph = unproject(o.mode, d, X, Y);
      const j = (y * w + x) * 4;

      if (!sph) {
        // 这片平面上没有对应的球面点（折回去的区域）。clamp 时取视野中心那一列，
        // 绝不能让它带着 NaN 往下走 —— 那会得到全 0 的黑块，看起来像图坏了。
        if (o.edge === "transparent") continue; // out 已经是全 0
        const sxC = ((((yawRad + Math.PI) % TAU) + TAU) % TAU) / TAU * w - 0.5;
        sampleAt(data, w, h, sxC, h / 2 - 0.5, "clamp", px);
        out[j] = px[0];
        out[j + 1] = px[1];
        out[j + 2] = px[2];
        out[j + 3] = px[3];
        continue;
      }

      const lamAbs = sph.lam + yawRad;
      const phiAbs = sph.phi + pitchRad;

      if (Math.abs(phiAbs) > Math.PI / 2 + 1e-9 && o.edge === "transparent") continue;

      // 球面 → 等距柱状的源坐标。经度绕一圈，纬度夹在极点内。
      const sx = ((((lamAbs + Math.PI) % TAU) + TAU) % TAU) / TAU * w - 0.5;
      const sy = ((Math.PI / 2 - clamp(phiAbs, -Math.PI / 2, Math.PI / 2)) / Math.PI) * h - 0.5;

      sampleAt(data, w, h, sx, sy, o.edge, px);
      out[j] = px[0];
      out[j + 1] = px[1];
      out[j + 2] = px[2];
      out[j + 3] = px[3];
    }
  }
  return out;
}

/**
 * 横向局部拉伸 dx/dλ 的解析式。
 *
 * 潘尼尼族：x = (d+1) sinλ/(d+cosλ) 求导
 *   dx/dλ = (d+1)(d·cosλ + 1) / (d+cosλ)²
 * 在 λ=0 处 = (d+1)(d+1)/(d+1)² = 1 —— 中心永远不拉伸，这是「像素是方的」的依据。
 * d=0 时退化成 1/cos²λ（直线投影），λ=85° 就有 131 倍。
 */
export function lateralScale(mode, d, lam) {
  if (mode === "cylindrical") return 1;
  const den = d + Math.cos(lam);
  if (!(Math.abs(den) > 1e-12)) return Infinity;
  return ((d + 1) * (d * Math.cos(lam) + 1)) / (den * den);
}

/**
 * 报「这张图边缘被拉了多少」——**按事实报，不编一个分数**。
 *
 * edgeScale 是视野边缘的 dx/dλ。中心恒为 1，所以这个数就是「边缘比中心宽几倍」。
 * 同一个 120° 视野：直线投影（squash 0）到 4.00 倍，潘尼尼 d=1.5 只有 1.09 倍。
 * 这就是潘尼尼存在的意义，也是面板上那一行要显示的实话。
 */
export function stretchOf(opts) {
  const o = normalize(opts);
  const d = o.squash / 100;
  const half = (o.fov / 2) * DEG;
  const p = project(o.mode, d, half, 0);
  return {
    centerScale: lateralScale(o.mode, d, 0),
    edgeScale: lateralScale(o.mode, d, half),
    edgeX: p ? Math.abs(p.x) : 0,
    halfDeg: o.fov / 2,
  };
}

export function describe(opts) {
  const o = normalize(opts);
  if (isIdentity(o)) return "还没重投影 —— 画面保持原样";
  const parts = [];
  const modeName = o.mode === "cylindrical" ? "等距圆柱" : `潘尼尼 d=${(o.squash / 100).toFixed(2)}`;
  parts.push(`${modeName} · 视野 ${Math.round(o.fov)}°`);
  if (o.yaw) parts.push(`水平转 ${Math.round(o.yaw)}°`);
  if (o.pitch) parts.push(`俯仰 ${Math.round(o.pitch)}°`);
  if (o.roll) parts.push(`倾斜 ${Math.round(o.roll)}°`);
  return parts.join("，");
}
