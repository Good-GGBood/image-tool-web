// 去暗角 / 平场：把镜头和附件带来的「越靠边越暗」去掉。
//
// 和 adjust.js 里的暗角不是一回事 —— 那个是往画面里**加**暗角（艺术效果，正数压暗四角），
// 这个是把已经有的暗角**量出来除掉**（校正）。方向相反，判据也不同：加暗角只要一个参数，
// 去暗角得先知道这张图的暗角到底有多深。
//
// 怎么量：把画面按到中心的距离分成若干环带，逐带算平均亮度，再拟合一条「亮度随半径衰减」
// 的曲线。同一圈上的像素在真实场景里亮度分布大致相同（场景不会恰好绕着中心对称地变暗），
// 所以随半径单调下降的那部分，就是镜头造成的。以中心为基准求每处的增益乘回去。
//
// 三个必须处理好的地方：
//   1. **跳过死黑与死白**：天空、灯、纯黑背景会把环带均值带偏，只统计中间调；
//   2. **逐通道分开量**：很多镜头暗角的同时边缘还偏色（广角常见偏紫/偏绿），只补亮度会留下
//      一圈色偏，这种色偏比亮度差更扎眼；
//   3. **必须拟合连续曲线，不能拿环带均值直接插值**：环带是被切碎的，逐带均值里还混着
//      「带内半径分布不均」的偏差，直接插回去会在角落差一截、在中边过冲，出现明暗环。

export const DEFAULT = { amount: 0, power: 2, tint: 45, hotspot: 0 };
export const BANDS = 16;
const MIN_GAIN = 0.3;
const MAX_GAIN = 3.4;
const DARK_SKIP = 6;
const BRIGHT_SKIP = 250;
const MIN_BAND_PIXELS = 8;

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
    power: clamp(num(o.power, DEFAULT.power), 0.5, 4),
    tint: clamp(num(o.tint, DEFAULT.tint), 0, 100),
    hotspot: clamp(num(o.hotspot, DEFAULT.hotspot), 0, 100),
  };
}

export function isIdentity(opts) {
  return !(normalize(opts).amount > 0.5);
}

/** 环带索引：按到中心的距离归一化到半对角线，角落正好是最后一带。 */
export function bandOf(dist, half) {
  if (!(half > 0)) return 0;
  return clamp(Math.floor((dist / half) * BANDS), 0, BANDS - 1);
}

/**
 * 量这张图的亮度分布：逐环带、逐通道求均值（只统计中间调）。
 * 返回 { luma, rgb, meanR, valid, half } —— luma 是每带平均亮度，rgb 是三个通道各自的，
 * meanR 是每带像素的平均归一化半径（拟合用），valid 标记哪些带有足够样本。
 */
export function readProfile(data, width, height) {
  const n = BANDS;
  const sum = new Float64Array(n * 4);
  const cnt = new Float64Array(n);
  const sumR = new Float64Array(n);
  const cx = (width - 1) / 2;
  const cy = (height - 1) / 2;
  const half = Math.max(1, Math.hypot(cx, cy));

  for (let y = 0; y < height; y++) {
    const dy = y - cy;
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      if (data[i + 3] === 0) continue;
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      const luma = 0.299 * r + 0.587 * g + 0.114 * b;
      if (luma < DARK_SKIP || luma > BRIGHT_SKIP) continue;
      const dx = x - cx;
      const d = Math.sqrt(dx * dx + dy * dy) / half;
      const band = clamp(Math.floor(d * n), 0, n - 1);
      const k = band * 4;
      sum[k] += r;
      sum[k + 1] += g;
      sum[k + 2] += b;
      sum[k + 3] += luma;
      sumR[band] += d;
      cnt[band]++;
    }
  }

  const luma = new Float64Array(n);
  const rgb = [new Float64Array(n), new Float64Array(n), new Float64Array(n)];
  const meanR = new Float64Array(n);
  const valid = new Uint8Array(n);
  for (let band = 0; band < n; band++) {
    if (cnt[band] < 1) continue;
    const k = band * 4;
    rgb[0][band] = sum[k] / cnt[band];
    rgb[1][band] = sum[k + 1] / cnt[band];
    rgb[2][band] = sum[k + 2] / cnt[band];
    luma[band] = sum[k + 3] / cnt[band];
    meanR[band] = sumR[band] / cnt[band];
    valid[band] = cnt[band] >= MIN_BAND_PIXELS ? 1 : 0;
  }
  return { luma, rgb, meanR, valid, half };
}

/**
 * 二次曲线最小二乘拟合：y(u) = c0 + c1·u + c2·u²，u = r^power。
 * 用环带均值当观测点、样本量当权重。返回系数或 null（有效带太少）。
 */
