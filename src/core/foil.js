// 烫金 / 金属箔（foil）：把画面压成一层金属薄膜，而不是「加一层黄色」。
//
// 与「浮雕压印」的区别：浮雕只按亮度梯度算斜面的明暗，颜色一律不动 —— 出来的是同一张照片
// 多了一圈亮边暗边。烫金是把整幅换成金属：暗部沉成青铜色、亮部冲到近白的镜面高光，
// 中间再跨一道方向性的反光带，表面还带一层顺着光的拉丝。
//
// 与「木刻」「蓝晒」的区别：那两个是把画面变成墨 / 变成普鲁士蓝，只有两个方向；
// 金属要靠一条连续的多停靠点色阶 —— 少一个停靠点就变成「黄黑双色调」。
//
// 三条规矩：
//   1. 金属色由亮度查表得来（RAMP），不是「原色 × 黄色」。乘色会把暗部一起染亮，
//      深灰会变成脏黄；查表能让暗部直接落到青铜、亮部落到镜面白。
//   2. 反光带是「位置」的函数，不是亮度的函数：金属表面那道亮带是环境光在平面上的反射，
//      跟这块地方本来画的是什么无关。
//   3. 拉丝是一维噪声（横穿条纹方向取哈希、沿条纹方向拉长），不是各向同性的噪点 ——
//      各向同性的颗粒看起来像磨砂塑料。

/** 五种常见箔色，每档五个停靠点：最暗 → 次暗 → 中间 → 亮 → 镜面高光。 */
export const METALS = [
  {
    key: "gold",
    label: "黄金",
    stops: [
      [58, 40, 14],
      [138, 104, 34],
      [201, 160, 62],
      [240, 217, 138],
      [255, 249, 226],
    ],
  },
  {
    key: "silver",
    label: "白银",
    stops: [
      [34, 38, 44],
      [104, 111, 120],
      [172, 180, 189],
      [228, 235, 241],
      [255, 255, 255],
    ],
  },
  {
    key: "copper",
    label: "紫铜",
    stops: [
      [52, 26, 16],
      [125, 58, 34],
      [185, 102, 58],
      [232, 160, 116],
      [255, 230, 210],
    ],
  },
  {
    key: "rose",
    label: "玫瑰金",
    stops: [
      [51, 25, 26],
      [125, 58, 60],
      [191, 111, 116],
      [238, 177, 180],
      [255, 240, 238],
    ],
  },
  {
    key: "black",
    label: "黑金",
    stops: [
      [10, 8, 6],
      [36, 26, 12],
      [90, 69, 32],
      [185, 154, 82],
      [240, 224, 176],
    ],
  },
];

export const DEFAULT = { amount: 0, metal: "gold", sheen: 55, angle: 135, brush: 40, detail: 50, seed: 7 };

export const MAX_SHEEN = 100;
export const MAX_BRUSH = 100;
export const MAX_DETAIL = 100;

/** 反光带最多把亮度推多少（满档、正对亮带的位置）。金属高光很硬，但推过 0.5 就整片死白。 */
const SHEEN_GAIN = 0.46;

/** 拉丝的起伏幅度上限。再大就成磨砂了。 */
const BRUSH_GAIN = 0.24;

/** 局部细节（高通）的增益上限。 */
const DETAIL_GAIN = 1.7;

/** 拉丝的条纹长度（像素）。太短像噪点，太长就成色带。 */
const STREAK = 22;

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function num(v, fallback) {
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : fallback;
}

/** 整数哈希，返回 −1..1。与 grain / crayon 用的是同一套常数。 */
function noise(x, y, seed) {
  let h = Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263) + Math.imul(seed | 0, 1442695041);
  h ^= h >>> 13;
  h = Math.imul(h, 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 2147483648 - 1;
}

function metalOf(key) {
  for (const m of METALS) if (m.key === key) return m;
  return METALS[0];
}

/** 亮度 → 金属色。五档之间用 smoothstep 过渡，直线插值会在中间那道亮带上留折角。 */
export function rampAt(stops, u) {
  const t = clamp(u, 0, 1) * (stops.length - 1);
  const k = Math.min(stops.length - 2, Math.floor(t));
  const f = t - k;
  const s = f * f * (3 - 2 * f);
  const a = stops[k];
  const b = stops[k + 1];
  return [a[0] + (b[0] - a[0]) * s, a[1] + (b[1] - a[1]) * s, a[2] + (b[2] - a[2]) * s];
}

export function normalize(opts) {
  const o = opts && typeof opts === "object" ? opts : {};
  return {
    amount: clamp(num(o.amount, DEFAULT.amount), 0, 100),
    metal: metalOf(typeof o.metal === "string" ? o.metal : DEFAULT.metal).key,
    sheen: clamp(num(o.sheen, DEFAULT.sheen), 0, MAX_SHEEN),
    angle: clamp(num(o.angle, DEFAULT.angle), 0, 359),
    brush: clamp(num(o.brush, DEFAULT.brush), 0, MAX_BRUSH),
    detail: clamp(num(o.detail, DEFAULT.detail), 0, MAX_DETAIL),
    seed: Math.abs(Math.round(num(o.seed, DEFAULT.seed))) % 100000,
  };
}

