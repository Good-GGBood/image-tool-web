// 索引色：把整幅图真的减到 N 种颜色（N 可调 2–256），再按 N 色重新画一遍。
// 与已有功能的分界：`palette.js` 是**提取**调色板（不改像素），`dither.js` 是**逐通道等距减级**
// （减完还是连续色调的网格），这里是**减到一组位置任意的颜色**——调色板由图像自己决定。
//
// 三块搬自 image-q（Igor Bezkrovnyi, MIT，https://github.com/ibezkrovnyi/image-quantization）：
//
//   1. `palette/wu/wuQuant.ts` —— Wu 的三维矩量化：按 5 bit/通道归进 32³ 色格，算三维前缀和
//      （权重 + 三通道一阶矩 + 二阶矩），每次挑方差最大的盒子沿某个轴切一刀，切点取
//      「两半各自的 (Σc)²/W 之和最大」的位置。判据是方差而不是像素数，大片单色不会被切碎。
//   2. `image/spaceFillingCurves/hilbertCurve.ts` —— 用希尔伯特曲线定遍历次序：曲线上相邻的两格
//      在画面上一定相邻，误差才能沿一条连续的路传下去，不会在行末跳回行首时留一道接缝。
//   3. `image/riemersma.ts` —— Riemersma 抖动：16 格环形队列存最近 16 步的量化误差，权重按
//      `exp(ln(N)/(N−1))` 逐格放大再除以 N，越近的一步越重。
//
// 与原库的差别：
//   - 原库把 alpha 当第四维量化，这里只量化 RGB，alpha 原样带过 —— 面板都作用在不透明图上；
//     少一维，矩表从 4 维降到 3 维，内存少 32 倍。
//   - 原库用 `Point` 对象数组（每像素一个对象），这里全程定型数组：
//     1200×900 少建 108 万个对象，量化跑到百毫秒级。
//   - 原库的希尔伯特遍历是生成器递归，这里按尺寸缓存一张次序表，拖滑杆时不重走曲线。
//   - 「蛇形」也是同一张次序表的另一种填法，所以三种模式共用一条量化主干。
// 零 DOM：只吃 {data,width,height} 形状的对象。

export const DEFAULT = {
  amount: 0, // 强度，0 = 一个字节都不动
  colors: 16, // 减到几种颜色
  mode: "riemersma", // 希尔伯特抖动 / 最近色 / 蛇形扩散
};

export const MIN_COLORS = 2;
export const MAX_COLORS = 256;

export const MODES = [
  ["riemersma", "希尔伯特抖动"],
  ["nearest", "最近色"],
  ["raster", "蛇形扩散"],
];

/** 面板上的档位：2 / 4 / 8 / 16 / 32 / 64 / 128 / 256 */
export const COLOR_STEPS = [2, 4, 8, 16, 32, 64, 128, 256];

/** 每个通道保留 5 位 —— 32³ = 32768 个色格，Wu 论文给的经典折衷 */
const BITS = 5;
const SIDE = 1 << BITS;
const SIDE1 = SIDE + 1;
const CELLS = SIDE1 * SIDE1 * SIDE1;

/** 误差队列长度与传播强度，取原库默认值 */
const QUEUE = 16;
const PROPAGATION = 1;

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

/** 参数归一化：颜色数夹到 2–256 并取整，强度夹到 0–100，模式不认识就退回默认 */
export function normalize(opts) {
  const src = opts ?? {};
  const amount = Number(src.amount);
  const colors = Number(src.colors);
  return {
    amount: Number.isFinite(amount) ? clamp(Math.round(amount), 0, 100) : DEFAULT.amount,
    colors: Number.isFinite(colors) ? clamp(Math.round(colors), MIN_COLORS, MAX_COLORS) : DEFAULT.colors,
    mode: MODES.some(([k]) => k === src.mode) ? src.mode : DEFAULT.mode,
  };
}

