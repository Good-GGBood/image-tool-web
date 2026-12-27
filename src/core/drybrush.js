// 干刷：把画面重新「刷」一遍 —— 颜料沿一个方向被拖开，途中在纸齿上断开，
// 断开的地方露出的是画布，不是原图。
//
// 与相邻几步的边界：
// - 蜡笔（crayon）是逐像素挂纸齿：颜色量化成几支蜡笔，纸孔是「没挂上蜡」；
// - 油画（oilpaint）是 Kuwahara：块内抹平、边界留硬，颜料是不透明的；
// - 水彩（watercolor）是颜色顺水走、边界积一圈深色；
// - 拉丝金属（brushedmetal）是单向细条纹，但它改的是明暗与高光，不是「拖颜料」；
// - 干刷要的是**笔触**：一根有宽度的笔沿一个方向扫过去，把上游的颜色拖下来，
//   笔毛之间留下一条条平行漏空，颜料不够的地方直接露画布。
//
// 三件事必须成立，否则出来的只是一张加了方向模糊的图：
// 1. 拖拽是沿笔触方向的单向累积，不是对称模糊 —— 对称模糊看不出「刷」的方向。
// 2. 漏空必须沿笔触方向拉长（那是笔毛分开的缝），不能是各向同性的噪点。
// 3. 露出的是画布，不是原图，也不是透明。
//
// 数学模型借自 p5.brush（MIT，Copyright (c) 2023-2026 Alejandro Campos Uribe）
// 的 drawScribbleMass：那一段用「多趟正弦摇摆 + 噪声位移 + 腕部转动 + 折返处抬起」
// 让每一笔都不是机器刷的。这里不照搬它的矢量笔触（我们跑在像素上），
// 但三条要点是同一套：
//   · 沿笔触方向的正弦折返（reach 随 sin 变，压力在折返处掉下去）；
//   · 垂直方向的随机步进（side 有噪声，笔毛不是等距的）；
//   · 每一笔有自己的一块噪声切片（key），所以两笔不会长得一样。
// 另外 p5.brush 的笔刷参数表（weight / scatter / sharpness / grain / opacity /
// spacing / pressure）也直接对应到这里的 length / bristle / dry / load。

const TAU = Math.PI * 2;

// 画布色：漏空的地方露出来的就是它。干刷几乎总是画在有色纸上，
// 纯白反而少 —— 但白纸也要有，所以给四档。
export const CANVASES = [
  ["white", "白纸", [246, 245, 241]],
  ["cream", "米色", [232, 224, 205]],
  ["grey", "灰卡", [176, 174, 170]],
  ["kraft", "牛皮", [176, 146, 108]],
];

export const DEFAULT = {
  // amount 0 表示不动：这个对象会进工作区初始状态，写非零等于每张图都被刷一遍
  amount: 0, // 强度
  angle: 28, // 笔触方向（度）
  length: 42, // 一笔拖多远（像素）
  dry: 55, // 干湿：越大断得越多，露出的画布越多
  load: 58, // 载墨量：一笔能带多少颜料
  bristle: 46, // 笔毛密度：垂直方向上有多少条漏空
  grain: 45, // 画布纹理
  canvas: "cream", // 漏空处露出的画布色
  seed: 5,
};

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const num = (v, fallback) => (Number.isFinite(v) ? v : fallback);

export function normalize(opts) {
  const o = opts ?? {};
  return {
    amount: clamp(num(o.amount, DEFAULT.amount), 0, 100),
    angle: num(o.angle, DEFAULT.angle) % 180,
    length: clamp(num(o.length, DEFAULT.length), 2, 160),
    dry: clamp(num(o.dry, DEFAULT.dry), 0, 100),
    load: clamp(num(o.load, DEFAULT.load), 0, 100),
    bristle: clamp(num(o.bristle, DEFAULT.bristle), 0, 100),
    grain: clamp(num(o.grain, DEFAULT.grain), 0, 100),
    canvas: CANVASES.some(([k]) => k === o.canvas) ? o.canvas : DEFAULT.canvas,
    seed: Math.round(num(o.seed, DEFAULT.seed)) % 100000,
  };
}

