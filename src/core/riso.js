/**
 * 孔版印刷（Risograph）：两种专色墨、粗网点、套印错位、墨量不匀。
 *
 * 和半调网点的区别：半调是「把连续调压成网点」，用固定的青品黄三块版，颜色是算出来的；
 * 孔版是「店里有哪两罐墨就用哪两罐」—— 墨色是人挑的，两版之间纸会挪位置（套印错位），
 * 滚筒给的墨量一片一片不匀（mottle），两色重叠的地方按透明墨相乘变深。所以它看着像
 * 「印出来的东西」，而不像「加了滤镜的照片」。
 *
 * 和渐变映射 / 分色调的区别：那两个改的是颜色本身，不带任何印刷痕迹。
 *
 * 三条必须成立：
 * 1. 阴影归第一罐墨、亮部归第二罐墨，中间按一条过渡带分开（`split` 挪这条带的位置）。
 * 2. 网点必须看得见：点距按像素算、两版用不同网角（同角会叠出规则龟纹，比印刷缺陷还假）。
 * 3. 墨量要一片一片不匀，且两版错位的量得能调 —— 太整齐就是「网点滤镜」，不是孔版。
 *
 * 零 DOM：只吃 ImageData 形状的对象。
 */

/** 孔版常用墨。名字与色值按 Riso 官方色卡取，饱和度都比四色印刷的墨高。 */
export const INKS = [
  ["black", "黑", [0, 0, 0]],
  ["blue", "蓝", [0, 120, 191]],
  ["federalblue", "深蓝", [61, 82, 161]],
  ["teal", "青", [0, 131, 138]],
  ["green", "绿", [0, 169, 92]],
  ["yellow", "黄", [255, 232, 0]],
  ["orange", "橙", [255, 108, 47]],
  ["red", "红", [255, 102, 94]],
  ["fluorpink", "荧光粉", [255, 72, 176]],
  ["purple", "紫", [118, 91, 167]],
];

export const PAPERS = [
  ["natural", "自然白", [250, 247, 240]],
  ["bright", "亮白", [255, 255, 255]],
  ["kraft", "牛皮", [200, 178, 140]],
  ["recycled", "再生灰", [226, 222, 212]],
];

export const PRESETS = [
  { key: "classic", label: "经典", ink1: "federalblue", ink2: "fluorpink", paper: "natural" },
  { key: "warm", label: "暖调", ink1: "black", ink2: "orange", paper: "natural" },
  { key: "fresh", label: "清亮", ink1: "teal", ink2: "yellow", paper: "bright" },
  { key: "kraft", label: "牛皮", ink1: "black", ink2: "red", paper: "kraft" },
  { key: "mono", label: "单色", ink1: "black", ink2: "black", paper: "recycled" },
];

export const DEFAULT = {
  amount: 0, // 强度。0 表示关掉 —— 默认不许动像素
  ink1: "federalblue",
  ink2: "fluorpink",
  paper: "natural",
  split: 50, // 两罐墨的分界亮度，越大分界越往亮处挪
  contrast: 55, // 上墨前把灰阶拉一下（50 是不动，越大越硬）
  cell: 4, // 网点点距（像素）
  misreg: 35, // 套印错位，占短边的千分比
  mottle: 45, // 墨量不匀
  angle: 15, // 两版网角各偏 ±angle
  seed: 7,
};

export const MIN_CELL = 2;
export const MAX_CELL = 12;
export const MIN_MISREG = 0;
export const MAX_MISREG = 100;
export const MIN_MOTTLE = 0;
export const MAX_MOTTLE = 100;
export const MAX_ANGLE = 45;

/** 过渡带的半宽：两罐墨各让出一半，太窄会有一条硬分界。 */
const BAND = 0.22;

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

