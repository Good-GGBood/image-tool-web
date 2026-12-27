/**
 * 刻线 —— 把照片刻成一块铜版。
 *
 * 算法搬自 GitHub 上的 [`keijiro/KinoHatch`](https://github.com/keijiro/KinoHatch)（**Unlicense**，
 * 公有领域，作者 keijiro）。搬的是它那个 `Hatching()` 的全部数学：
 *
 *   ```
 *   p1   = dot(uv, dir) * repeat;                       // 沿方向的“势”
 *   nsp  = float2(dot(uv, dir * float2(1, -1)),          // 噪声的第一个坐标：沿着这条线走
 *                 floor(p1) * 11.4729 / repeat + seed);  // 第二个坐标：第几条线
 *   disp = snoise(nsp * repeat * waviness * 2) * 0.2 * displacement / repeat;
 *   p2   = dot(uv + dir * disp, dir) * repeat;
 *   d    = abs(1 - 2 * frac(p2));                        // 离线中心多远，0 是正中，1 是两线中间
 *   return saturate((thresh - thickness + d) * 400 / repeat);
 *   ```
 *
 * 三处是这套刻线观感的关键，缺一样就变成一片平条纹：
 *
 *   1. **噪声的第二个坐标是「第几条线」**（`floor(p1)`），不是 y —— 所以同一条线上所有像素拿到
 *      的是同一个扰动，线才是整条整条地弯，而不是整幅图糊成一片噪声。
 *   2. **`d` 用的是 `frac` 的三角波**：一条线的粗细从中心往两边连续变化，暗的地方不是把线调灰，
 *      而是让线本身变宽，直到两条线贴在一起 —— 铜版上就是这么做出层次的。
 *   3. **两层反向交叉、阈值一段比一段高**：原库 `Hatching(uv, (1,1), Range01(lm, .4, 1))` 与
 *      `Hatching(uv, (1,-1), Range01(lm, .1, .7))`。中间调只有一组线，暗部才叠上交叉线。
 *
 * 判据：
 *
 *   1. 白纸不落墨：纯白图上覆盖率 0，一个像素都不改。
 *   2. 纯黑整块：纯黑图上覆盖率 1，整幅变成墨色。
 *   3. 覆盖率随亮度单调：八级灰阶，从白到黑覆盖率不能回头。
 *   4. 不弯就是直：弯曲为 0 时，沿刻线方向上覆盖率完全不变。
 *   5. 线距说了算：角度 0、弯曲 0 时，竖直方向上的线数 = ⌈高 / 线距⌉。
 *   6. 同参数同 seed 出同一块。
 */

export const MIN_SPACING = 3;
export const MAX_SPACING = 24;
export const MIN_LAYERS = 1;
export const MAX_LAYERS = 3;

/** 纸色。刻线是白纸上压墨，纸本身不动。 */
export const PAPER = [246, 242, 232];

/** 四档墨。 */
export const INKS = [
  ["black", "黑", [22, 20, 18]],
  ["sepia", "棕", [72, 44, 20]],
  ["indigo", "蓝", [20, 34, 76]],
  ["moss", "墨绿", [26, 50, 36]],
];

export const DEFAULT = {
  amount: 0,
  spacing: 8,
  angle: 45,
  layers: 2,
  weight: 60,
  wobble: 18,
  wave: 50,
  color: "black",
  seed: 11,
};

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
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
    spacing: int(o.spacing, DEFAULT.spacing, MIN_SPACING, MAX_SPACING),
    angle: int(o.angle, DEFAULT.angle, 0, 180),
    layers: int(o.layers, DEFAULT.layers, MIN_LAYERS, MAX_LAYERS),
    weight: int(o.weight, DEFAULT.weight, 0, 100),
    wobble: int(o.wobble, DEFAULT.wobble, 0, 100),
    wave: int(o.wave, DEFAULT.wave, 0, 100),
    color: INKS.some(([k]) => k === o.color) ? o.color : DEFAULT.color,
    seed: int(o.seed, DEFAULT.seed, 0, 99999),
  };
}

export function isIdentity(input) {
  const o = input ?? {};
  return Number(o.amount ?? 0) <= 0.5;
}

export function inkOf(name) {
  const hit = INKS.find(([k]) => k === name);
  return hit ? hit[2] : INKS[0][2];
}

function hash2(x, y, seed) {
  let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263) ^ Math.imul(seed | 0, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}

/**
 * 一维平滑噪声，返回 0…1。
 *
 * 原库用的是二维 simplex，第二个坐标固定成「第几条线」。既然每条线的第二个坐标是常数，
 * 二维就退化成了一维 —— 这里直接按一维算，每像素省掉一半的哈希。相位由线号给，
 * 相邻两条线各自摆各自的，正是刻刀一条一条走出来的样子。
 */
function noise1(u, seed) {
  const i = Math.floor(u);
  const t = u - i;
  const a = hash2(i, 0, seed);
  const b = hash2(i + 1, 0, seed);
  return a + (b - a) * (t * t * (3 - 2 * t));
}

