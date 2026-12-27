// 一维条码识别：从成片里把条形码读回来（跟「条形码」面板正好相反）。
//
// 为什么自己做，而不是搬现成的：
// 上游两个能用的都太大 —— `@zxing/library`（Apache-2.0，0.23.0）解包 **11.9 MB**，里面
// 还带 Datamatrix/PDF417/Aztec 这些我们不做的二维码；`@ericblade/quagga2`（MIT，1.14.1）
// **3.8 MB**，主体是摄像头采集流水线。而一维解码的判据其实只有一条：沿扫描线取
// run-length，把一串「条/空」宽度归一化后跟图案表比偏差。这套自己写得起，而且
// **编码器已经在本项目里**（`barcode.js` 有 C128 与 EAN 的图案表），解码器用同一张表，
// 两边永远不会各写各的。
//
// 支持的两种：Code 128（全 ASCII）与 EAN-13（商品码）。UPC-A 是补 0 的 EAN-13，天然支持。
// 不支持：EAN-8、Code 39、ITF-14（图案表不在项目里，且工业场景少见）；
// 二维码另有独立的「扫码」面板走 jsQR。
//
// 零 DOM，纯计算。找码的办法是「多角度 × 多条平行线」：条码可能是横的、竖的、
// 斜 7°，单条扫描线碰上脏点就废，所以每个角度取几条平行线，谁票多算谁赢。

/** 取样前把长边缩到这个像素数以内：一维码用不上那么多像素。 */
export const SAMPLE_EDGE = 1600;
/**
 * 每个角度取几条平行扫描线。
 * 一块码在图里可能只占一条窄带，线取稀了就整条错过 —— 21 条铺在
 * 短边 ±34% 的范围里，窄带也能摊上两三条。
 */
export const LINES_PER_ANGLE = 21;
/** 候选角度（度）。0 = 横着扫；90 = 竖着扫。 */
export const ANGLES = [0, 5, -5, 10, -10, 16, -16, 23, -23, 31, -31, 40, -40, 52, -52, 68, -68, 90];
/**
 * 平均偏差上限。量的是「按模块归一化之后，每段差了几格」：
 * 完美匹配是 0；模块宽 3 像素、误差 1 像素 = 0.33 格 / 6 段 ≈ 0.06。
 * 0.30 大约等于「每段平均差三成格」，再松就会把不相干的条纹读成码。
 */
export const MAX_AVG_VARIANCE = 0.3;
/** 单段相对偏差上限：防「平均不大、但有一段离谱」的假匹配。 */
export const MAX_INDIVIDUAL_VARIANCE = 0.6;

/**
 * Code 128 的 107 个图案（下标就是值），每项是六段「条/空」宽度，停止符是七段。
 * 这份数据与 `barcode.js` 里的**同一张表**（那边拿去编码，这边拿来匹配）。
 */
export const C128 = [
  "212222", "222122", "222221", "121223", "121322", "131222", "122213", "122312",
  "132212", "221213", "221312", "231212", "112232", "122132", "122231", "113222",
  "123122", "123221", "223211", "221132", "221231", "213212", "223112", "312131",
  "311222", "321122", "321221", "312212", "322112", "322211", "212123", "212321",
  "232121", "111323", "131123", "131321", "112313", "132113", "132311", "211313",
  "231113", "231311", "112133", "112331", "132131", "113123", "113321", "133121",
  "313121", "211331", "231131", "213113", "213311", "213131", "311123", "311321",
  "331121", "312113", "312311", "332111", "314111", "221411", "431111", "111224",
  "111422", "121124", "121421", "141122", "141221", "112214", "112412", "122114",
  "122411", "142112", "142211", "241211", "221114", "413111", "241112", "134111",
  "111242", "121142", "121241", "114212", "124112", "124211", "411212", "421112",
  "421211", "212141", "214121", "412121", "111143", "111341", "131141", "114113",
  "114311", "411113", "411311", "113141", "114131", "311141", "411131", "211412",
  "211214", "211232", "2331112",
];

/** EAN-13 的七格图案：L（奇 parity）、G（偶 parity）、R（右半区）。 */
export const EAN_L = [
  "0001101", "0011001", "0010011", "0111101", "0100011",
  "0110001", "0101111", "0111011", "0110111", "0001011",
];
export const EAN_G = [
  "0100111", "0110011", "0011011", "0100001", "0011101",
  "0111001", "0000101", "0010001", "0001001", "0010111",
];
export const EAN_R = [
  "1110010", "1100110", "1101100", "1000010", "1011100",
  "1001110", "1010000", "1000100", "1001000", "1110100",
];
/** 首位数字决定左边六位用 L 还是 G。 */
export const EAN_PARITY = [
  "LLLLLL", "LLGLGG", "LLGGLG", "LLGGGL", "LGLLGG",
  "LGGLLG", "LGGGLL", "LGLGLG", "LGLGGL", "LGGLGL",
];

