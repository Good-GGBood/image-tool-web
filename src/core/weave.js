/**
 * 编织：把画面切成一条条，横的竖的交替压上压下。
 *
 * 不是「画一张格子」—— 格子是叠加层，压上压下是**内容自己的位移**：偶数格的画面往左上挪一点、
 * 奇数格往右下挪一点，于是每一格都像是从别的方向穿过去的一条带子，格与格之间才看得出穿插。
 *
 * 三条必须成立：
 *   1. 缝里露的是「纸」，不是原图 —— 有缝才看得见这是编出来的条，不是印上去的网格；
 *   2. 斜面方向按奇偶翻转 —— 全朝一个方向亮，那是浮雕贴纸，不是压上压下的编织；
 *   3. 位移按「格」算、按边夹取 —— 逐像素乱挪会把画面撕成噪点。
 */

export const DEFAULT = { amount: 0, strips: 12, gap: 18, depth: 45, sway: 30, seed: 7 };

export const MIN_STRIPS = 3;
export const MAX_STRIPS = 30;

export const MIN_GAP = 0;
export const MAX_GAP = 60;

export const MAX_DEPTH = 100;

export const MIN_SWAY = 0;
export const MAX_SWAY = 100;

export const PRESETS = [
  { key: "none", label: "不编", amount: 0, strips: 12, gap: 18, depth: 45, sway: 30, seed: 7 },
  { key: "mat", label: "草席", amount: 100, strips: 18, gap: 26, depth: 38, sway: 22, seed: 11 },
  { key: "ribbon", label: "缎带", amount: 96, strips: 8, gap: 12, depth: 62, sway: 46, seed: 3 },
  { key: "coarse", label: "粗篾", amount: 100, strips: 5, gap: 34, depth: 70, sway: 34, seed: 23 },
  { key: "fine", label: "细锦", amount: 92, strips: 26, gap: 14, depth: 30, sway: 16, seed: 41 },
];

// 纸色：编织的缝里露的是垫在下面的纸，不是纯白（纯白会让缝变成发光条）。
const PAPER = [232, 226, 214];

// 斜面宽度占一格的比例。太宽整格都在斜坡上，太窄看不出压上压下。
const BEVEL = 0.22;

// 位移满档时占一格的比例。半格以内 —— 再多条子就整根错到隔壁格上去，缝里对不上了。
const SWAY_RATIO = 0.5;

// 缝里的阴影只压不抬，力度是斜面的一半 —— 缝比格子暗一点，条子才浮起来。
const GROOVE_SHADE = 0.5;

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function num(v, fallback) {
  if (v === null || v === undefined || v === "") return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function wrapSeed(v) {
  const n = Math.round(num(v, 7));
  return ((n % 100000) + 100000) % 100000;
}

// 整数哈希：同一格永远得同一个值，所以同一张图每次编出来一模一样。
function hash2(x, y, seed) {
  let h = Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263) + Math.imul(seed | 0, 1442695041);
  h = (h ^ (h >>> 13)) | 0;
  h = Math.imul(h, 1274126177) | 0;
  h = (h ^ (h >>> 16)) >>> 0;
  return h / 4294967295;
}

/**
 * 把外部传进来的参数收拢成一份能直接用的。
 * @param {object|null} opts
 */
export function normalize(opts) {
  const o = opts ?? {};
  return {
    amount: clamp(num(o.amount, DEFAULT.amount), 0, 100),
    strips: Math.round(clamp(num(o.strips, DEFAULT.strips), MIN_STRIPS, MAX_STRIPS)),
    gap: clamp(num(o.gap, DEFAULT.gap), MIN_GAP, MAX_GAP),
    depth: clamp(num(o.depth, DEFAULT.depth), 0, MAX_DEPTH),
    sway: clamp(num(o.sway, DEFAULT.sway), MIN_SWAY, MAX_SWAY),
    seed: wrapSeed(o.seed),
  };
}

/**
 * 强度 0 就是原图；其余参数怎么调都不该单独生效。
 * @param {object|null} opts
 */
export function isIdentity(opts) {
  return normalize(opts).amount <= 0.5;
}

/**
 * 预设；未知键返回出厂默认（不是「不编」，这样面板上的复位按钮能复用）。
 * @param {string} key
 */
export function presetOf(key) {
  const hit = PRESETS.find((p) => p.key === key);
  const base = hit ?? DEFAULT;
  return {
    amount: base.amount,
    strips: base.strips,
    gap: base.gap,
    depth: base.depth,
    sway: base.sway,
    seed: base.seed,
  };
}

/**
 * 一格里各个量的几何：格宽、缝宽、位移量。
 * @param {number} width
 * @param {number} height
 * @param {object|null} opts
 */
export function weaveGrid(width, height, opts) {
  const o = normalize(opts);
  const n = o.strips;
  const cellW = width / n;
  const cellH = height / n;
  // 缝宽按短边像素折算，再换成占一格的比例。
  // 直接按「一格的比例」算是不行的：18 格时一格才十三像素，26% 的缝连一个像素都不到，等于没缝。
  // 上限 0.14 是「一格两边各让出七分之一」，再多条子就不是编的是筛子。
  const gapPx = (o.gap / 100) * 0.03 * Math.min(width, height);
  const gapU = clamp(gapPx / Math.max(cellW, 1e-6), 0, 0.14);
  const gapV = clamp(gapPx / Math.max(cellH, 1e-6), 0, 0.14);
  const swayPx = (o.sway / 100) * SWAY_RATIO * Math.min(cellW, cellH);
  return {
    n,
    cellW,
    cellH,
    gapU,
    gapV,
    gapPx,
    sway: swayPx,
    bevel: BEVEL,
    depth: o.depth / 100,
  };
}

