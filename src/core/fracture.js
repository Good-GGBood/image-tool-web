// 碎裂 —— 把画面敲碎成一块块碎片，每块整块被推开、歪一点，缝里透出底色。
//
// 先说来源：这个效果在 npm / GitHub 上没找到能直接搬的二维实现。
//   · `@dgreenheck/three-pinata` 是 Three.js 的三维网格切割，搬不到 2D 像素；
//   · `shatter-morph` 拆的是 DOM 元素，不是画面；
//   · npm 搜 shatter / fracture / voronoi+shatter 命中的全是上面这两类。
// 所以模型是推出来的，判据在下面。
//
// 跟已有的四个「切块」工具，区别只有一条，而这条是全部：
//   jigsaw        块与块**严丝合缝**（凹槽就是凸头的 y 取反），缝是后面描的线；
//   stainedglass  块**留在原地**，每块填成自己的平均色；
//   lowpoly       块留在原地，沿三角形边压一道暗线；
//   crackle       裂缝是**画在表面上**的细线，像素一张都没动；
//   这里块是**真的被拿起来挪走了** —— 块内像素跟着整块平移+旋转，中间露出底。
// 判据：
//
//   1. 块内的像素必须整体搬迁，不是「原地换个颜色」。
//      验证办法：块内任意两点的**相对位置保持**（只差一个常量偏移 + 一点旋转），
//      所以块内的梯度方向和幅度基本不变。stainedglass 那种填平均色，块内梯度会归零。
//
//   2. 位移必须是**每块不同**，而且跟相邻块不能同步。
//      全部同向平移等于整体挪图，看着是错位重影而不是碎。所以位移按块 id 取哈希。
//
//   3. 碎块之间要**留缝**，缝里是底色 —— 不是透明，也不是原来的画面。
//      缝的来源是「块被推开」这件事本身，不是另外描边。推开量小于缝宽时自然出现缝。
//
//   4. 重采样必须**反向查**：对输出每个像素，找它落在哪块的「原始」区域里，
//      再把源坐标转回去取。正向搬（把源像素搬到目标位置）会有空洞和重叠，
//      空洞是黑色噪点，重叠处后写的赢 —— 两个都是错的。
//
//   5. 边缘要有**厚度**：碎片的断面在光下会亮一点或暗一点，不然像贴纸。
//      用「离块边界多远」当高度场，只在边缘一圈压暗/提亮。
//
// 排序：跟彩绘玻璃同一格 —— 换的是「像素从哪儿来」，必须在所有调色之后、锐化之前。
// 锐化会把碎片断面拉出一圈硬边，看着像塑料；调色会把底色的色相拉偏，缝就不像纸了。

export const MIN_CELL = 3;
export const MAX_CELL = 60;
export const MIN_GAP = 0;
export const MAX_GAP = 40;
export const MIN_SHIFT = 0;
export const MAX_SHIFT = 100;
export const MIN_SPIN = 0;
export const MAX_SPIN = 100;
export const MIN_BEVEL = 0;
export const MAX_BEVEL = 100;

export const BACKGROUNDS = [
  ["paper", "纸白", [246, 245, 241]],
  ["ink", "墨黑", [22, 24, 28]],
  ["slate", "石板", [72, 78, 86]],
  ["kraft", "牛皮", [196, 166, 120]],
  ["none", "透空", null],
];

export const PRESETS = [
  { key: "none", label: "不做", amount: 0, cell: 18, gap: 6, shift: 35, spin: 25, bevel: 45, bg: "paper", seed: 17 },
  { key: "window", label: "破窗", amount: 100, cell: 26, gap: 4, shift: 22, spin: 18, bevel: 55, bg: "paper", seed: 17 },
  { key: "shatter", label: "粉碎", amount: 100, cell: 9, gap: 8, shift: 62, spin: 55, bevel: 40, bg: "paper", seed: 41 },
  { key: "dropped", label: "摔落", amount: 95, cell: 16, gap: 10, shift: 78, spin: 40, bevel: 60, bg: "slate", seed: 29 },
  { key: "mosaic", label: "碎瓷", amount: 88, cell: 12, gap: 3, shift: 16, spin: 8, bevel: 70, bg: "kraft", seed: 7 },
];

export const DEFAULT = {
  amount: 0,
  cell: 18,
  gap: 6,
  shift: 35,
  spin: 25,
  bevel: 45,
  bg: "paper",
  seed: 17,
};

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);