function widths(pattern) {
  return pattern.split("").map(Number);
}

/** 每种码一个表：段数 → [[图案宽度, 值]]。段数只有 6（普通符号）和 7（停止符）。 */
const C128_BY_LEN = (() => {
  const out = { 6: [], 7: [] };
  C128.forEach((p, v) => {
    const w = widths(p);
    out[w.length].push([w, v]);
  });
  return out;
})();

/** 一个七格图案 → 四段宽度（首段是条还是空，由图案自己的第一位决定）。 */
function fourRuns(seven) {
  const out = [];
  let cur = seven[0];
  let len = 0;
  for (let i = 0; i < 7; i += 1) {
    if (seven[i] === cur) {
      len += 1;
    } else {
      out.push(len);
      cur = seven[i];
      len = 1;
    }
  }
  out.push(len);
  return out;
}

/** L/G 的四段都以「空」开头，R 的四段都以「条」开头 —— 匹配时靠调用方保证首段颜色对。 */
const EAN_L_RUNS = EAN_L.map((p, v) => [fourRuns(p), v]);
const EAN_G_RUNS = EAN_G.map((p, v) => [fourRuns(p), v]);
const EAN_R_RUNS = EAN_R.map((p, v) => [fourRuns(p), v]);

/**
 * 灰度：Rec.601 亮度。只认 {data,width,height}，跟画布无关。
 * @param {Uint8ClampedArray|Uint8Array} data
 * @param {number} width
 * @param {number} height
 * @returns {Float32Array}
 */
export function toGray(data, width, height) {
  const n = width * height;
  const out = new Float32Array(n);
  for (let i = 0; i < n; i += 1) {
    const j = i * 4;
    out[i] = 0.299 * data[j] + 0.587 * data[j + 1] + 0.114 * data[j + 2];
  }
  return out;
}

/**
 * Otsu 阈值：扫描线上的亮度是双峰（黑条 / 白空），分一次就够。
 * @param {Float32Array|number[]} values
 * @returns {number}
 */
export function otsuThreshold(values) {
  if (!values || !values.length) return 128;
  const hist = new Uint32Array(256);
  let n = 0;
  for (let i = 0; i < values.length; i += 1) {
    const v = values[i];
    if (!(v >= 0) || v > 255) continue;
    hist[Math.floor(v)] += 1;
    n += 1;
  }
  if (n < 8) return 128;
  let sum = 0;
  for (let i = 0; i < 256; i += 1) sum += i * hist[i];

  // 两遍：先求最大类间方差，再取「平顶」的中心。
  // 只取第一个最大值会贴着暗峰走 —— 抗锯齿的边缘像素就被判成条了。
  const between = new Float64Array(256);
  let sumB = 0;
  let wB = 0;
  let bestVar = 0;
  for (let t = 0; t < 256; t += 1) {
    wB += hist[t];
    if (wB === 0) continue;
    const wF = n - wB;
    if (wF === 0) break;
    sumB += t * hist[t];
    const mB = sumB / wB;
    const mF = (sum - sumB) / wF;
    between[t] = wB * wF * (mB - mF) * (mB - mF);
    if (between[t] > bestVar) bestVar = between[t];
  }
  if (!(bestVar > 0)) return 128; // 整条线一个色，没有可分的两峰

  const eps = bestVar * 1e-9;
  let lo = -1;
  let hi = -1;
  for (let t = 0; t < 256; t += 1) {
    if (between[t] >= bestVar - eps) {
      if (lo < 0) lo = t;
      hi = t;
    }
  }
  return (lo + hi) / 2 + 0.5;
}

/**
 * 把一条扫描线按阈值拆成 run-length。`vals` 里 1 = 条（暗）、0 = 空。
 * @param {number[]} profile
 * @param {number} threshold
 * @returns {{sizes:number[], vals:number[]}}
 */
export function runsOf(profile, threshold) {
  if (!profile || !profile.length) return { sizes: [], vals: [] };
  const sizes = [];
  const vals = [];
  let cur = profile[0] < threshold ? 1 : 0;
  let len = 1;
  for (let i = 1; i < profile.length; i += 1) {
    const v = profile[i] < threshold ? 1 : 0;
    if (v === cur) {
      len += 1;
    } else {
      sizes.push(len);
      vals.push(cur);
      cur = v;
      len = 1;
    }
  }
  sizes.push(len);
  vals.push(cur);
  return { sizes, vals };
}

