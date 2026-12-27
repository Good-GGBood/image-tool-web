/**
 * 龟裂 —— 漆层/釉面/清漆粘在支撑物上，干缩到裂开，裂成一张互相咬住的网。
 *
 * 模型搬自 GitHub：darkfrei/brittle-craquelure-lua（MIT）。它用相场断裂力学算这件事，
 * 不是画图案，给了三个能直接用的量：
 *   · 剪切滞后长度 le —— 裂缝两侧的应力在几个 le 内长回来，所以裂纹间距 ≈ 2.7 le，
 *     而且老裂缝会挡住新裂缝（T 形接头就是这么来的）；
 *   · Griffith 能量判据 —— 裂缝往前跑要「释放的弹性能付得起新裂面」，付不起就停；
 *   · 强度判据 —— 应力先到材料强度，裂缝才起头，起头点由应力场与强度散布决定。
 * 它的完整求解器是相场 + 共轭梯度，192×192 要 30 秒到 4 分钟，搬进浏览器面板没法拖滑杆。
 * 这里搬模型、把求解器换成离散裂缝生长（一条条往前走到顶住老裂缝为止），快两个数量级，
 * 定性结果一样：间距跟着 le 走、后裂的停在先裂的上、各向异性把裂纹拧到一个方向。
 *
 * 五条判据：
 *
 *   1. 裂纹是一张**网**，不是一堆散线。
 *      每条裂缝从应力最高处起头，往前长，顶到已有裂缝就停（T 形接头），所以最后围成
 *      一块块闭合的岛。散线放大看是划痕，不是龟裂。
 *
 *   2. 应力要**分两轴**算，不然长不出网。
 *      一条竖裂缝只卸掉「横向」那份张力，顺着它的那份还在 —— 所以下一批裂缝必然横着长，
 *      横着长才会顶到竖裂缝上。用一个标量应力场的话，裂缝只会平行地躲开彼此，
 *      永远接不上（第一版就是这么错的：50 个互不相连的碎块，最大的只占 8%）。
 *
 *   3. 岛的**大小跟着密度走**：应力在裂缝两侧 le 内恢复，下一条只能起在 2~3 个 le 之外。
 *      密度拉满是岛变小、缝变密，不是同一条缝加粗。
 *
 *   4. 裂缝**有厚度**：缝里是暗的，缝的一侧有一道被顶起来的亮唇。
 *      只画一条深线是「拿铅笔画了几道」，亮唇才是漆膜翘起来的那一下。
 *
 *   5. 可以**拿金补**（金缮）：金填在裂缝里，宽窄跟着缝走。
 *      这跟烫金不同 —— 烫金是整幅换成金属膜，金缮只补在裂缝里。
 *
 * 排序：跟锈蚀、木纹同一格（表面材质，在调色之后、锐化之前），但要在木纹之后：
 * 先有这块料，料老了才裂；反过来先裂再换料，等于把裂纹洗掉了。
 */

export const MIN_DENSITY = 0;
export const MAX_DENSITY = 100;
export const MIN_DEPTH = 0;
export const MAX_DEPTH = 100;
export const MIN_AGE = 0;
export const MAX_AGE = 100;
export const MIN_ANGLE = 0;
export const MAX_ANGLE = 180;
export const MIN_ANISO = 0;
export const MAX_ANISO = 100;

/** 两种补法：留黑缝，或者拿金补上。 */
export const KINDS = [
  ["craquelure", "龟裂（留缝）"],
  ["kintsugi", "金缮（填金）"],
];

export const PRESETS = [
  { key: "glaze", label: "釉面冰裂", amount: 75, kind: "craquelure", density: 55, depth: 45, age: 35, angle: 90, aniso: 20, seed: 11 },
  { key: "panel", label: "老木板", amount: 80, kind: "craquelure", density: 35, depth: 70, age: 65, angle: 0, aniso: 70, seed: 7 },
  { key: "kintsugi", label: "金缮", amount: 85, kind: "kintsugi", density: 45, depth: 60, age: 50, angle: 90, aniso: 30, seed: 23 },
  { key: "hairline", label: "细开片", amount: 55, kind: "craquelure", density: 80, depth: 30, age: 20, angle: 90, aniso: 10, seed: 41 },
];