export function isIdentity(opts) {
  const o = normalize(opts);
  return o.amount <= 0.5;
}

export function canvasOf(key = DEFAULT.canvas) {
  const hit = CANVASES.find(([k]) => k === key);
  return hit ? hit[2] : CANVASES[1][2];
}

// 定死的哈希噪声。不能用 Math.random()：预览、导出、撤销重做必须是同一张图。
function hash2(x, y, seed) {
  let h = (x | 0) * 374761393 + (y | 0) * 668265263 + (seed | 0) * 1442695041;
  h = (h ^ (h >>> 13)) * 1274126177;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function vnoise(x, y, seed) {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const xf = x - xi;
  const yf = y - yi;
  const u = xf * xf * (3 - 2 * xf);
  const v = yf * yf * (3 - 2 * yf);
  const a = hash2(xi, yi, seed);
  const b = hash2(xi + 1, yi, seed);
  const c = hash2(xi, yi + 1, seed);
  const d = hash2(xi + 1, yi + 1, seed);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

/**
 * 干刷主函数。原地改 data（Uint8ClampedArray，RGBA）。
 *
 * 做法分三层：
 *   1. 网格层：把图降采样成格点，每格沿 -笔触方向回溯 `length`，按衰减权重取上游颜色 ——
 *      这就是「拖」。单向累积，不是对称模糊。
 *   2. 笔毛层：垂直方向上一串正弦脊，每条脊的载墨量由噪声单独给 —— 这就是「漏空」。
 *   3. 画布层：脊上载墨不足的格子露画布，不是原图。
 * 最后把网格结果双线性放大回原尺寸，并在全分辨率上撒一层细颗粒把漏空边缘打毛。
 *
 * @returns {{touched:number, coverage:number, anisotropy:number, canvas:number[]}}
 */
export function dryBrush(data, width, height, opts) {
  const o = normalize(opts);
  const canvas = canvasOf(o.canvas);
  const out = { touched: 0, coverage: 0, anisotropy: 0, canvas };
  if (o.amount <= 0.5 || width < 2 || height < 2) return out;
  if (!data || data.length < width * height * 4) return out;

  // 降采样率：回溯是 O(格数 × 步数)，直接跑全分辨率在 1200×900 上要几千万次采样。
  // 干刷本来就是「粗看一片笔触」，格点粗一点不影响观感。
  const px = width * height;
  const step = px > 1600000 ? 4 : px > 400000 ? 3 : 2;
  const gw = Math.ceil(width / step);
  const gh = Math.ceil(height / step);
  const cells = gw * gh;

  // --- 网格取色（取块中心那一格，够用且比平均快一个量级） ---
  const col = new Float32Array(cells * 3);
  for (let gy = 0; gy < gh; gy++) {
    const sy = Math.min(height - 1, gy * step + (step >> 1));
    for (let gx = 0; gx < gw; gx++) {
      const sx = Math.min(width - 1, gx * step + (step >> 1));
      const j = (sy * width + sx) * 4;
      const c = (gy * gw + gx) * 3;
      col[c] = data[j];
      col[c + 1] = data[j + 1];
      col[c + 2] = data[j + 2];
    }
  }

  const rad = (o.angle * Math.PI) / 180;
  const ux = Math.cos(rad);
  const uy = Math.sin(rad);
  const lenCells = Math.max(2, Math.round(o.length / step));
  const dryAmt = o.dry / 100;
  const loadAmt = clamp01(o.load / 100);
  const bristleAmt = o.bristle / 100;
  const grainAmt = o.grain / 100;
  const seed = o.seed;

  // 拖拽权重：越往上游越淡（颜料是一点点用掉的，不是在原地均匀糊一片）。
  const wtab = new Float32Array(lenCells + 1);
  let wsum = 0;
  for (let k = 0; k <= lenCells; k++) {
    const t = k / lenCells;
    wtab[k] = (1 - t) * (1 - t);
    wsum += wtab[k];
  }
  for (let k = 0; k <= lenCells; k++) wtab[k] /= wsum;

  // 笔毛：垂直方向的正弦脊。bristle 越大脊越密，也就是漏空越细。
  // 0 的时候给一条最粗的脊（整块一个通断），避免除零。
  const hairFreq = 0.10 + bristleAmt * 0.62;

  const drag = new Float32Array(cells * 3);
  const cover = new Float32Array(cells);

  for (let gy = 0; gy < gh; gy++) {
    for (let gx = 0; gx < gw; gx++) {
      const gi = gy * gw + gx;

      // --- 1. 拖：沿 -笔触方向回溯，按权重取上游颜色 ---
      let r = 0;
      let g = 0;
      let b = 0;
      for (let k = 0; k <= lenCells; k++) {
        const sx = Math.round(gx - ux * k);
        const sy = Math.round(gy - uy * k);
        const cx = sx < 0 ? 0 : sx >= gw ? gw - 1 : sx;
        const cy = sy < 0 ? 0 : sy >= gh ? gh - 1 : sy;
        const c = (cy * gw + cx) * 3;
        const w = wtab[k];
        r += col[c] * w;
        g += col[c + 1] * w;
        b += col[c + 2] * w;
      }
      const dc = gi * 3;
      drag[dc] = r;
      drag[dc + 1] = g;
      drag[dc + 2] = b;

      // --- 2. 笔毛：沿方向的坐标 u、跨方向的坐标 v（都换算回原图像素） ---
      const px0 = gx * step;
      const py0 = gy * step;
      const u = px0 * ux + py0 * uy;
      const v = -px0 * uy + py0 * ux;

      // 脊的相位沿笔触方向缓慢漂移：真实笔毛不会是一条直线。
      const wob = vnoise(u * 0.03, v * 0.06, seed + 31) * TAU;
      const ridge = 0.5 + 0.5 * Math.sin(v * hairFreq + wob);
      // 每条脊自己的载墨量：同一次蘸墨，笔毛之间的颜料本来就厚薄不一。
      const hairId = Math.floor((v * hairFreq + wob) / TAU);
      const hairLoad = 0.4 + 0.6 * vnoise(hairId * 0.83, 7.7, seed + 57);
      // 沿笔触方向也有大块的深浅：一笔的中段颜料多，两头少。
      const alongVar = 0.72 + 0.28 * vnoise(u * 0.012, 3.3, seed + 73);

      // 载墨量 = 脊 × 这一根笔毛的厚薄 × 这一段的墨量 × 载墨滑杆。
      // 乘 2 是因为三者都不满：ridge 均值 0.5、hairLoad 均值 0.7、alongVar 均值 0.86，
      // 不归一化的话 paint 的典型值只有 0.30 —— 阈值稍微一动就整幅断光（实测 dry=50 时
      // coverage 恒为 0，滑杆看着像死的）。乘完 peak≈1，阈值才有地方落。
      const paint = ridge * hairLoad * alongVar * loadAmt * 2;

      // --- 3. 干：载墨不够的地方断开，露画布 ---
      // dry=0 时阈值 0，只要有颜料就挂住（湿画、连成一片）；
      // dry=100 时阈值很高，只有最厚的那几条脊才挂住（几乎全是画布）。
      let thr = dryAmt * 0.86;
      // 画布纹理：让断口不是光滑的等高线，而是毛的。
      if (grainAmt > 0) thr += (vnoise(px0 * 0.42, py0 * 0.42, seed + 91) - 0.5) * grainAmt * 0.55;
      cover[gi] = clamp01((paint - thr) / 0.30);
    }
  }

  // --- 放大回原尺寸并合成 ---
  const kAmt = o.amount / 100;
  const inv = 1 / step;
  let painted = 0;
  let touched = 0;

  for (let y = 0; y < height; y++) {
    const fy = y * inv;
    const gy0 = fy | 0;
    const ty = fy - gy0;
    const gy1 = gy0 + 1 < gh ? gy0 + 1 : gh - 1;
    for (let x = 0; x < width; x++) {
      const j = (y * width + x) * 4;
      if (data[j + 3] === 0) continue;

      const fx = x * inv;
      const gx0 = fx | 0;
      const tx = fx - gx0;
      const gx1 = gx0 + 1 < gw ? gx0 + 1 : gw - 1;

      const i00 = gy0 * gw + gx0;
      const i10 = gy0 * gw + gx1;
      const i01 = gy1 * gw + gx0;
      const i11 = gy1 * gw + gx1;
      // 双线性权重
      const w00 = (1 - tx) * (1 - ty);
      const w10 = tx * (1 - ty);
      const w01 = (1 - tx) * ty;
      const w11 = tx * ty;

      let cv = cover[i00] * w00 + cover[i10] * w10 + cover[i01] * w01 + cover[i11] * w11;
      // 全分辨率细粒：漏空的边缘要是毛的，不能是格点的方块边。
      if (grainAmt > 0) cv += (vnoise(x * 0.38, y * 0.38, seed + 13) - 0.5) * grainAmt * 0.30;
      cv = clamp01(cv);

      const c00 = i00 * 3;
      const c10 = i10 * 3;
      const c01 = i01 * 3;
      const c11 = i11 * 3;
      const dr = drag[c00] * w00 + drag[c10] * w10 + drag[c01] * w01 + drag[c11] * w11;
      const dg = drag[c00 + 1] * w00 + drag[c10 + 1] * w10 + drag[c01 + 1] * w01 + drag[c11 + 1] * w11;
      const db = drag[c00 + 2] * w00 + drag[c10 + 2] * w10 + drag[c01 + 2] * w01 + drag[c11 + 2] * w11;

      // 挂住颜料的地方是拖下来的颜色，断开的地方是画布。
      const pr = canvas[0] + (dr - canvas[0]) * cv;
      const pg = canvas[1] + (dg - canvas[1]) * cv;
      const pb = canvas[2] + (db - canvas[2]) * cv;

      if (cv > 0.5) painted++;
      data[j] = data[j] + (pr - data[j]) * kAmt;
      data[j + 1] = data[j + 1] + (pg - data[j + 1]) * kAmt;
      data[j + 2] = data[j + 2] + (pb - data[j + 2]) * kAmt;
      touched++;
    }
  }

  out.touched = touched;
  out.coverage = touched > 0 ? painted / touched : 0;
  // 沿笔触方向的起伏 / 垂直笔触方向的起伏。干刷把颜色沿方向拖平，
  // 所以这个比值必须明显小于 1：小于 0.8 才算真的刷出了条纹。
  out.anisotropy = anisotropyOf(data, width, height, ux, uy);
  return out;
}

/**
 * 各向异性：沿笔触方向相邻像素的平均差 / 垂直笔触方向相邻像素的平均差。
 *
 * 不能用整幅图的 dx/dy —— 画面自己的明暗梯度会把它污染掉（一张左上暗右下亮的图，
 * 无论刷没刷过，横向差分都跟纵向差分不一样）。这里直接按笔触的两个方向各自取差分，
 * 分子分母是同一个统计量，比值才有意义。
 */
function anisotropyOf(data, width, height, ux, uy) {
  // 垂直方向：把笔触方向转 90°
  const nx = -uy;
  const ny = ux;
  const stride = Math.max(2, Math.round(Math.min(width, height) / 240));
  let along = 0;
  let alongN = 0;
  let across = 0;
  let acrossN = 0;

  const lumAt = (x, y) => {
    const j = (y * width + x) * 4;
    return data[j] * 0.299 + data[j + 1] * 0.587 + data[j + 2] * 0.114;
  };

  for (let y = stride; y < height - stride; y += stride) {
    for (let x = stride; x < width - stride; x += stride) {
      const a = lumAt(x, y);
      const ax = Math.round(x + ux * stride);
      const ay = Math.round(y + uy * stride);
      if (ax >= 0 && ax < width && ay >= 0 && ay < height) {
        along += Math.abs(lumAt(ax, ay) - a);
        alongN++;
      }
      const bx = Math.round(x + nx * stride);
      const by = Math.round(y + ny * stride);
      if (bx >= 0 && bx < width && by >= 0 && by < height) {
        across += Math.abs(lumAt(bx, by) - a);
        acrossN++;
      }
    }
  }
  const mA = alongN > 0 ? along / alongN : 0;
  const mC = acrossN > 0 ? across / acrossN : 1;
  return mC > 0.0001 ? mA / mC : 0;
}