/**
 * 一串实测宽度与图案的偏差。
 * 先把实测宽度换算成「格」，逐段比，返回 {avg, worst}：
 * avg 是每段平均差几格，worst 是单段相对偏差（差了几成）。
 */
function variance(sizes, at, pattern, count) {
  let total = 0;
  for (let i = 0; i < count; i += 1) total += sizes[at + i];
  if (!(total > 0)) return { avg: 99, worst: 99 };
  let patternTotal = 0;
  for (let i = 0; i < count; i += 1) patternTotal += pattern[i];
  const scale = patternTotal / total;
  let sum = 0;
  let worst = 0;
  for (let i = 0; i < count; i += 1) {
    const actual = sizes[at + i] * scale;
    const diff = Math.abs(actual - pattern[i]);
    sum += diff;
    const rel = diff / pattern[i];
    if (rel > worst) worst = rel;
  }
  return { avg: sum / count, worst };
}

/** 在表里找最贴近的一段。返回 {value, avg, worst} 或 null。 */
function matchPattern(sizes, at, table, count) {
  let best = null;
  for (const [pattern, value] of table) {
    const r = variance(sizes, at, pattern, count);
    if (r.avg > MAX_AVG_VARIANCE || r.worst > MAX_INDIVIDUAL_VARIANCE) continue;
    if (!best || r.avg < best.avg) best = { value, avg: r.avg, worst: r.worst };
  }
  return best;
}

/** EAN 的校验位：奇数位权重 1、偶数位权重 3。 */
export function eanCheckDigit(digits12) {
  let sum = 0;
  for (let i = 0; i < 12; i += 1) sum += Number(digits12[i]) * (i % 2 === 0 ? 1 : 3);
  return (10 - (sum % 10)) % 10;
}

/**
 * 从一个「条（黑）」run 的位置开始试解 Code 128。
 * @param {number[]} sizes
 * @param {number[]} vals
 * @param {number} at 必须是条（vals[at] === 1）
 * @returns {null | {format:string, text:string, human:string, values:number[], start:string}}
 */
export function decodeCode128From(sizes, vals, at) {
  if (vals[at] !== 1) return null;
  const startHit = matchPattern(sizes, at, C128_BY_LEN[6], 6);
  if (!startHit || startHit.value < 103 || startHit.value > 105) return null;

  const values = [];
  let i = at + 6;
  let stopped = false;
  // 普通符号六段一组、每组以条开头；碰到停止符（七段）就收尾
  for (let guard = 0; guard < 80; guard += 1) {
    if (i + 6 > sizes.length) break;
    if (vals[i] !== 1) break;
    if (i + 7 <= sizes.length) {
      const stopHit = matchPattern(sizes, i, C128_BY_LEN[7], 7);
      if (stopHit && stopHit.value === 106) {
        stopped = true;
        i += 7;
        break;
      }
    }
    const hit = matchPattern(sizes, i, C128_BY_LEN[6], 6);
    if (!hit) return null;
    values.push(hit.value);
    i += 6;
  }
  if (!stopped || values.length < 2) return null;

  const data = values.slice(0, -1);
  const check = values[values.length - 1];
  let sum = startHit.value;
  data.forEach((v, k) => {
    sum += v * (k + 1);
  });
  if (sum % 103 !== check) return null;

  // 按 Code A/B/C 翻成人能看的字
  const setOf = (v) => (v === 103 ? "A" : v === 104 ? "B" : "C");
  let set = setOf(startHit.value);
  let shift = false;
  let text = "";
  let bad = false;
  for (const v of data) {
    if (set === "C") {
      if (v <= 99) {
        text += String(v).padStart(2, "0");
        continue;
      }
      if (v === 100) {
        set = "B";
        continue;
      }
      if (v === 101) {
        set = "A";
        continue;
      }
      if (v === 102) continue; // FNC1
      bad = true;
      break;
    }
    // Code A/B 里 96–102 是功能键与切换
    if (v === 98) {
      shift = true;
      continue;
    }
    if (v === 99) {
      set = "C";
      continue;
    }
    if (v === 100) {
      set = "B";
      continue;
    }
    if (v === 101) {
      set = "A";
      continue;
    }
    if (v === 96 || v === 97 || v === 102) continue; // FNC3 / FNC2 / FNC1
    if (v > 95) {
      bad = true;
      break;
    }
    // SHIFT 只作用下一个字符：借用另一个码集的映射
    const eff = shift ? (set === "A" ? "B" : "A") : set;
    shift = false;
    if (eff === "A") {
      text += String.fromCharCode(v < 64 ? v + 32 : v - 64);
    } else {
      text += String.fromCharCode(v + 32);
    }
  }
  if (bad || !text) return null;
  return {
    format: "code128",
    text,
    human: text,
    values: [...values],
    start: setOf(startHit.value),
    moduleCount: startHit.value ? values.length : 0,
  };
}