/** 默认参数下不碰像素 —— 工作区初始状态就是它，写错等于每张图都被减色 */
export function isIdentity(opts) {
  return normalize(opts).amount === 0;
}

const at = (r, g, b) => (r * SIDE1 + g) * SIDE1 + b;

/** 五个三维矩表做完前缀和后，任意盒子的积分用八个角就能取出来 */
function momentsOf(data, pixels) {
  const W = new Float64Array(CELLS);
  const MR = new Float64Array(CELLS);
  const MG = new Float64Array(CELLS);
  const MB = new Float64Array(CELLS);
  const M2 = new Float64Array(CELLS);
  const shift = 8 - BITS;

  for (let p = 0; p < pixels; p += 1) {
    const i = p << 2;
    if (data[i + 3] === 0) continue; // 全透明像素不参与配色
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    const k = at((r >> shift) + 1, (g >> shift) + 1, (b >> shift) + 1);
    W[k] += 1;
    MR[k] += r;
    MG[k] += g;
    MB[k] += b;
    M2[k] += r * r + g * g + b * b;
  }

  prefixSum([W, MR, MG, MB, M2]);
  return { W, MR, MG, MB, M2 };
}

/**
 * 五张表一起做三维前缀和。同一次下标算七次加法的偏移量，五张表共用 ——
 * 分开写就是五份一模一样的下标算术，慢一倍。
 */
function prefixSum(arrays) {
  const tables = arrays.length;
  const stepG = SIDE1;
  const stepR = SIDE1 * SIDE1;
  const g1 = stepG + 1;
  const r1 = stepR + 1;
  const rg = stepR + stepG;
  const rg1 = rg + 1;
  for (let r = 1; r <= SIDE; r += 1) {
    for (let g = 1; g <= SIDE; g += 1) {
      for (let b = 1; b <= SIDE; b += 1) {
        const k = at(r, g, b);
        for (let t = 0; t < tables; t += 1) {
          const a = arrays[t];
          a[k] += a[k - 1] + a[k - stepG] + a[k - stepR]
            - a[k - g1] - a[k - r1] - a[k - rg] + a[k - rg1];
        }
      }
    }
  }
}

/** 盒子的积：八个角容斥。盒子用 [min,max) 的格边界表示 */
function volume(m, box) {
  const a = at(box.rMax, box.gMax, box.bMax);
  const b = at(box.rMax, box.gMax, box.bMin);
  const c = at(box.rMax, box.gMin, box.bMax);
  const d = at(box.rMax, box.gMin, box.bMin);
  const e = at(box.rMin, box.gMax, box.bMax);
  const f = at(box.rMin, box.gMax, box.bMin);
  const g = at(box.rMin, box.gMin, box.bMax);
  const h = at(box.rMin, box.gMin, box.bMin);
  return m[a] - m[b] - m[c] + m[d] - m[e] + m[f] + m[g] - m[h];
}

/** 盒子内的总方差：越大说明这块里的颜色越散，越该细分 */
function varianceOf(m, box) {
  const w = volume(m.W, box);
  if (w <= 0) return 0;
  const sr = volume(m.MR, box);
  const sg = volume(m.MG, box);
  const sb = volume(m.MB, box);
  return volume(m.M2, box) - (sr * sr + sg * sg + sb * sb) / w;
}

const AXES = ["r", "g", "b"];

/**
 * 沿某轴找最佳切点：切完之后两半各自的 `(Σc)²/W` 之和最大。
 * 这个量衡量的是「两半各自有多紧凑」，所以切点落在颜色真正分得开的位置，而不是像素数的一半。
 */