/** 只有强度是「做不做」的开关；其余参数改了但强度为 0 也是没做。 */
export function isIdentity(opts) {
  return normalize(opts).amount <= 0.5;
}

export function presetOf(key) {
  for (const m of METALS) if (m.key === key) return { ...DEFAULT, metal: m.key, amount: DEFAULT.amount };
  return { ...DEFAULT };
}

/** 一圈盒式模糊，只用来取亮度的高通（局部细节）。 */
function blurLine(src, dst, count, stride, offset, radius) {
  const r = radius | 0;
  if (r < 1) {
    for (let i = 0; i < count; i++) dst[offset + i * stride] = src[offset + i * stride];
    return;
  }
  const span = r * 2 + 1;
  let sum = 0;
  for (let i = -r; i <= r; i++) {
    const j = i < 0 ? 0 : i > count - 1 ? count - 1 : i;
    sum += src[offset + j * stride];
  }
  for (let i = 0; i < count; i++) {
    dst[offset + i * stride] = sum / span;
    const add = i + r + 1;
    const drop = i - r;
    sum += src[offset + (add > count - 1 ? count - 1 : add) * stride];
    sum -= src[offset + (drop < 0 ? 0 : drop) * stride];
  }
}

/**
 * 烫金。
 * @param {Uint8ClampedArray} data
 * @param {number} width
 * @param {number} height
 * @param {object} [opts]
 * @returns {{touched:number, metal:string, sheen:number}}
 */
export function foil(data, width, height, opts) {
  const o = normalize(opts);
  const metal = metalOf(o.metal);
  const result = { touched: 0, metal: o.metal, sheen: o.sheen };
  if (o.amount <= 0.5 || width < 1 || height < 1) return result;
  if (!data || data.length < width * height * 4) return result;

  const n = width * height;
  const k = o.amount / 100;
  const rad = (o.angle * Math.PI) / 180;
  const cosA = Math.cos(rad);
  const sinA = Math.sin(rad);
  const short = Math.min(width, height);

  // 反光带：把每个像素投到「垂直于反光带」的那条轴上，归一化后取一条亮带。
  // 用投影长度（不是对角线）归一，亮带正好铺满整幅，换分辨率时位置不动。
  const span = Math.abs(width * cosA) + Math.abs(height * sinA) || 1;

  // 亮度与高通：细节按原图的局部起伏加回金属上，平的地方才是纯金属
  const luma = new Float32Array(n);
  for (let i = 0, j = 0; i < n; i++, j += 4) {
    luma[i] = data[j] * 0.299 + data[j + 1] * 0.587 + data[j + 2] * 0.114;
  }
  const soft = new Float32Array(n);
  const tmp = new Float32Array(n);
  const br = Math.max(2, Math.round(short * 0.012));
  for (let y = 0; y < height; y++) blurLine(luma, tmp, width, 1, y * width, br);
  for (let x = 0; x < width; x++) blurLine(tmp, soft, height, width, x, br);

  const detailK = (o.detail / 100) * DETAIL_GAIN;
  const sheenK = (o.sheen / 100) * SHEEN_GAIN;
  const brushK = (o.brush / 100) * BRUSH_GAIN;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      const j = i * 4;
      if (data[j + 3] === 0) continue;

      // 1) 位置决定反光带：一条中间最亮的余弦带
      const p = (x * cosA + y * sinA) / span;
      const band = Math.cos(clamp(p, 0, 1) * Math.PI * 2 - Math.PI);
      const lift = 1 + sheenK * band;

      // 2) 亮度查表拿金属色，再乘反光带
      const u = luma[i] / 255;
      const base = rampAt(metal.stops, u);

      // 3) 拉丝：沿条纹方向拉长的一维噪声
      let brushN = 0;
      if (brushK > 0.001) {
        const across = Math.round(-x * sinA + y * cosA);
        const along = Math.round(x * cosA + y * sinA);
        brushN = noise(across, Math.floor(along / STREAK), o.seed);
        brushN = brushN * 0.7 + noise(across, along, o.seed + 13) * 0.3;
      }
      const bK = 1 + brushK * brushN;

      // 4) 局部细节：把原图的高通加回去，平的地方才是纯金属
      const hp = detailK > 0.001 ? (luma[i] - soft[i]) * detailK : 0;
      const dK = 1 + hp / 128;

      for (let c = 0; c < 3; c++) {
        const v = base[c] * lift * bK * dK;
        data[j + c] = data[j + c] + (v - data[j + c]) * k;
      }
      result.touched++;
    }
  }
  return result;
}