/**
 * 从静区后面的起始护线开始解 EAN-13。`at` 指向起始护线的第一根条。
 * @returns {null | {format:string, text:string, human:string, moduleWidth:number}}
 */
export function decodeEan13From(sizes, vals, at) {
  if (vals[at] !== 1) return null;
  if (at + 3 > sizes.length) return null;
  // 起始护线 101：条、空、条，三段等宽
  const guard = variance(sizes, at, [1, 1, 1], 3);
  if (guard.avg > MAX_AVG_VARIANCE || guard.worst > MAX_INDIVIDUAL_VARIANCE) return null;
  const moduleWidth = (sizes[at] + sizes[at + 1] + sizes[at + 2]) / 3;

  const parity = [];
  const leftDigits = [];
  let i = at + 3;
  for (let k = 0; k < 6; k += 1) {
    if (i + 4 > sizes.length) return null;
    if (vals[i] !== 0) return null; // 左边六位以「空」开头
    const l = matchPattern(sizes, i, EAN_L_RUNS, 4);
    const g = matchPattern(sizes, i, EAN_G_RUNS, 4);
    const hit = !l ? g : !g ? l : l.avg <= g.avg ? l : g;
    if (!hit) return null;
    parity.push(hit === l ? "L" : "G");
    leftDigits.push(hit.value);
    i += 4;
  }

  // 中间护线 01010：空、条、空、条、空
  if (i + 5 > sizes.length) return null;
  if (vals[i] !== 0) return null;
  const center = variance(sizes, i, [1, 1, 1, 1, 1], 5);
  if (center.avg > MAX_AVG_VARIANCE || center.worst > MAX_INDIVIDUAL_VARIANCE) return null;
  i += 5;

  const rightDigits = [];
  for (let k = 0; k < 6; k += 1) {
    if (i + 4 > sizes.length) return null;
    if (vals[i] !== 1) return null; // 右边六位以「条」开头
    const hit = matchPattern(sizes, i, EAN_R_RUNS, 4);
    if (!hit) return null;
    rightDigits.push(hit.value);
    i += 4;
  }

  // 结束护线 101
  if (i + 3 > sizes.length) return null;
  if (vals[i] !== 1) return null;
  const tail = variance(sizes, i, [1, 1, 1], 3);
  if (tail.avg > MAX_AVG_VARIANCE || tail.worst > MAX_INDIVIDUAL_VARIANCE) return null;

  const parityStr = parity.join("");
  const first = EAN_PARITY.indexOf(parityStr);
  if (first < 0) return null;
  const digits = String(first) + leftDigits.join("") + rightDigits.join("");
  if (digits.length !== 13) return null;
  if (eanCheckDigit(digits.slice(0, 12)) !== Number(digits[12])) return null;

  return { format: "ean13", text: digits, human: digits, moduleWidth };
}

/**
 * 在一串 run 里找码：每个「条」起点都试一遍。
 * EAN-13 有固定 95 格结构与校验位，先试；不成就整串扫 Code 128。
 * @returns {null | object}
 */
export function decodeRuns(sizes, vals) {
  if (!sizes || sizes.length < 12) return null;
  for (let at = 0; at < sizes.length; at += 1) {
    if (vals[at] !== 1) continue;
    const ean = decodeEan13From(sizes, vals, at);
    if (ean) return ean;
  }
  let best = null;
  for (let at = 0; at < sizes.length; at += 1) {
    if (vals[at] !== 1) continue;
    const c128 = decodeCode128From(sizes, vals, at);
    if (!c128) continue;
    if (!best || c128.values.length > best.values.length) best = c128;
  }
  return best;
}

/**
 * 沿一条直线取亮度剖面（双线性）。
 * @param {Float32Array} gray
 * @param {number} w
 * @param {number} h
 * @param {number} x0
 * @param {number} y0
 * @param {number} x1
 * @param {number} y1
 * @param {number} steps
 * @returns {number[]}
 */