function bestCut(m, box, axis) {
  let bestPos = -1;
  let bestScore = 0;
  const whole = {
    r: volume(m.MR, box),
    g: volume(m.MG, box),
    b: volume(m.MB, box),
  };
  for (let p = box[`${axis}Min`] + 1; p < box[`${axis}Max`]; p += 1) {
    const left = { ...box, [`${axis}Max`]: p };
    const wl = volume(m.W, left);
    if (wl <= 0) continue;
    const wr = volume(m.W, box) - wl;
    if (wr <= 0) continue;
    const lr = volume(m.MR, left);
    const lg = volume(m.MG, left);
    const lb = volume(m.MB, left);
    const rr = whole.r - lr;
    const rg = whole.g - lg;
    const rb = whole.b - lb;
    const score = (lr * lr + lg * lg + lb * lb) / wl + (rr * rr + rg * rg + rb * rb) / wr;
    if (score > bestScore) {
      bestScore = score;
      bestPos = p;
    }
  }
  return { position: bestPos, score: bestScore };
}

/** 切一刀：三轴各找一次切点，取分数最高的方向。切不动返回 null */
function splitBox(m, box) {
  let best = null;
  let bestAxis = "";
  for (const axis of AXES) {
    const cut = bestCut(m, box, axis);
    if (cut.position < 0) continue;
    if (!best || cut.score > best.score) {
      best = cut;
      bestAxis = axis;
    }
  }
  if (!best) return null;
  const second = { ...box, [`${bestAxis}Min`]: best.position };
  box[`${bestAxis}Max`] = best.position;
  return second;
}

/**
 * 取出 N 色调色板：反复切当前方差最大的盒子，切到 N 个为止。
 * 返回按亮度排好序的 `[[r,g,b], …]` —— 次序固定，同一张图两次跑出同样的板。
 * @returns {number[][]}
 */
export function buildPalette(data, width, height, colors) {
  const out = [];
  const pixels = Math.min((data?.length ?? 0) >> 2, width * height);
  if (!data || pixels <= 0) return out;
  const m = momentsOf(data, pixels);
  const n = clamp(Math.round(colors) || DEFAULT.colors, MIN_COLORS, MAX_COLORS);

  const boxes = [{ rMin: 0, rMax: SIDE, gMin: 0, gMax: SIDE, bMin: 0, bMax: SIDE }];
  const dead = new Set();
  while (boxes.length < n) {
    let pick = -1;
    let pickVar = 0;
    for (let i = 0; i < boxes.length; i += 1) {
      if (dead.has(i)) continue;
      const v = varianceOf(m, boxes[i]);
      if (v > pickVar) {
        pickVar = v;
        pick = i;
      }
    }
    if (pick < 0) break; // 所有盒子都切不动了，颜色数就到这儿
    const second = splitBox(m, boxes[pick]);
    if (!second) {
      dead.add(pick);
      continue;
    }
    boxes.push(second);
  }

  const seen = new Set();
  for (const box of boxes) {
    const w = volume(m.W, box);
    if (w <= 0) continue;
    const r = Math.round(volume(m.MR, box) / w);
    const g = Math.round(volume(m.MG, box) / w);
    const b = Math.round(volume(m.MB, box) / w);
    const key = (r << 16) | (g << 8) | b;
    if (seen.has(key)) continue; // 两个盒子的均值撞了，只留一个
    seen.add(key);
    out.push([r, g, b]);
  }
  out.sort((p, q) => p[0] * 77 + p[1] * 151 + p[2] * 28 - (q[0] * 77 + q[1] * 151 + q[2] * 28));
  return out;
}

/**
 * 希尔伯特曲线第 d 格的坐标，`n` 必须是 2 的幂。
 * 这就是 Wikipedia「Hilbert curve」条目里的 d2xy：每次往低两位取 rx/ry，
 * 下三角（ry === 0）先转一下再落位 —— 转那步保证曲线首尾相接、不交叉。
 */
export function hilbertAt(n, d) {
  let x = 0;
  let y = 0;
  let t = d;
  for (let s = 1; s < n; s *= 2) {
    const rx = (t >> 1) & 1;
    const ry = (t ^ rx) & 1;
    if (ry === 0) {
      if (rx === 1) {
        x = s - 1 - x;
        y = s - 1 - y;
      }
      const tmp = x;
      x = y;
      y = tmp;
    }
    x += s * rx;
    y += s * ry;
    t >>= 2;
  }
  return [x, y];
}