/**
 * 第 k 层的线宽比例：`dark` 越接近 1，这一层越宽，宽到 1 就是两条线贴在一起、纸一点不剩。
 *
 * 三层各有各的**封顶**，这个封顶是整套刻线的骨架：
 *
 *   - 第一层只负责从白到深灰，封顶 0.55–0.80（跟着线宽走）—— 原库里那个固定的 `_Thickness`；
 *   - 第二层接着往上推，封顶 0.92，留一道缝；
 *   - 第三层是唯一能推到 1.0 的，只有最黑的地方才轮到它把纸填死。
 *
 * 取 `max` 的时候必须保证「每一层都能在自己的区间里赢」。第一版三层都是同一条曲线，
 * 后两层永远输给第一层，三层跟一层画出来一模一样。
 */
const LAYER_START = [0, 0.24, 0.48];
const LAYER_GAIN = [0.75, 1.35, 2.6];
const LAYER_CAP = [1, 0.92, 1];

export function breadthOf(dark, layer, weight) {
  const d = clamp(dark, 0, 1);
  const k = layer | 0;
  if (k === 0) {
    // 第一层：线性铺到封顶就停，封顶跟着线宽走
    const cap = 0.55 + (weight / 100) * 0.25;
    return Math.min(cap, d * (0.75 + (weight / 100) * 0.5));
  }
  const start = LAYER_START[k] ?? 1;
  if (d <= start) return 0;
  return Math.min(LAYER_CAP[k] ?? 1, (d - start) * (LAYER_GAIN[k] ?? 1));
}

/**
 * 刻线。
 * @returns {{touched:number, coverage:number, lines:number, layers:number}}
 *   coverage 平均覆盖率 0–1，lines 最粗那层在短边上的线数。
 */
export function engraveLines(data, width, height, opts) {
  const o = normalize(opts);
  const w = Math.max(0, width | 0);
  const h = Math.max(0, height | 0);
  const out = { touched: 0, coverage: 0, lines: 0, layers: o.layers };
  if (!data || w < 1 || h < 1 || data.length < w * h * 4) return out;
  if (isIdentity(o)) return out;

  const spacing = o.spacing;
  const ink = inkOf(o.color);
  const kMix = o.amount / 100;
  // 摆幅最多半个线距：超过就会和邻线互换位置，刻线变成乱麻。
  const amp2 = (o.wobble / 100) * spacing * 0.9;
  // 波长从 160 像素收到 24 像素 —— 刻刀走得越急，弯得越密
  const lambda = 160 - (o.wave / 100) * 136;
  const seed = o.seed * 7919;

  // 三层方向：主刻线、镜像的交叉线、再转九十度。平铺成一维，内层少一次数组取值。
  const dirs = new Float64Array(o.layers * 2);
  for (let k = 0; k < o.layers; k += 1) {
    const deg = k === 0 ? o.angle : k === 1 ? -o.angle : o.angle + 90;
    const rad = (deg * Math.PI) / 180;
    dirs[k * 2] = Math.cos(rad);
    dirs[k * 2 + 1] = Math.sin(rad);
  }

  // 每层的半宽只跟灰度有关，而灰度只有 256 种 —— 先算成表，内层就不用再做 pow 和除法。
  const half = [];
  for (let k = 0; k < o.layers; k += 1) {
    const row = new Float32Array(256);
    for (let v = 0; v < 256; v += 1) row[v] = breadthOf(Math.pow(1 - v / 255, 0.85), k, o.weight);
    half.push(row);
  }

  const aa = spacing / 2;
  const inv = 1 / spacing;
  let sum = 0;
  let touched = 0;
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const i4 = (y * w + x) * 4;
      if (data[i4 + 3] === 0) continue;
      const lum = (data[i4] * 77 + data[i4 + 1] * 151 + data[i4 + 2] * 28) >> 8;

      let cov = 0;
      for (let k = 0; k < o.layers; k += 1) {
        const b = half[k][lum];
        if (b <= 0) continue;
        const dx = dirs[k * 2];
        const dy = dirs[k * 2 + 1];
        let proj = x * dx + y * dy;
        if (amp2 > 0) {
          // 同一条线上的像素拿到同一个线号，整条一起弯 —— 这才是刻线，不是噪点
          const idx = Math.floor(proj * inv);
          proj += (noise1((-x * dy + y * dx) / lambda + idx * 11.4729, seed) - 0.5) * amp2;
        }
        const p = proj * inv;
        const f = p - Math.floor(p);
        const d = f < 0.5 ? 2 * f : 2 - 2 * f;
        let c = (b - d) * aa + 0.5;
        if (c < 0) c = 0;
        else if (c > 1) c = 1;
        if (c > cov) cov = c;
      }

      if (cov > 0) {
        data[i4] += (PAPER[0] * (1 - cov) + ink[0] * cov - data[i4]) * kMix;
        data[i4 + 1] += (PAPER[1] * (1 - cov) + ink[1] * cov - data[i4 + 1]) * kMix;
        data[i4 + 2] += (PAPER[2] * (1 - cov) + ink[2] * cov - data[i4 + 2]) * kMix;
      }
      sum += cov;
      touched += 1;
    }
  }

  out.touched = touched;
  out.coverage = touched ? sum / touched : 0;
  out.lines = Math.max(1, Math.floor(Math.min(w, h) / spacing));
  return out;
}