export const DEFAULT = {
  amount: 0,
  kind: "craquelure",
  density: 45,
  depth: 55,
  age: 40,
  angle: 90,
  aniso: 35,
  seed: 11,
};

/** 模拟网格短边的格数：裂纹几何在这个尺度上算，跟图像尺寸无关。 */
const GRID = 144;
/** 剪切滞后长度 le 的上下限（格），取自原仓库预设的 3~12。 */
const LE_MIN = 3;
const LE_MAX = 12;
/** 裂缝每步走多长（格）。 */
const STEP = 0.9;
/** 一条裂缝最长走多少格。 */
const MAX_RUN = 96;
/** 裂面代价：付不起就停（格 · 单位应力）。 */
const GRIFFITH = 26;

const CRACK_RGB = [28, 24, 20];
const GOLD_RGB = [212, 168, 62];
const GOLD_HI = [255, 238, 176];

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function clamp01(v) {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function int(v, fallback, lo, hi) {
  if (v === null || v === undefined || v === "") return fallback;
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return clamp(Math.round(n), lo, hi);
}

export function normalize(input) {
  const o = input ?? {};
  return {
    amount: int(o.amount, DEFAULT.amount, 0, 100),
    kind: KINDS.some(([k]) => k === o.kind) ? o.kind : DEFAULT.kind,
    density: int(o.density, DEFAULT.density, MIN_DENSITY, MAX_DENSITY),
    depth: int(o.depth, DEFAULT.depth, MIN_DEPTH, MAX_DEPTH),
    age: int(o.age, DEFAULT.age, MIN_AGE, MAX_AGE),
    angle: int(o.angle, DEFAULT.angle, MIN_ANGLE, MAX_ANGLE),
    aniso: int(o.aniso, DEFAULT.aniso, MIN_ANISO, MAX_ANISO),
    seed: ((int(o.seed, DEFAULT.seed, -100000, 100000) % 100000) + 100000) % 100000,
  };
}

export function presetOf(key) {
  const hit = PRESETS.find((p) => p.key === key);
  if (!hit) return {};
  const { key: _k, label: _l, ...rest } = hit;
  return { ...rest };
}

export function isIdentity(input) {
  const o = input ?? {};
  return Number(o.amount ?? 0) <= 0.5;
}

/** 剪切滞后长度，单位是图像像素：岛的大小跟着它走。 */
export function leOf(density, width, height) {
  const t = (int(density, DEFAULT.density, MIN_DENSITY, MAX_DENSITY) - MIN_DENSITY) / (MAX_DENSITY - MIN_DENSITY);
  const short = Math.max(1, Math.min(width, height));
  return (short / GRID) * (LE_MAX - (LE_MAX - LE_MIN) * t);
}

function mulberry32(a) {
  let s = a >>> 0;
  return function rand() {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hash2(x, y, seed) {
  let h = Math.imul(x | 0, 668265263) ^ Math.imul(y | 0, 374761393) ^ Math.imul(seed | 0, 1442695041);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/**
 * 在 n×n 的网格上让裂缝长出来。
 * @returns {{segs:number[][][], damaged:number, joins:number}}
 */
function grow(n, o, rand) {
  const N = n * n;
  const D = new Uint8Array(N);
  const OWN = new Int32Array(N); // 哪条裂缝踩过这格：自己踩过的还能踩，别人的要停
  // 两轴张力：竖裂缝卸横向的（SX），横裂缝卸纵向的（SY）
  const SX = new Float32Array(N).fill(1);
  const SY = new Float32Array(N).fill(1);
  const K = new Float32Array(N);
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      // 强度散布，相关长度 2~4 格（原仓库 gc_corr = 3）
      const a = hash2(x >> 2, y >> 2, o.seed + 3);
      const b = hash2(x >> 1, y >> 1, o.seed + 9);
      K[y * n + x] = 0.72 + (a * 0.6 + b * 0.4) * 0.55;
    }
  }

  const le = LE_MAX - (LE_MAX - LE_MIN) * (o.density / 100);
  const reach = Math.ceil(le * 2.8);
  // 裂纹间距 ≈ 2.7 le（原仓库实测：预设 2 的岛平均 2.7 le 宽），于是裂纹总长 ≈ 网格边长² / 间距
  const spacing = 2.7 * le;
  const target = Math.min(Math.round(N * 0.34), Math.round((N / spacing) * 1.7));
  const axis = (o.angle * Math.PI) / 180;
  const aniso = o.aniso / 100;
  // 用户说的「走向」是裂纹走向，张力轴与它垂直
  const tx = Math.abs(Math.cos(axis + Math.PI / 2));
  const ty = Math.abs(Math.sin(axis + Math.PI / 2));
  const bx = 1 + 0.7 * aniso * tx;
  const by = 1 + 0.7 * aniso * ty;
  for (let i = 0; i < N; i++) {
    SX[i] = bx;
    SY[i] = by;
  }
  // 方向抖动：各向异性越强，抖动越小，回正越狠（不然裂缝是随机游走，走向白设）
  const turn = (0.34 - 0.16 * (o.density / 100)) * (1 - 0.65 * aniso);
  const branchP = 0.05 + 0.05 * (1 - o.density / 100);

  const segs = [];
  let damaged = 0;
  let joins = 0;
  let tries = 0;

  // 一条裂缝只在自己两侧卸载那一份张力，缝尖前方不卸载 ——
  // 尖端是应力集中，不是应力释放；卸错了每条裂缝走两步就把自己的前路抹平。
  const release = (cx, cy, dir) => {
    const cs = Math.cos(dir);
    const sn = Math.sin(dir);
    const vertical = Math.abs(sn) > Math.abs(cs);
    const x0 = Math.max(0, Math.floor(cx) - reach);
    const x1 = Math.min(n - 1, Math.ceil(cx) + reach);
    const y0 = Math.max(0, Math.floor(cy) - reach);
    const y1 = Math.min(n - 1, Math.ceil(cy) + reach);
    for (let y = y0; y <= y1; y++) {
      const dy = y - cy;
      for (let x = x0; x <= x1; x++) {
        const dx = x - cx;
        const par = dx * cs + dy * sn;
        if (par > 0) continue;
        const per = -dx * sn + dy * cs;
        const d = Math.sqrt(per * per + par * par * 0.2);
        if (d > reach) continue;
        // 剪切滞后：离缝 d 处的应力恢复成 base·(1 - exp(-d/le))
        // 恢复的是**各向异性的远场**，不是 1 —— 否则缝两侧一卸载，
        // 另一轴就翻上来当主角，各向异性被自己的裂缝抹平（实测走向比值掉回 1.08）。
        const base = vertical ? bx : by;
        const v = base * (1 - Math.exp(-d / le));
        const i = y * n + x;
        const S = vertical ? SX : SY;
        if (v < S[i]) S[i] = v;
      }
    }
  };

  while (damaged < target && tries < 900) {
    tries += 1;
    let bx0 = 0;
    let by0 = 0;
    let best = -1;
    let bestDir = 0;
    // 起头点：六成起在已有裂缝的旁边（缺口/缝尖先裂），四成撒在别处 ——
    // 起在缝边上，新缝一长出来就跟老缝连着，网才连成一张。
    const nearOld = damaged > 0 && rand() < 0.6;
    let anchor = null;
    for (let k = 0; k < 22; k++) {
      let x = Math.floor(rand() * n);
      let y = Math.floor(rand() * n);
      if (nearOld) {
        const px = Math.floor(rand() * n);
        const py = Math.floor(rand() * n);
        if (D[py * n + px]) {
          anchor = [px + 0.5, py + 0.5];
          x = clamp(px + (rand() < 0.5 ? -1 : 1), 0, n - 1);
          y = clamp(py + (rand() < 0.5 ? -1 : 1), 0, n - 1);
        }
      }
      const i = y * n + x;
      if (D[i]) continue;
      const sx = SX[i];
      const sy = SY[i];
      // 裂缝垂直于更强的那一轴张力；各向异性强时统一走「走向」，别让局部卸载把方向翻过来
      const dir = aniso > 0.5 && rand() < aniso ? axis : sx > sy ? Math.PI / 2 : 0;
      const v = (sx > sy ? sx : sy) * K[i] * (0.85 + rand() * 0.3);
      if (v > best) {
        best = v;
        bx0 = x;
        by0 = y;
        bestDir = dir;
      }
    }
    if (best <= 0.03) break;

    const stack = [[bx0 + 0.5, by0 + 0.5, bestDir + (rand() - 0.5) * 1.2, 0]];
    let walkId = tries;
    while (stack.length) {
      const [sx0, sy0, sdir, depth0] = stack.pop();
      walkId += 1;
      let x = sx0;
      let y = sy0;
      let dir = sdir;
      const pts = anchor ? [anchor, [x, y]] : [[x, y]];
      let prevGi = -1;
      let budget = GRIFFITH;

      for (let step = 0; step < MAX_RUN; step++) {
        // 各向异性：把方向往「走向」上拽
        if (aniso > 0) {
          let diff = axis - dir;
          while (diff > Math.PI / 2) diff -= Math.PI;
          while (diff < -Math.PI / 2) diff += Math.PI;
          dir += diff * aniso * 0.3;
        }
        dir += (rand() - 0.5) * turn;
        x += Math.cos(dir) * STEP;
        y += Math.sin(dir) * STEP;
        if (x < 0.5 || y < 0.5 || x > n - 0.5 || y > n - 0.5) break;
        const gi = Math.floor(y) * n + Math.floor(x);
        // 自己绕回自己走过的格子 = 缝尖接回自己，停（不然一条缝来回描，长度是真实长度的四倍）
        if (D[gi] && OWN[gi] === walkId && gi !== prevGi) break;
        if (D[gi] && OWN[gi] !== walkId) {
          // 顶到老裂缝上：最后补一点到它身上，接缝才真的接上（差半格就是一条发丝缝）
          pts.push([Math.floor(x) + 0.5, Math.floor(y) + 0.5]);
          joins += 1;
          break;
        }

        const vertical = Math.abs(Math.sin(dir)) > Math.abs(Math.cos(dir));
        const base = vertical ? bx : by;
        // 归一化到「远场 = 1」：远场被各向异性抬到 1.7 时，(1 - s) 会变负数、预算反而越走越多
        const s = (vertical ? SX[gi] : SY[gi]) / base;
        // Griffith：往前一步释放的能量要付得起新裂面
        const cost = (1 - s) * STEP * 2.2;
        if (budget - cost < 0) break;
        budget -= cost;

        if (!D[gi]) {
          D[gi] = 1;
          OWN[gi] = walkId;
          damaged += 1;
        }
        prevGi = gi;
        release(x, y, dir);
        pts.push([x, y]);

        if (depth0 < 2 && rand() < branchP && s > 0.5) {
          // 各向异性强时，岔口走横交（矩形岛就是这么来的）；弱时随便岔
          const bAng = aniso > 0.5 ? Math.PI / 2 : 0.85;
          stack.push([x, y, dir + (rand() < 0.5 ? -bAng : bAng), depth0 + 1]);
        }
        if (damaged >= target) break;
      }
      if (pts.length > 1) segs.push(pts);
      if (damaged >= target) break;
    }
  }

  return { segs, damaged, joins };
}

/** 把裂缝线画进一张 w×h 的浮点场，值是「这一像素被裂缝盖住多少」。 */
function raster(field, w, h, segs, cell, widthPx, weight) {
  const half = Math.max(0.5, widthPx * 0.5);
  const pad = Math.ceil(half) + 1;
  for (const pts of segs) {
    for (let k = 1; k < pts.length; k++) {
      const ax = pts[k - 1][0] * cell;
      const ay = pts[k - 1][1] * cell;
      const bx = pts[k][0] * cell;
      const by = pts[k][1] * cell;
      const x0 = Math.max(0, Math.floor(Math.min(ax, bx) - pad));
      const x1 = Math.min(w - 1, Math.ceil(Math.max(ax, bx) + pad));
      const y0 = Math.max(0, Math.floor(Math.min(ay, by) - pad));
      const y1 = Math.min(h - 1, Math.ceil(Math.max(ay, by) + pad));
      const dx = bx - ax;
      const dy = by - ay;
      const len2 = dx * dx + dy * dy || 1;
      for (let y = y0; y <= y1; y++) {
        for (let x = x0; x <= x1; x++) {
          const px = x + 0.5;
          const py = y + 0.5;
          let t = ((px - ax) * dx + (py - ay) * dy) / len2;
          t = t < 0 ? 0 : t > 1 ? 1 : t;
          const ox = px - (ax + dx * t);
          const oy = py - (ay + dy * t);
          const d = Math.sqrt(ox * ox + oy * oy);
          const v = clamp(half + 0.5 - d, 0, 1) * weight;
          if (v <= 0) continue;
          const i = y * w + x;
          if (v > field[i]) field[i] = v;
        }
      }
    }
  }
}

let C = new Float32Array(0);

/**
 * 压一层龟裂。
 * @returns {{touched:number, cracks:number, cells:number, joins:number, le:number}}
 */
export function crackle(data, width, height, opts) {
  const o = normalize(opts);
  const out = { touched: 0, cracks: 0, cells: 0, joins: 0, le: leOf(o.density, width, height) };
  if (width <= 0 || height <= 0 || !data || data.length < width * height * 4) return out;
  if (isIdentity(o)) return out;

  const n = Math.min(GRID, Math.max(24, Math.round(Math.min(width, height))));
  const cell = Math.min(width, height) / n;
  const rand = mulberry32(o.seed * 2654435761 + 12345);
  const main = grow(n, o, rand);
  out.cracks = main.segs.length;
  out.cells = main.damaged;
  out.joins = main.joins;


  const np = width * height;
  if (C.length !== np) C = new Float32Array(np);
  else C.fill(0);

  // 裂缝宽度按短边折算：预览和导出看起来一样宽，不会预览更粗
  const short = Math.min(width, height);
  const base = (0.55 + 2.1 * (o.depth / 100)) * Math.max(0.6, short / 1100);
  raster(C, width, height, main.segs, cell, base, 1);

  // 老化：再来一张更密的细网压在下面 —— 开片不是一次裂完的
  if (o.age > 15) {
    const fine = grow(n, { ...o, density: Math.min(100, o.density + 32), seed: o.seed + 17 }, rand);
    out.cracks += fine.segs.length;
    raster(C, width, height, fine.segs, cell, base * 0.55, 0.55 * (o.age / 100) + 0.2);
  }

  const depthK = o.depth / 100;
  const ageK = o.age / 100;
  const gold = o.kind === "kintsugi";
  const tr = gold ? GOLD_RGB[0] : CRACK_RGB[0];
  const tg = gold ? GOLD_RGB[1] : CRACK_RGB[1];
  const tb = gold ? GOLD_RGB[2] : CRACK_RGB[2];
  const k0 = o.amount / 100;
  const shade = 0.55 + 0.45 * depthK;
  // 光从左上，亮唇落在裂缝的右下侧
  const ox = Math.max(1, Math.round(base * 1.6));

  for (let y = 0; y < height; y++) {
    const yUp = y - ox >= 0 ? y - ox : 0;
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      const j = i * 4;
      if (data[j + 3] === 0) continue;
      const c = C[i];
      const up = x - ox >= 0 ? C[yUp * width + (x - ox)] : 0;
      // 亮唇：紧挨裂缝、在光那一侧翘起来的那一条
      const lip = clamp01(up - c) * ageK * (1 - c);
      if (c <= 0.002 && lip <= 0.002) continue;

      if (c > 0.002) {
        const k = c * shade * (0.55 + 0.45 * depthK);
        const spec = gold ? clamp01(c - 0.55) * 0.9 : 0;
        const r = tr + (GOLD_HI[0] - tr) * spec;
        const g = tg + (GOLD_HI[1] - tg) * spec;
        const b = tb + (GOLD_HI[2] - tb) * spec;
        data[j] += (r - data[j]) * k * k0;
        data[j + 1] += (g - data[j + 1]) * k * k0;
        data[j + 2] += (b - data[j + 2]) * k * k0;
      }
      if (lip > 0.002) {
        const l = lip * 0.34 * k0;
        data[j] += (255 - data[j]) * l;
        data[j + 1] += (252 - data[j + 1]) * l;
        data[j + 2] += (244 - data[j + 2]) * l;
      }
      out.touched += 1;
    }
  }

  return out;
}