function sampleChannel(data, width, height, x, y, c) {
  const sx = x < 0 ? 0 : x >= width ? width - 1 : x;
  const sy = y < 0 ? 0 : y >= height ? height - 1 : y;
  return data[(sy * width + sx) * 4 + c];
}

// 亚像素双线性：条子的位移常常不足一个像素（细锦一格才七像素），取整会整根不动。
function sampleBilinear(data, width, height, fx, fy, c) {
  let x0 = Math.floor(fx);
  let y0 = Math.floor(fy);
  const tx = fx - x0;
  const ty = fy - y0;
  let x1 = x0 + 1;
  let y1 = y0 + 1;
  x0 = x0 < 0 ? 0 : x0 >= width ? width - 1 : x0;
  y0 = y0 < 0 ? 0 : y0 >= height ? height - 1 : y0;
  x1 = x1 < 0 ? 0 : x1 >= width ? width - 1 : x1;
  y1 = y1 < 0 ? 0 : y1 >= height ? height - 1 : y1;
  const a = data[(y0 * width + x0) * 4 + c];
  const b = data[(y0 * width + x1) * 4 + c];
  const d = data[(y1 * width + x0) * 4 + c];
  const e = data[(y1 * width + x1) * 4 + c];
  const top = a + (b - a) * tx;
  const bottom = d + (e - d) * tx;
  return top + (bottom - top) * ty;
}

/**
 * 编织。
 * @param {Uint8ClampedArray} data RGBA
 * @param {number} width
 * @param {number} height
 * @param {object|null} opts
 * @returns {{touched:number, cells:number, gapShare:number, swayPx:number}}
 */
export function weave(data, width, height, opts) {
  const o = normalize(opts);
  if (o.amount <= 0.5) return { touched: 0, cells: o.strips * o.strips, gapShare: 0, swayPx: 0 };

  const g = weaveGrid(width, height, opts);
  const k = o.amount / 100;
  // 读原图的拷贝、直接写 data —— 边读边写会让挪过来的像素又被下一格挪一次，整幅糊成噪声。
  const src = data.slice();
  const out = data;
  const total = width * height;

  const rimW = g.bevel;
  // 斜面明暗幅度。满档 ±0.4 已经是很明显的起伏，再大平坦的面上会出现一道道的亮暗棱。
  const depthK = g.depth * 0.4;
  let touched = 0;
  let gapCount = 0;

  for (let y = 0; y < height; y++) {
    const v = (y / height) * g.n;
    const cj = Math.min(g.n - 1, Math.floor(v));
    const fv = v - cj;

    for (let x = 0; x < width; x++) {
      const u = (x / width) * g.n;
      const ci = Math.min(g.n - 1, Math.floor(u));
      const fu = u - ci;
      const i = y * width + x;
      const j = i * 4;
      if (src[j + 3] === 0) continue;

      const over = ((ci + cj) & 1) === 0;

      // 缝只出现在「被压下去的那个方向」的两条边上：
      // 横条压在上面时，这一格左右两条竖向的缝被它盖住，露出来的是上下两条横缝；反之亦然。
      // 四面都留缝的话，一格有一半是纸，看着像筛子而不是编的。
      const edgeU = Math.min(fu, 1 - fu);
      const edgeV = Math.min(fv, 1 - fv);
      const seamV = over;
      const gapHere = seamV ? g.gapV : g.gapU;
      const edgeHere = seamV ? edgeV : edgeU;
      const inGap = edgeHere < gapHere;

      if (inGap) {
        // 缝里露纸；靠里那一侧再压一道阴影，读起来才是「上面那条挡住光」。
        const near = edgeHere / Math.max(gapHere, 1e-6);
        const away = (seamV ? fv : fu) < 0.5 ? 1 : 0.55;
        const shade = depthK * GROOVE_SHADE * (1 - clamp(near, 0, 1) * 0.7) * away;
        for (let c = 0; c < 3; c++) {
          const paper = PAPER[c] * (1 - shade);
          out[j + c] = src[j + c] + (paper - src[j + c]) * k;
        }
        gapCount++;
        touched++;
        continue;
      }

      // 位移：按格算，偶数格往左上、奇数格往右下。jitter 让格子不是机械对齐的。
      const jitter = hash2(ci, cj, o.seed);
      const dirX = over ? -1 : 1;
      const dirY = over ? -1 : 1;
      const sx = x + dirX * g.sway * (0.65 + jitter * 0.7);
      const sy = y + dirY * g.sway * (0.65 + jitter * 0.7);

      // 斜面：靠近格边的一圈。上/左朝光、下/右背光；奇数格整个翻过来 —— 这是「压下去」那条。
      const bU = clamp((rimW - edgeU) / rimW, 0, 1);
      const bV = clamp((rimW - edgeV) / rimW, 0, 1);
      const topLeft = ((fu < 0.5 ? 1 : -1) * bU + (fv < 0.5 ? 1 : -1) * bV) * 0.25;
      const bottomRight = -topLeft;
      const facing = over ? topLeft - bottomRight : bottomRight - topLeft;
      const lift = 1 + facing * depthK;

      for (let c = 0; c < 3; c++) {
        const s = sampleBilinear(src, width, height, sx, sy, c) * lift;
        out[j + c] = src[j + c] + (clamp(s, 0, 255) - src[j + c]) * k;
      }
      touched++;
    }
  }

  return {
    touched,
    cells: g.n * g.n,
    gapShare: total > 0 ? gapCount / total : 0,
    gapPx: g.gapPx,
    swayPx: g.sway,
  };
}