/** 曲线边长取 ≥ max(w,h) 的最小 2 的幂 */
export function hilbertSize(width, height) {
  let n = 1;
  while (n < width || n < height) n *= 2;
  return n;
}

/**
 * 铺一条希尔伯特曲线，只走进与画面相交的子方块。
 *
 * 不剪枝的话要先把 n² 格走一遍（n 取 ≥ max(w,h) 的 2 的幂）：528×352 的 n 是 1024，
 * 106 万格里只有 18% 落在画面上，白跑五倍；3000×2000 的 n 是 4096，要跑 1678 万格，
 * 拖一次滑杆就卡几秒。剪枝之后代价与画面面积同阶。
 *
 * 递归用的是标准向量写法 `hilbert(x0, y0, xi, xj, yi, yj, n)`（Wikipedia「Hilbert curve」）：
 * 四个子方块按 A→B→C→D 分派，B、C 方向不变，A 把两个方向向量对调，D 把两个都取负 ——
 * 靠给向量取负完成旋转，不用翻折坐标，也就不会写错象限。
 */
function hilbertWalk(width, height, out) {
  const n = hilbertSize(width, height);
  let depth = 0;
  while (1 << depth < n) depth += 1;
  let k = 0;

  /** 这个子方块的包围盒跟画面有没有交 —— 只算四个角里的极值，不做逐格判断 */
  const hit = (x0, y0, xi, xj, yi, yj) => {
    const xs = [x0, x0 + xi, x0 + yi, x0 + xi + yi];
    const ys = [y0, y0 + xj, y0 + yj, y0 + xj + yj];
    let minX = xs[0];
    let maxX = xs[0];
    let minY = ys[0];
    let maxY = ys[0];
    for (let i = 1; i < 4; i += 1) {
      if (xs[i] < minX) minX = xs[i];
      if (xs[i] > maxX) maxX = xs[i];
      if (ys[i] < minY) minY = ys[i];
      if (ys[i] > maxY) maxY = ys[i];
    }
    return maxX >= 0 && maxY >= 0 && minX < width && minY < height;
  };

  const walk = (x0, y0, xi, xj, yi, yj, level) => {
    if (level === 0) {
      // 标准向量写法落点是格子中心（半整数），取整才是格子下标
      const x = Math.floor(x0 + (xi + yi) / 2);
      const y = Math.floor(y0 + (xj + yj) / 2);
      if (x >= 0 && x < width && y >= 0 && y < height && k < out.length) {
        out[k++] = y * width + x;
      }
      return;
    }
    const hx = xi / 2;
    const hxj = xj / 2;
    const hy = yi / 2;
    const hyj = yj / 2;
    const next = level - 1;
    // A：方向对调
    if (hit(x0, y0, hy, hyj, hx, hxj)) walk(x0, y0, hy, hyj, hx, hxj, next);
    // B：同向，往 xi 方向挪半格
    if (hit(x0 + hx, y0 + hxj, hx, hxj, hy, hyj)) {
      walk(x0 + hx, y0 + hxj, hx, hxj, hy, hyj, next);
    }
    // C：同向，再往 yi 方向挪半格
    if (hit(x0 + hx + hy, y0 + hxj + hyj, hx, hxj, hy, hyj)) {
      walk(x0 + hx + hy, y0 + hxj + hyj, hx, hxj, hy, hyj, next);
    }
    // D：两个方向都取负
    if (hit(x0 + hx + yi, y0 + hxj + yj, -hy, -hyj, -hx, -hxj)) {
      walk(x0 + hx + yi, y0 + hxj + yj, -hy, -hyj, -hx, -hxj, next);
    }
  };

  // 起始向量：x 方向沿 y 轴、y 方向沿 x 轴 —— 与 hilbertAt（Wikipedia d2xy）同一个手性。
  // 两个都对，但两者必须一致：判据里要拿逐点版当参照，不一致就说明有一边写错了。
  walk(0, 0, 0, n, n, 0, depth);
  return k;
}