function num(v, fallback) {
  if (v === null || v === undefined || v === "") return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function int(v, fallback, lo, hi) {
  return clamp(Math.round(num(v, fallback)), lo, hi);
}

export function bgOf(key) {
  const hit = BACKGROUNDS.find(([k]) => k === key);
  return hit ?? BACKGROUNDS[0];
}

export function presetOf(key) {
  return PRESETS.find((p) => p.key === key) ?? PRESETS[0];
}

export function normalize(opts) {
  const o = opts ?? {};
  return {
    amount: clamp(num(o.amount, DEFAULT.amount), 0, 100),
    cell: int(o.cell, DEFAULT.cell, MIN_CELL, MAX_CELL),
    gap: clamp(num(o.gap, DEFAULT.gap), MIN_GAP, MAX_GAP),
    shift: clamp(num(o.shift, DEFAULT.shift), MIN_SHIFT, MAX_SHIFT),
    spin: clamp(num(o.spin, DEFAULT.spin), MIN_SPIN, MAX_SPIN),
    bevel: clamp(num(o.bevel, DEFAULT.bevel), MIN_BEVEL, MAX_BEVEL),
    bg: BACKGROUNDS.some(([k]) => k === o.bg) ? o.bg : DEFAULT.bg,
    seed: ((int(o.seed, DEFAULT.seed, -100000, 100000) % 100000) + 100000) % 100000,
  };
}

export function isIdentity(opts) {
  return normalize(opts).amount <= 0.5;
}

/**
 * 每个（格点、行、盐）给一个稳定的 [0,1)。
 *
 * 必须用 Math.imul：`h * 1274126177` 是两个 int32 在 double 里相乘，
 * 结果最大到 2^61，早被 double 的 53 位尾数截掉了低位 —— 相邻格点的哈希会塌到
 * 少数几个值上（实测 20 个采样点只有 3 个不同位移），整幅看着像只碎了 3 块。
 * Math.imul 走的是真 32 位乘法，低位一个不丢。
 */
function hash3(x, y, z) {
  let h = Math.imul(x | 0, 374761393);
  h = (h + Math.imul(y | 0, 668265263)) | 0;
  h = (h + Math.imul(z | 0, 1274126177)) | 0;
  h ^= h >>> 13;
  h = Math.imul(h, 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

let OWN = new Int32Array(0);
let GX = new Float64Array(0);
let GY = new Float64Array(0);
let EDGE = new Float32Array(0);
// 每块有多少个不透明像素：全透明的块不该在第二遍里写出底色，
// 否则一张全透明的图会被铺满背景色。
let CNT = new Int32Array(0);
// 每块在**源**空间里的包围盒：第二遍按块遍历要用
let BOX_X0 = new Int32Array(0);
let BOX_Y0 = new Int32Array(0);
let BOX_X1 = new Int32Array(0);
let BOX_Y1 = new Int32Array(0);

function ensureGX(cells) {
  if (GX.length >= cells) return;
  GX = new Float64Array(cells);
  GY = new Float64Array(cells);
}

function ensure(pixels, cells) {
  if (OWN.length < pixels) {
    OWN = new Int32Array(pixels);
    EDGE = new Float32Array(pixels);
  }
  if (GX.length < cells) ensureGX(cells);
  // 这几个跟 GX 分开判：GX 可能早就够大（上一张图更大），
  // 但包围盒和计数是每次按新的格数用的，跟着 GX 一起判会让它们停在 0 长度，
  // 于是 BOX_*[c] 全是 undefined —— 第二遍的循环一次都不跑，画面只剩底色。
  if (CNT.length < cells) {
    CNT = new Int32Array(cells);
    BOX_X0 = new Int32Array(cells);
    BOX_Y0 = new Int32Array(cells);
    BOX_X1 = new Int32Array(cells);
    BOX_Y1 = new Int32Array(cells);
  }
}

/**
 * 撒格点：抖动过的正方格 —— 抖动到满格时会退化成一格一个点的散点。
 * 跟 stainedglass 用的是同一套（都是 Lloyd 一次迭代都不用，够用）。
 */
function lattice(width, height, o) {
  const cell = o.cell;
  const gw = Math.ceil(width / cell) + 2;
  const gh = Math.ceil(height / cell) + 2;
  const cells = gw * gh;
  // 必须先分配再写：GX/GY 是模块级缓冲，长度不够时 `GX[i] = v` 是**静默失败**
  // （TypedArray 越界赋值既不抛错也不写入）。原来 ensure() 排在 lattice() 之后，
  // 第一次调用时 GX 长度是 0，格点全停在 0 —— 所有 best 都指向原点，
  // second === best，EDGE 恒为 0，缝和断面全都失效。
  ensureGX(cells);
  // 抖动强度固定当 0.85：再小就看出方格，再大就有点贴太近
  const jit = 0.85;
  for (let gy = 0; gy < gh; gy += 1) {
    for (let gx = 0; gx < gw; gx += 1) {
      const i = gy * gw + gx;
      const hx = hash3(gx, gy, o.seed);
      const hy = hash3(gx, gy, o.seed + 7919);
      GX[i] = (gx - 1) * cell + (hx - 0.5) * jit * cell;
      GY[i] = (gy - 1) * cell + (hy - 0.5) * jit * cell;
    }
  }
  return { cell, gw, gh, cells };
}

/**
 * 碎裂。
 *
 * @param {Uint8ClampedArray} data RGBA，就地改
 * @returns {{touched:number, pieces:number, cell:number, gapPx:number, maxShiftPx:number}}
 */
export function fracture(data, width, height, opts) {
  const o = normalize(opts);
  const out = { touched: 0, pieces: 0, cell: o.cell, gapPx: 0, maxShiftPx: 0 };
  if (width <= 0 || height <= 0 || !data || data.length < width * height * 4) return out;
  const k = o.amount / 100;
  if (k <= 0.005) return out;

  const { cell, gw, gh, cells } = lattice(width, height, o);
  const pixels = width * height;
  ensure(pixels, cells);

  const shortSide = Math.min(width, height);
  // 位移按短边的百分比算：小图和大图的「碎得有多开」该是同一观感
  const shiftPx = (o.shift / 100) * cell * 1.15;
  const spinMax = (o.spin / 100) * 0.42; // 每块最多歪 ±0.42 弧度 ≈ ±24°
  const gapPx = (o.gap / 100) * cell;
  out.gapPx = gapPx;
  out.maxShiftPx = shiftPx;

  // ── 每块的刚体变换：中心、位移、转角 ──────────────────────────
  // 反向查的时候要对输出像素解「它在哪块的原始区域里」。
  // 精确解要逐块求逆变换再判归属，代价是「每像素 × 候选块」。
  // 这里换个等价做法：先把**源**按块拆到一张「归属图」里，
  // 然后对输出每个像素，用它自己的位置去减每块的位移猜候选块 ——
  // 只有 4 邻域够近的块才可能覆盖它，所以候选数是个位数。
  const CX = new Float64Array(cells);
  const CY = new Float64Array(cells);
  const DX = new Float64Array(cells);
  const DY = new Float64Array(cells);
  const ANG = new Float64Array(cells);
  const COS = new Float64Array(cells);
  const SIN = new Float64Array(cells);
  const LIVE = new Uint8Array(cells);
  for (let c = 0; c < cells; c += 1) {
    CX[c] = GX[c];
    CY[c] = GY[c];
    const a = hash3(c, 11, o.seed + 101) - 0.5;
    const b = hash3(c, 23, o.seed + 211) - 0.5;
    // 位移方向随机，长度按 shift 走；k 是总强度，一起缩
    DX[c] = a * 2 * shiftPx * k;
    DY[c] = b * 2 * shiftPx * k;
    ANG[c] = (hash3(c, 37, o.seed + 331) - 0.5) * 2 * spinMax * k;
    COS[c] = Math.cos(ANG[c]);
    SIN[c] = Math.sin(ANG[c]);
    LIVE[c] = 1;
  }

  // ── 第一遍：源像素归属 + 到边界的距离（F2−F1 近似） ────────────
  OWN.fill(-1, 0, pixels);
  EDGE.fill(0, 0, pixels);
  CNT.fill(0, 0, cells);
  BOX_X0.fill(width, 0, cells);
  BOX_Y0.fill(height, 0, cells);
  BOX_X1.fill(-1, 0, cells);
  BOX_Y1.fill(-1, 0, cells);
  for (let y = 0; y < height; y += 1) {
    const cy = Math.floor(y / cell) + 1;
    for (let x = 0; x < width; x += 1) {
      const i = y * width + x;
      if (data[i * 4 + 3] === 0) continue;
      const cx = Math.floor(x / cell) + 1;
      let best = Infinity;
      let second = Infinity;
      let winner = -1;
      const x0 = cx > 0 ? cx - 1 : 0;
      const x1 = cx + 1 < gw ? cx + 1 : gw - 1;
      const y0 = cy > 0 ? cy - 1 : 0;
      const y1 = cy + 1 < gh ? cy + 1 : gh - 1;
      for (let gy = y0; gy <= y1; gy += 1) {
        const row = gy * gw;
        for (let gx = x0; gx <= x1; gx += 1) {
          const ci = row + gx;
          const dx = GX[ci] - x;
          const dy = GY[ci] - y;
          const d = dx * dx + dy * dy;
          if (d < best) {
            second = best;
            best = d;
            winner = ci;
          } else if (d < second) {
            second = d;
          }
        }
      }
      if (winner < 0) continue;
      OWN[i] = winner;
      EDGE[i] = Math.sqrt(second) - Math.sqrt(best);
      CNT[winner] += 1;
      if (x < BOX_X0[winner]) BOX_X0[winner] = x;
      if (x > BOX_X1[winner]) BOX_X1[winner] = x;
      if (y < BOX_Y0[winner]) BOX_Y0[winner] = y;
      if (y > BOX_Y1[winner]) BOX_Y1[winner] = y;
    }
  }

  // 整幅都没有不透明像素（或者全落在空块里）→ 什么都不该写。
  // 不提前返回的话，下面那次「铺底色」会把一张全透明的图刷成不透明的背景色。
  let livePieces = 0;
  for (let c = 0; c < cells; c += 1) if (CNT[c] > 0) livePieces += 1;
  if (livePieces === 0) return out;

  // ── 第二遍：按块反向重采样 ────────────────────────────────────
  //
  // 做法是按**块**遍历，不是按输出像素遍历。
  // 按像素遍历要给每个像素找「最近的那个已位移格点」，窗口得开到 ±reach 格，
  // 每像素扫 (2·reach+1)² 个格点 —— cell=14 时是 49 个，1200×900 就是 5300 万次距离计算，
  // 实测 3.2 秒，全套并行跑起来会超时。
  //
  // 按块遍历只要遍历每块自己的包围盒：源像素归属在第一遍就算好了，
  // 把这块的源包围盒经旋转+位移变到目标位置，逐像素反向查一次就行。
  // 总代价 ≈ 输出像素数（每块覆盖自己的面积），跟 reach 无关。
  //
  // 缝也在这时处理：第一遍算的 EDGE 就是「源空间里到块边界的距离」，
  // 直接拿来跟缝宽比 —— 不用在目标空间里再算一遍 F2−F1。
  const src = new Uint8ClampedArray(pixels * 4);
  src.set(data);
  const bgEntry = bgOf(o.bg);
  const bgRgb = bgEntry[2];
  const opaque = bgRgb !== null;
  const BR = opaque ? bgRgb[0] : 0;
  const BG = opaque ? bgRgb[1] : 0;
  const BB = opaque ? bgRgb[2] : 0;
  const bevelK = o.bevel / 100;
  // 断面宽度：约 1/5 格，但至少 1.2 像素
  const bevelPx = Math.max(1.2, cell * 0.2);
  const seamHalf = gapPx * 0.5;
  let touched = 0;

  // 先铺底色：没被任何块盖到的地方就是底色（或透明）。
  // 一次 fill 比在每个块的循环里补洞便宜。
  for (let i = 0; i < pixels; i += 1) {
    const j = i * 4;
    data[j] = BR;
    data[j + 1] = BG;
    data[j + 2] = BB;
    data[j + 3] = opaque ? 255 : 0;
  }
  // 有内容的像素会被块覆盖回来；这里先把「有内容的原位」记成透明，
  // 让最后一步能区分「本来就没有」和「露了底」。
  // （下面按块写回时会把 alpha 补上。）

  for (let c = 0; c < cells; c += 1) {
    if (CNT[c] === 0) continue;

    // 这块在目标空间的位置：源包围盒四角都转一遍
    const bx0 = BOX_X0[c];
    const by0 = BOX_Y0[c];
    const bx1 = BOX_X1[c];
    const by1 = BOX_Y1[c];
    let tx0 = Infinity;
    let ty0 = Infinity;
    let tx1 = -Infinity;
    let ty1 = -Infinity;
    for (let k = 0; k < 4; k += 1) {
      const px = k === 0 || k === 3 ? bx0 : bx1;
      const py = k < 2 ? by0 : by1;
      const rx = px - CX[c];
      const ry = py - CY[c];
      const wx = rx * COS[c] - ry * SIN[c] + CX[c] + DX[c];
      const wy = rx * SIN[c] + ry * COS[c] + CY[c] + DY[c];
      if (wx < tx0) tx0 = wx;
      if (wx > tx1) tx1 = wx;
      if (wy < ty0) ty0 = wy;
      if (wy > ty1) ty1 = wy;
    }
    // 往外扩 2 像素：双线性要读邻居
    const ix0 = Math.max(0, Math.floor(tx0) - 2);
    const iy0 = Math.max(0, Math.floor(ty0) - 2);
    const ix1 = Math.min(width - 1, Math.ceil(tx1) + 2);
    const iy1 = Math.min(height - 1, Math.ceil(ty1) + 2);

    const cos = COS[c];
    const sin = SIN[c];
    const cxw = CX[c] + DX[c];
    const cyw = CY[c] + DY[c];
    const cx0 = CX[c];
    const cy0 = CY[c];

    for (let y = iy0; y <= iy1; y += 1) {
      const dyw = y - cyw;
      for (let x = ix0; x <= ix1; x += 1) {
        // 反向：先减位移，再反向转
        const dxw = x - cxw;
        const ux = dxw * cos + dyw * sin + cx0;
        const uy = -dxw * sin + dyw * cos + cy0;

        const sx = Math.round(ux);
        const sy = Math.round(uy);
        if (sx < 0 || sy < 0 || sx >= width || sy >= height) continue;
        const si = sy * width + sx;
        // 这一点必须真的属于这块
        if (OWN[si] !== c) continue;

        const i = y * width + x;
        const j = i * 4;

        // 缝：源空间里离块边界太近就留着底色
        if (seamHalf > 0 && EDGE[si] < seamHalf) continue;

        // 双线性取样。不能减 0.5：GX/GY 与像素下标是同一套坐标，
        // 减 0.5 会把 ux === x 拆成两半，位移为 0 也在模糊。
        const ix = Math.floor(ux);
        const iy = Math.floor(uy);
        const tx = ux - ix;
        const ty = uy - iy;
        const w00 = (1 - tx) * (1 - ty);
        const w10 = tx * (1 - ty);
        const w01 = (1 - tx) * ty;
        const w11 = tx * ty;
        const px0 = clamp(ix, 0, width - 1);
        const px1 = clamp(ix + 1, 0, width - 1);
        const py0 = clamp(iy, 0, height - 1);
        const py1 = clamp(iy + 1, 0, height - 1);
        const q00 = (py0 * width + px0) * 4;
        const q10 = (py0 * width + px1) * 4;
        const q01 = (py1 * width + px0) * 4;
        const q11 = (py1 * width + px1) * 4;

        const a = src[q00 + 3] * w00 + src[q10 + 3] * w10 + src[q01 + 3] * w01 + src[q11 + 3] * w11;
        // 取到透明处就跳过 —— 保持底色，不要把透明的黑抹上去
        if (a < 1) continue;

        let r = src[q00] * w00 + src[q10] * w10 + src[q01] * w01 + src[q11] * w11;
        let g = src[q00 + 1] * w00 + src[q10 + 1] * w10 + src[q01 + 1] * w01 + src[q11 + 1] * w11;
        let b = src[q00 + 2] * w00 + src[q10 + 2] * w10 + src[q01 + 2] * w01 + src[q11 + 2] * w11;

        // 断面明暗：离块边界越近越亮（斜切面朝光），只在 bevel 那一圈
        if (bevelK > 0.01) {
          const t = clamp01(1 - EDGE[si] / bevelPx);
          if (t > 0) {
            // 亮暗方向由块 id 决定，免得所有碎块一个色
            const lit = hash3(c, 53, o.seed + 977) > 0.5 ? 1 : -1;
            const g2 = t * t * bevelK * 0.55 * lit;
            r += g2 * 210;
            g += g2 * 210;
            b += g2 * 195;
          }
        }

        data[j] = r;
        data[j + 1] = g;
        data[j + 2] = b;
        data[j + 3] = opaque ? 255 : a;
        touched += 1;
      }
    }
  }

  // 统计真正有像素的块数
  const seen = new Set();
  for (let i = 0; i < pixels; i += 1) {
    if (OWN[i] >= 0) seen.add(OWN[i]);
  }
  out.pieces = seen.size;
  out.touched = touched;
  return out;
}
