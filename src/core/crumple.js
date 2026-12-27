// 揉纸 / 折痕：把画面当成印在一张被揉过又摊平的纸上 —— 折痕处一阶导不连续，
// 折面各自朝向不同，光从左上来就一路留下亮面与暗面。
//
// 与「浮雕」的区别：浮雕是把**画面自己的明暗**当斜面，压出来的形状跟着内容走，
// 内容一变浮雕就变。这里折痕是**单独算出来的一层高度场**，跟画面内容无关 ——
// 同一组参数在任何图上都是同一套折痕，就像同一张纸。
//
// 与「纹理叠加」的区别：纸纹是灰度的明暗起伏，只压一层噪声明暗；折痕有方向、
// 有面、有互相压住的先后（脊线两侧朝向相反），所以必须算梯度求面法线，不能只乘噪声。
//
// 三条判据：
// 1. 折痕是**脊**不是包。平滑噪声得到的是圆鼓鼓的包（那是布不是纸），
//    所以取 `1 - |2n - 1|` 把噪声的零交叉翻成尖脊 —— 一阶导在那里断开，看着才是折过。
// 2. 明暗来自**面法线**，不是来自亮度。梯度方向决定这块面朝哪，光照方向决定它亮还是暗；
//    两个尺度各自算一套梯度，大褶带出整体的起伏、细褶带出碎面的质感。
// 3. 折痕本身要再压一道**暗线**。纸在折过的地方纤维被压断、透光更差，
//    只按面朝向算的话脊线正好是斜面转平的位置，反而比两侧亮，看着像塑料。

export const DEFAULT = { amount: 0, scale: 50, relief: 60, angle: 135, creases: 45, seed: 11 };

export const MIN_SCALE = 4;
export const MAX_SCALE = 100;
export const MIN_RELIEF = 0;
export const MAX_RELIEF = 100;
export const MIN_CREASES = 0;
export const MAX_CREASES = 100;

/** 大褶的格子边长（相对短边的比例）：越大折面越大、折痕越少。 */
const FOLD_MIN = 0.055;
const FOLD_MAX = 0.34;

/** 细褶的格子永远比大褶小这个倍数，保证细褶是「褶里的褶」不是另一套独立花纹。 */
const FINE_RATIO = 0.34;

/** 梯度转法线时的放大倍数。梯度本身只有 0.01~0.1，放到 8 倍面上才有明暗层次。 */
const SLOPE_GAIN = 8;

/** 脊线暗线覆盖的高度带：只有最高的这一小截才压暗，低了整幅都在压。 */
const CREASE_BAND = 0.3;

/** Lambert 差值的放大倍数与最终明暗夹取范围。上限不能给太高：明暗是乘上去的，
 *  1.7 倍会让原本 225 的亮面撞到 255，褶皱里最亮的那几道折面反而糊成一片白。 */
const SHADE_GAIN = 2;
const SHADE_MIN = 0.5;
const SHADE_MAX = 1.36;

const LIGHT_Z = 0.72;

export function normalize(opts) {
  const o = opts ?? {};
  return {
    amount: clampInt(num(o.amount, DEFAULT.amount), 0, 100),
    scale: clampInt(num(o.scale, DEFAULT.scale), MIN_SCALE, MAX_SCALE),
    relief: clampInt(num(o.relief, DEFAULT.relief), MIN_RELIEF, MAX_RELIEF),
    // 角度是环形的：−30° 就是 330°
    angle: ((clampInt(num(o.angle, DEFAULT.angle), -3600, 3600) % 360) + 360) % 360,
    creases: clampInt(num(o.creases, DEFAULT.creases), MIN_CREASES, MAX_CREASES),
    seed: ((clampInt(num(o.seed, DEFAULT.seed), -100000, 100000) % 100000) + 100000) % 100000,
  };
}

/** 只有强度是开关：别的滑杆动了但强度是 0，画面一个字节都不该动。 */
export function isIdentity(opts) {
  if (!opts) return true;
  return !(num(opts.amount, DEFAULT.amount) > 0.5);
}

/** 大褶的格子边长（像素）。 */
export function foldCellOf(scale, width, height) {
  const s = clampInt(num(scale, DEFAULT.scale), MIN_SCALE, MAX_SCALE);
  const t = (s - MIN_SCALE) / (MAX_SCALE - MIN_SCALE);
  const short = Math.min(width, height);
  return Math.max(6, (FOLD_MIN + (FOLD_MAX - FOLD_MIN) * t) * short);
}