/** 按尺寸缓存遍历次序：连拖滑杆时不重走曲线。只留一条，换图就换掉，不然会攒住几十 MB */
const ORDER_CACHE = new Map();

/**
 * 遍历次序表。`mode` 为 `raster` 时是逐行蛇形（偶数行正、奇数行反），
 * 其余走希尔伯特曲线。返回的 Uint32Array 是落在画面内的像素下标，按遍历次序排列。
 */
export function traversalOrder(width, height, mode) {
  const snake = mode === "raster";
  const key = `${width}x${height}${snake ? "s" : "h"}`;
  const hit = ORDER_CACHE.get(key);
  if (hit) return hit;
  const total = width * height;
  const out = new Uint32Array(total);
  if (snake) {
    let k = 0;
    for (let y = 0; y < height; y += 1) {
      const back = (y & 1) === 1;
      for (let s = 0; s < width; s += 1) out[k++] = y * width + (back ? width - 1 - s : s);
    }
  } else {
    // 剪枝正确的话每个像素恰好走到一次，返回的计数就该等于总像素数；
    // 少了说明包围盒判断写错了，直接抛错比默默留一堆 0 更好查。
    const filled = hilbertWalk(width, height, out);
    if (filled !== total) throw new Error(`希尔伯特遍历漏格：${filled} / ${total}`);
  }
  ORDER_CACHE.clear();
  ORDER_CACHE.set(key, out);
  return out;
}

/** 误差队列的衰减权重：逐格按 exp(ln(N)/(N−1)) 放大，越近的一步越重 */
const WEIGHTS = (() => {
  const w = new Float64Array(QUEUE);
  const multiplier = Math.exp(Math.log(QUEUE) / (QUEUE - 1));
  let next = 1;
  for (let i = 0; i < QUEUE; i += 1) {
    w[i] = (((next + 0.5) | 0) / QUEUE) * PROPAGATION;
    next *= multiplier;
  }
  return w;
})();

/**
 * 5 bit/通道的最近色查表：32768 格，每格存「格子中心最近的那个调色板项」。
 * 建表 32768 × N 次距离（N=64 时 210 万次，约 15 ms），之后每像素一次查表。
 * 1200×900 从 1931 ms 降到百毫秒级。
 *
 * 精度代价：格子中心与实际像素最多差半个格（4/255）。调色板本身就是按同样的
 * 5 bit 格子求出来的，所以只有落在两个调色板项「势力边界」上的像素才可能选错邻居。
 */
function nearestTable(pr, pg, pb, count) {
  const table = new Uint8Array(SIDE * SIDE * SIDE);
  for (let r = 0; r < SIDE; r += 1) {
    const cr = (r << (8 - BITS)) + (1 << (7 - BITS));
    for (let g = 0; g < SIDE; g += 1) {
      const cg = (g << (8 - BITS)) + (1 << (7 - BITS));
      for (let b = 0; b < SIDE; b += 1) {
        const cb = (b << (8 - BITS)) + (1 << (7 - BITS));
        let best = 0;
        let bestD = Infinity;
        for (let k = 0; k < count; k += 1) {
          const dr = cr - pr[k];
          const dg = cg - pg[k];
          const db = cb - pb[k];
          const d = dr * dr + dg * dg + db * db;
          if (d < bestD) {
            bestD = d;
            best = k;
            if (d === 0) break;
          }
        }
        table[(r * SIDE + g) * SIDE + b] = best;
      }
    }
  }
  return table;
}

/**
 * 索引色。
 * @param {Uint8ClampedArray} data RGBA，原地改
 * @param {number} width
 * @param {number} height
 * @param {object} opts
 * @returns {{touched:number, colors:number, distinct:number, palette:number[][], rmse:number}}
 */