export function sampleLine(gray, w, h, x0, y0, x1, y1, steps) {
  const out = new Array(steps);
  const dx = (x1 - x0) / (steps - 1);
  const dy = (y1 - y0) / (steps - 1);
  for (let i = 0; i < steps; i += 1) {
    const x = x0 + dx * i;
    const y = y0 + dy * i;
    if (x < 0 || y < 0 || x > w - 1 || y > h - 1) {
      out[i] = 127;
      continue;
    }
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    const fx = x - ix;
    const fy = y - iy;
    const x2 = ix + 1 < w ? ix + 1 : ix;
    const y2 = iy + 1 < h ? iy + 1 : iy;
    const a = gray[iy * w + ix];
    const b = gray[iy * w + x2];
    const c = gray[y2 * w + ix];
    const d = gray[y2 * w + x2];
    out[i] = (a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + d * fx) * fy;
  }
  return out;
}

/**
 * 扫一张图：多角度 × 多条平行线，取票最多的结果。
 * @param {{data:Uint8ClampedArray,width:number,height:number}} src 已缩到 SAMPLE_EDGE 以内
 * @param {{angles?:number[], lines?:number}} [opts]
 * @returns {null | {format:string, text:string, human:string, angle:number, votes:number, lines:number, moduleWidth?:number, values?:number[]}}
 */
export function readBarcode(src, opts = {}) {
  if (!src || !src.data) return null;
  const w = src.width;
  const h = src.height;
  if (!(w > 8) || !(h > 8)) return null;
  const gray = toGray(src.data, w, h);
  const angles = opts.angles ?? ANGLES;
  const lines = Math.max(1, opts.lines ?? LINES_PER_ANGLE);

  const votes = new Map();
  let tried = 0;
  const radius = Math.max(16, Math.round(Math.min(w, h) * 0.3));

  for (const deg of angles) {
    const rad = (deg * Math.PI) / 180;
    const ux = Math.cos(rad);
    const uy = Math.sin(rad);
    const px = -uy; // 平行线的平移方向
    const py = ux;
    const cx = w / 2;
    const cy = h / 2;
    const half = Math.min(
      Math.abs(ux) > 1e-6 ? (w / 2 - 1) / Math.abs(ux) : 1e9,
      Math.abs(uy) > 1e-6 ? (h / 2 - 1) / Math.abs(uy) : 1e9,
    );
    for (let k = 0; k < lines; k += 1) {
      const off = lines === 1 ? 0 : ((k / (lines - 1)) * 2 - 1) * radius;
      const x0 = Math.max(0, Math.min(w - 1, cx + px * off - ux * half));
      const y0 = Math.max(0, Math.min(h - 1, cy + py * off - uy * half));
      const x1 = Math.max(0, Math.min(w - 1, cx + px * off + ux * half));
      const y1 = Math.max(0, Math.min(h - 1, cy + py * off + uy * half));
      // 采样点数按这条线实际的像素长度定：横着扫就是一点一像素。
      // 钉成 2×half 的话，端点被夹到边框内会差出一像素，一格两像素的码就跟着错位。
      const span = Math.hypot(x1 - x0, y1 - y0);
      const steps = Math.max(64, Math.min(4096, Math.round(span) + 1));
      const profile = sampleLine(gray, w, h, x0, y0, x1, y1, steps);
      const thr = otsuThreshold(profile);
      const { sizes, vals } = runsOf(profile, thr);
      tried += 1;
      if (sizes.length < 12) continue;
      // 正向读不出来就把剖面倒过来再读一遍 —— 等价于把图转 180°，
      // 相机拍的时候没摆正、扫的方向反了，都靠这一下救回来（镜像不算，那是另一种事）
      const hit = decodeRuns(sizes, vals) ?? decodeRuns(sizes.slice().reverse(), vals.slice().reverse());
      if (!hit) continue;
      const key = `${hit.format}:${hit.human}`;
      const row = votes.get(key) ?? { hit, votes: 0, angle: deg };
      row.votes += 1;
      votes.set(key, row);
    }
  }

  let best = null;
  for (const row of votes.values()) {
    if (!best || row.votes > best.votes) best = row;
  }
  if (!best) return null;
  return { ...best.hit, angle: best.angle, votes: best.votes, lines: tried };
}

/** 供面板显示的一句说明。 */
export function describe(hit) {
  if (!hit) return "没读到条码";
  const name = hit.format === "ean13" ? "EAN-13" : "Code 128";
  return `${name} · ${hit.human} · ${hit.votes}/${hit.lines} 条扫描线确认 · ${hit.angle}°`;
}