function num(v, fallback) {
  if (v === null || v === undefined || v === "") return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function clampInt(v, lo, hi) {
  return Math.max(lo, Math.min(hi, Math.round(v)));
}

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

/** 32 位整数哈希，返回 0..1。与颗粒、纸纹同族但换了一组乘数，互不相关。 */
function hash2(x, y, seed) {
  let h = Math.imul(x | 0, 668265263) ^ Math.imul(y | 0, 374761393) ^ Math.imul(seed | 0, 1442695041);
  h = Math.imul(h ^ (h >>> 15), 2246822519);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

const smooth = (t) => t * t * (3 - 2 * t);

/** 值噪声，返回 0..1。 */
function noise2(x, y, seed) {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const xf = smooth(x - xi);
  const yf = smooth(y - yi);
  const v00 = hash2(xi, yi, seed);
  const v10 = hash2(xi + 1, yi, seed);
  const v01 = hash2(xi, yi + 1, seed);
  const v11 = hash2(xi + 1, yi + 1, seed);
  const a = v00 + (v10 - v00) * xf;
  const b = v01 + (v11 - v01) * xf;
  return a + (b - a) * yf;
}

/** 脊函数：把 0..1 的噪声翻成尖脊，峰在零交叉处（n = 0.5）。 */
function ridge(n) {
  return 1 - Math.abs(2 * n - 1);
}

let HF = new Float32Array(0);
let HN = new Float32Array(0);

function ensure(n) {
  if (HF.length === n) return;
  HF = new Float32Array(n);
  HN = new Float32Array(n);
}

/**
 * 高度场：大褶 62% + 细褶 38%，两层都用脊函数。
 * 两层必须各有各的种子，否则细褶正好落在大褶的同一批峰上，看着只有一层被放大。
 */
function buildHeight(width, height, opts) {
  const n = width * height;
  ensure(n);
  const foldCell = foldCellOf(opts.scale, width, height);
  const fineCell = Math.max(2.2, foldCell * FINE_RATIO);
  const seed = opts.seed;
  const wobble = 0.35 + (opts.creases / 100) * 1.9;
  for (let y = 0; y < height; y++) {
    const fy = y / foldCell;
    const gy = y / fineCell;
    for (let x = 0; x < width; x++) {
      // creases 越大，脊线越窄越密 —— 靠给坐标加一个低频扰动把格子边缘揉歪，
      // 不加扰动时脊线是规则的正方格，一眼假。
      const wx = (noise2(x / foldCell / 2.7, fy / 2.7, seed + 17) - 0.5) * wobble;
      const wy = (noise2(x / foldCell / 2.7 + 13.1, fy / 2.7, seed + 31) - 0.5) * wobble;
      const fold = ridge(noise2(x / foldCell + wx, fy + wy, seed));
      const fine = ridge(noise2(x / fineCell + wx * 0.6, gy + wy * 0.6, seed + 91));
      HF[y * width + x] = fold * 0.62 + fine * 0.38;
    }
  }
  return { foldCell, fineCell };
}

export function crumple(data, width, height, opts) {
  const o = normalize(opts);
  const out = { touched: 0, cell: 0, fineCell: 0 };
  if (!(width > 0) || !(height > 0)) return out;
  if (o.amount <= 0.5) return out;

  const { foldCell, fineCell } = buildHeight(width, height, o);
  out.cell = Math.round(foldCell);
  out.fineCell = Math.round(fineCell);

  const k = o.amount / 100;
  const reliefK = (o.relief / 100) * SLOPE_GAIN * k;
  const creaseK = (o.creases / 100) * 0.34 * k;
  const shadeK = SHADE_GAIN * k;

  // 光照方向：角度 135° 表示光从左上来（和浮雕、立体阴影同一套约定）。
  const rad = (o.angle * Math.PI) / 180;
  const lx = Math.cos(rad);
  const ly = -Math.sin(rad);
  const lz = LIGHT_Z;
  const llen = Math.hypot(lx, ly, lz) || 1;
  const flat0 = lz / llen;

  for (let y = 0; y < height; y++) {
    const y0 = y > 0 ? y - 1 : 0;
    const y1 = y < height - 1 ? y + 1 : height - 1;
    for (let x = 0; x < width; x++) {
      const x0 = x > 0 ? x - 1 : 0;
      const x1 = x < width - 1 ? x + 1 : width - 1;
      const i = y * width + x;
      const a = data[i * 4 + 3];
      if (a === 0) continue;

      // 中央差分求坡度（除以 2 是因为相邻只差一格，跨度是两格）
      const gx = (HF[y * width + x1] - HF[y * width + x0]) * 0.5;
      const gy = (HF[y1 * width + x] - HF[y0 * width + x]) * 0.5;
      const nx = -gx * reliefK;
      const ny = -gy * reliefK;
      const nlen = Math.hypot(nx, ny, 1);
      const dot = (nx * lx + ny * ly + lz) / (nlen * llen);

      // 脊线暗线：只压最顶那一小截（`1 - h` 小于带宽才进来），低了整幅都在压
      const h = HF[i];
      const crest = clamp01(1 - (1 - h) / CREASE_BAND);
      const shade = clamp(1 + (dot - flat0) * shadeK, SHADE_MIN, SHADE_MAX) - crest * crest * creaseK;

      const p = i * 4;
      data[p] = data[p] * shade;
      data[p + 1] = data[p + 1] * shade;
      data[p + 2] = data[p + 2] * shade;
      out.touched++;
    }
  }
  return out;
}