function fitQuad(xs, ys, ws) {
  const m = [
    [0, 0, 0, 0],
    [0, 0, 0, 0],
    [0, 0, 0, 0],
  ];
  for (let i = 0; i < xs.length; i++) {
    const w = ws[i];
    if (!(w > 0)) continue;
    const u = xs[i];
    const u2 = u * u;
    const row = [1, u, u2];
    for (let a = 0; a < 3; a++) {
      for (let b = 0; b < 3; b++) m[a][b] += w * row[a] * row[b];
      m[a][3] += w * row[a] * ys[i];
    }
  }
  // 高斯消元（3×3，带局部主元）
  for (let col = 0; col < 3; col++) {
    let piv = col;
    for (let r = col + 1; r < 3; r++) if (Math.abs(m[r][col]) > Math.abs(m[piv][col])) piv = r;
    if (Math.abs(m[piv][col]) < 1e-9) return null;
    if (piv !== col) {
      const tmp = m[piv];
      m[piv] = m[col];
      m[col] = tmp;
    }
    const d = m[col][col];
    for (let c = col; c < 4; c++) m[col][c] /= d;
    for (let r = 0; r < 3; r++) {
      if (r === col) continue;
      const f = m[r][col];
      if (!f) continue;
      for (let c = col; c < 4; c++) m[r][c] -= f * m[col][c];
    }
  }
  return [m[0][3], m[1][3], m[2][3]];
}

const quadAt = (co, u) => co[0] + co[1] * u + co[2] * u * u;

/**
 * 由实测分布算出「局部亮度模型」的三组系数（luma 与三通道），面板可以据此画曲线。
 * 返回 { luma: [c0,c1,c2] | null, rgb: [coef|null × 3], ref }
 */
export function profileCurve(profile, power) {
  const p = clamp(num(power, DEFAULT.power), 0.5, 4);
  const { luma, rgb, meanR, valid } = profile;
  const n = luma.length;
  const xs = [];
  const ws = [];
  for (let i = 0; i < n; i++) {
    if (!valid[i]) continue;
    xs.push(Math.pow(clamp(meanR[i], 0, 1.2), p));
    ws.push(1);
  }
  const pick = (arr) => {
    const ys = [];
    let j = 0;
    for (let i = 0; i < n; i++) {
      if (!valid[i]) continue;
      ys.push(arr[i]);
      j++;
    }
    return ys.length >= 3 ? fitQuad(xs, ys, ws) : null;
  };
  const cl = pick(luma);
  const ref = cl ? quadAt(cl, 0) : 0;
  return { luma: cl, rgb: [pick(rgb[0]), pick(rgb[1]), pick(rgb[2])], ref };
}

/**
 * 某个归一化半径处三个通道的增益（>1 表示要提亮）。
 * 亮度增益 = 中心亮度 / 该处亮度；通道增益 = 该通道中心值 / 该处值。
 * tint 在两者之间插值：0 只补亮度（画面边缘会偏色），100 只按通道各补各的（边缘色偏一起修）。
 */
export function gainAt(curve, r, power, tint, hotspot) {
  const p = clamp(num(power, DEFAULT.power), 0.5, 4);
  const u = Math.pow(clamp(r, 0, 1.2), p);
  const w = clamp(num(tint, DEFAULT.tint), 0, 100) / 100;
  const hs = clamp(num(hotspot, DEFAULT.hotspot), 0, 100) / 100;
  const lumaHere = curve.luma ? quadAt(curve.luma, u) : 1;
  const lumaGain = lumaHere > 0.01 ? clamp(curve.ref / lumaHere, MIN_GAIN, MAX_GAIN) : 1;
  const out = [1, 1, 1];
  for (let c = 0; c < 3; c++) {
    const co = curve.rgb[c];
    let g = lumaGain;
    if (co) {
      const here = quadAt(co, u);
      const ref = quadAt(co, 0);
      if (here > 0.01 && ref > 0.01) {
        const per = clamp(ref / here, MIN_GAIN, MAX_GAIN);
        g = lumaGain * (1 - w) + per * w;
      }
    }
    g = clamp(g, MIN_GAIN, MAX_GAIN);
    if (g < 1) g = 1 - (1 - g) * hs;
    out[c] = g;
  }
  return out;
}

export function devignette(data, width, height, opts) {
  if (isIdentity(opts) || width < 1 || height < 1) return { touched: 0, corner: 1, center: 1 };
  const o = normalize(opts);
  const profile = readProfile(data, width, height);
  const curve = profileCurve(profile, o.power);
  if (!curve.luma) return { touched: 0, corner: 1, center: 1 };

  const k = o.amount / 100;
  const cx = (width - 1) / 2;
  const cy = (height - 1) / 2;
  const half = Math.max(1, profile.half);
  const inv = 1 / half;

  let touched = 0;
  let cornerG = 1;
  let centerG = 1;
  for (let y = 0; y < height; y++) {
    const dy = y - cy;
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      if (data[i + 3] === 0) continue;
      const dx = x - cx;
      const r = Math.sqrt(dx * dx + dy * dy) * inv;
      const g = gainAt(curve, r, o.power, o.tint, o.hotspot);
      if (r < 0.04) centerG = g[1];
      if (r > 0.98) cornerG = g[1];
      let changed = false;
      for (let c = 0; c < 3; c++) {
        const mul = 1 + (g[c] - 1) * k;
        if (Math.abs(mul - 1) < 0.002) continue;
        const v = data[i + c] * mul;
        const next = v < 0 ? 0 : v > 255 ? 255 : (v + 0.5) | 0;
        if (next !== data[i + c]) {
          data[i + c] = next;
          changed = true;
        }
      }
      if (changed) touched++;
    }
  }
  return { touched, corner: cornerG, center: centerG };
}