function num(v, fallback) {
  if (v === null || v === undefined || v === "") return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function intIn(v, lo, hi, fallback) {
  return Math.round(clamp(num(v, fallback), lo, hi));
}

function inkOf(key) {
  const found = INKS.find((x) => x[0] === key);
  return found ? found[2] : INKS[0][2];
}

function paperOf(key) {
  const found = PAPERS.find((x) => x[0] === key);
  return found ? found[2] : PAPERS[0][2];
}

export function normalize(opts) {
  const o = opts ?? {};
  const v = (k) => num(o[k], DEFAULT[k]);
  const cell = intIn(o.cell, MIN_CELL, MAX_CELL, DEFAULT.cell);
  return {
    amount: clamp(v("amount"), 0, 100),
    ink1: INKS.some((x) => x[0] === o.ink1) ? o.ink1 : DEFAULT.ink1,
    ink2: INKS.some((x) => x[0] === o.ink2) ? o.ink2 : DEFAULT.ink2,
    paper: PAPERS.some((x) => x[0] === o.paper) ? o.paper : DEFAULT.paper,
    split: clamp(v("split"), 0, 100),
    contrast: clamp(v("contrast"), 0, 100),
    cell,
    misreg: clamp(v("misreg"), MIN_MISREG, MAX_MISREG),
    mottle: clamp(v("mottle"), MIN_MOTTLE, MAX_MOTTLE),
    angle: clamp(v("angle"), 0, MAX_ANGLE),
    seed: ((intIn(o.seed, -100000, 100000, DEFAULT.seed) % 100000) + 100000) % 100000,
  };
}

export function isIdentity(opts) {
  return num((opts ?? {}).amount, DEFAULT.amount) <= 0.5;
}

export function presetOf(key) {
  const p = PRESETS.find((x) => x.key === key);
  return p ? { ...DEFAULT, ink1: p.ink1, ink2: p.ink2, paper: p.paper } : { ...DEFAULT };
}

/** 对比：50 是不动，往小走压平（印刷墨会洇，压平一点更像），往大走拉伸。 */
export function contrastOf(contrast) {
  const c = clamp(contrast, 0, 100) / 100;
  return c < 0.5 ? 0.6 + (c / 0.5) * 0.4 : 1 + ((c - 0.5) / 0.5) * 1.2;
}

export function splitAt(split) {
  return 0.2 + (clamp(split, 0, 100) / 100) * 0.6;
}

export function misregAt(misreg, width, height) {
  return Math.round((clamp(misreg, MIN_MISREG, MAX_MISREG) / 100) * 0.035 * Math.min(width, height));
}

/** 整数哈希 → 0..1。孔版的墨点分布必须每次一样，不能用 Math.random()。 */
function hash2(x, y, seed) {
  let h = Math.imul(x | 0, 668265263) ^ Math.imul(y | 0, 374761393) ^ Math.imul(seed | 0, 1442695041);
  h ^= h >>> 13;
  h = Math.imul(h, 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967295;
}

/** 双线性插值的格点噪声：滚筒给墨是成片不匀，不是逐像素噪点。 */
function valueNoise(x, y, seed) {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const fx = x - xi;
  const fy = y - yi;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);
  const a = hash2(xi, yi, seed);
  const b = hash2(xi + 1, yi, seed);
  const c = hash2(xi, yi + 1, seed);
  const d = hash2(xi + 1, yi + 1, seed);
  const top = a + (b - a) * sx;
  const bottom = c + (d - c) * sx;
  return top + (bottom - top) * sy;
}

let L = new Float32Array(0);
let C1 = new Float32Array(0);
let C2 = new Float32Array(0);
let MOT = new Float32Array(0);

function ensure(n) {
  if (L.length === n) return;
  L = new Float32Array(n);
  C1 = new Float32Array(n);
  C2 = new Float32Array(n);
  MOT = new Float32Array(n);
}

/**
 * 印一张。
 * @param {Uint8ClampedArray} data RGBA，就地修改
 * @returns {{touched:number, cell:number, offset:number, dots1:number, dots2:number}}
 */
export function riso(data, width, height, opts) {
  const o = normalize(opts);
  const w = width | 0;
  const h = height | 0;
  const n = w * h;
  const empty = { touched: 0, cell: o.cell, offset: 0, dots1: 0, dots2: 0 };
  if (!data || w < 1 || h < 1 || data.length < n * 4) return empty;
  if (isIdentity(opts)) return empty;

  const k = o.amount / 100;
  const gain = contrastOf(o.contrast);
  const splitT = splitAt(o.split);
  const lo = splitT - BAND;
  const span = BAND * 2;
  const mottleK = o.mottle / 100;
  const short = Math.min(w, h);
  const offset = misregAt(o.misreg, w, h);
  const ink1 = inkOf(o.ink1);
  const ink2 = inkOf(o.ink2);
  const paper = paperOf(o.paper);

  ensure(n);

  // 一、读出亮度并拉对比，同时把两罐墨的分量算出来。
  const cell = o.cell;
  const nScale = 1 / Math.max(9, short * 0.045);
  let dots1 = 0;
  let dots2 = 0;
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      const i = row + x;
      const p = i * 4;
      if (data[p + 3] === 0) {
        L[i] = 0;
        continue;
      }
      const raw = (0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2]) / 255;
      const t = clamp((raw - 0.5) * gain + 0.5, 0, 1);
      L[i] = t;

      // 阴影归第一罐，亮部归第二罐；过渡带里两边各让一半。
      const wgt = clamp((t - lo) / span, 0, 1);
      const sm = wgt * wgt * (3 - 2 * wgt);
      const total = 1 - t;
      // 滚筒不匀：两层格点噪声，粗的那层管成片的深浅，细的管墨膜颗粒。
      const m =
        valueNoise(x * nScale, y * nScale, o.seed) * 0.68 +
        valueNoise(x * nScale * 3.4, y * nScale * 3.4, o.seed + 37) * 0.32;
      MOT[i] = m;
      const jitter = 1 + (m - 0.5) * mottleK * 1.1;
      C1[i] = clamp(total * (1 - sm) * jitter, 0, 1);
      C2[i] = clamp(total * sm * jitter, 0, 1);
    }
  }

  // 二、第二块版被纸带走了一点：整层（含它自己的网点）一起挪，边界外当没上墨。
  const dx = offset;
  const dy = Math.round(offset * 0.45);

  // 三、两版各自的网角、网点点距。点面积正比于覆盖率，半径按 sqrt 反推。
  const a1 = ((o.angle - 45) * Math.PI) / 180;
  const a2 = ((45 - o.angle) * Math.PI) / 180;
  const c1 = Math.cos(a1);
  const s1 = Math.sin(a1);
  const c2 = Math.cos(a2);
  const s2 = Math.sin(a2);
  const inv = 1 / cell;

  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      const i = row + x;
      const p = i * 4;
      if (data[p + 3] === 0) continue;

      let r = paper[0];
      let g = paper[1];
      let b = paper[2];

      // 第一块版
      const v1 = C1[i];
      if (v1 > 0.004) {
        const u = (x * c1 + y * s1) * inv;
        const v = (-x * s1 + y * c1) * inv;
        const du = u - Math.round(u);
        const dv = v - Math.round(v);
        // 点面积正比于覆盖率：半径 = sqrt(覆盖率 / π)，封到 0.5 让满墨时点能叠起来铺实。
        const r2 = Math.min(0.5, v1 / Math.PI);
        if (du * du + dv * dv <= r2) {
          r = (r * ink1[0]) / 255;
          g = (g * ink1[1]) / 255;
          b = (b * ink1[2]) / 255;
          dots1++;
        }
      }

      // 第二块版：整层（含它自己的网点）一起挪了位置。
      // 只挪覆盖率是看不出来的：网点还生在绝对网格上，
      // 而平缓的覆盖率挪一几像素几乎不变。
      const px2 = x - dx;
      const py2 = y - dy;
      const in2 = px2 >= 0 && px2 < w && py2 >= 0 && py2 < h;
      const v2 = in2 ? C2[py2 * w + px2] : 0;
      if (v2 > 0.004) {
        const u = (px2 * c2 + py2 * s2) * inv;
        const v = (-px2 * s2 + py2 * c2) * inv;
        const du = u - Math.round(u);
        const dv = v - Math.round(v);
        const r2 = Math.min(0.5, v2 / Math.PI);
        if (du * du + dv * dv <= r2) {
          r = (r * ink2[0]) / 255;
          g = (g * ink2[1]) / 255;
          b = (b * ink2[2]) / 255;
          dots2++;
        }
      }

      // 纸本身的纤维：很淡，但少了整幅就"干净得像数码"。
      const fiber = (hash2(x, y, o.seed + 991) - 0.5) * 6;
      r = clamp(r + fiber, 0, 255);
      g = clamp(g + fiber, 0, 255);
      b = clamp(b + fiber, 0, 255);

      data[p] = data[p] + (r - data[p]) * k;
      data[p + 1] = data[p + 1] + (g - data[p + 1]) * k;
      data[p + 2] = data[p + 2] + (b - data[p + 2]) * k;
    }
  }

  return { touched: n, cell, offset, dots1, dots2 };
}