export function indexedColor(data, width, height, opts = {}) {
  const o = normalize(opts);
  const out = { touched: 0, colors: 0, distinct: 0, palette: [], rmse: 0 };
  if (!data || width < 1 || height < 1 || data.length < width * height * 4) return out;
  if (o.amount === 0) return out;

  const palette = buildPalette(data, width, height, o.colors);
  out.palette = palette;
  out.colors = palette.length;
  if (!palette.length) return out;

  const count = palette.length;
  const pr = new Uint8Array(count);
  const pg = new Uint8Array(count);
  const pb = new Uint8Array(count);
  for (let k = 0; k < count; k += 1) {
    pr[k] = palette[k][0];
    pg[k] = palette[k][1];
    pb[k] = palette[k][2];
  }

  const table = nearestTable(pr, pg, pb, count);
  const shift = 8 - BITS;
  const pixels = width * height;
  const kMix = o.amount / 100;
  // 半强度才需要留一份原样做混合；拉满就直接改，省一次整图拷贝
  const source = kMix < 1 ? new Uint8ClampedArray(data) : data;
  const diffuse = o.mode !== "nearest";
  const order = diffuse ? traversalOrder(width, height, o.mode) : null;
  const queue = diffuse ? new Float64Array(QUEUE * 3) : null;
  let head = 0;
  let se = 0;

  for (let n = 0; n < pixels; n += 1) {
    const i = (order ? order[n] : n) << 2;
    if (data[i + 3] === 0) continue;

    const or = source[i];
    const og = source[i + 1];
    const ob = source[i + 2];
    let r = or;
    let g = og;
    let b = ob;

    if (queue) {
      // 最近 16 步的误差按距离加权加回来，再一起量化
      let ar = 0;
      let ag = 0;
      let ab = 0;
      for (let q = 0; q < QUEUE; q += 1) {
        const slot = ((q + head) % QUEUE) * 3;
        const w = WEIGHTS[q];
        ar += queue[slot] * w;
        ag += queue[slot + 1] * w;
        ab += queue[slot + 2] * w;
      }
      r = clamp(Math.round(r + ar), 0, 255);
      g = clamp(Math.round(g + ag), 0, 255);
      b = clamp(Math.round(b + ab), 0, 255);
    }

    const k = table[((r >> shift) * SIDE + (g >> shift)) * SIDE + (b >> shift)];

    if (queue) {
      // 误差记的是「原样 − 量化结果」：加进来的扰动本身是上一轮的修正，不能算进这一轮
      head = (head + 1) % QUEUE;
      const slot = ((head + QUEUE - 1) % QUEUE) * 3;
      queue[slot] = or - pr[k];
      queue[slot + 1] = og - pg[k];
      queue[slot + 2] = ob - pb[k];
    }

    if (source === data) {
      data[i] = pr[k];
      data[i + 1] = pg[k];
      data[i + 2] = pb[k];
    } else {
      data[i] = Math.round(source[i] + (pr[k] - source[i]) * kMix);
      data[i + 1] = Math.round(source[i + 1] + (pg[k] - source[i + 1]) * kMix);
      data[i + 2] = Math.round(source[i + 2] + (pb[k] - source[i + 2]) * kMix);
    }
    // 误差在这里就累：满强度时 source 就是 data，事后比等于自己比自己，永远是 0
    const er = data[i] - or;
    const eg = data[i + 1] - og;
    const eb = data[i + 2] - ob;
    se += er * er + eg * eg + eb * eb;
    out.touched += 1;
  }

  // 真正的颜色种数：量化之后画面里还剩几种 —— 这是「索引色」最直接的判据
  const seen = new Set();
  for (let p = 0; p < pixels; p += 1) {
    const i = p << 2;
    if (data[i + 3] === 0) continue;
    seen.add((data[i] << 16) | (data[i + 1] << 8) | data[i + 2]);
  }
  out.distinct = seen.size;
  out.rmse = out.touched > 0 ? Math.sqrt(se / (out.touched * 3)) : 0;
  return out;
}
