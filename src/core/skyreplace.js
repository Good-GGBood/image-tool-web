/**
 * 天空替换：把照片里的天空换成另一套天色（黄昏 / 蓝调 / 阴天 / 星空）。
 *
 * 四道判据，缺一条就会把别的东西一起换掉：
 *
 * ① **够亮**：亮度低于「画面亮度的下五分位 + 跨度的四成」直接出局。天空是画面里
 *    偏亮的那一头，草地、墙面阴影、深色衣服都在门槛下面。这条必须是**门槛**而不是
 *    加权项 —— 加成加权项的时候，一块纯色暗地面靠平坦加分就能凑过线（实测整片草地
 *    被当成天换掉，coverage 0.59 而真实天空只占一半）。
 * ② **平坦**：天空没有纹理，梯度小。这条把有窗格的白楼挡在外面。
 * ③ **连通**：真正的天空一定连着画面上边缘，从顶行四邻洪泛出去，画面中间一块白
 *    不会因为够亮就被选中。
 * ④ **同一片天**：洪泛时要求相邻两像素的「蓝味」跳变不超过 20 级。天空是一路渐变的，
 *    一块白墙和它上面的蓝天之间是硬边，跳 70 多级，一步就卡住。
 *
 * 换的时候**保留原来的明暗细节**：把原图亮度除以它自己的模糊值得到一份高频，按
 * detail 混进新天空。不这么做的话原来的云全没了 —— 换完是一块干净、假得发亮的
 * 渐变，一眼看出是贴上去的。
 *
 * 天空是算出来的，不是素材：四种天色各是一对上下颜色加一个太阳/月亮的光晕，随机全走
 * 整数哈希，同一张图每次得到同一片天。
 */

const KR = 0.299;
const KG = 0.587;
const KB = 0.114;

export const MODES = [
  ["sunset", "黄昏"],
  ["bluehour", "蓝调"],
  ["overcast", "阴天"],
  ["night", "星空"],
];

export const DEFAULT = {
  mode: "sunset",
  strength: 0,
  threshold: 50,
  feather: 30,
  sun: 55,
  sunX: 72,
  sunY: 30,
  glow: 45,
  detail: 45,
  seed: 7,
};

export const MIN_THRESHOLD = 8;
export const MAX_THRESHOLD = 92;
export const MIN_FEATHER = 0;
export const MAX_FEATHER = 100;
export const MAX_DETAIL = 100;
/** 天空至少要占这么多画面才算「找到天」，否则一个字节都不动 */
export const MIN_COVERAGE = 0.015;
/** 相邻像素「蓝味」允许跳多少级，超了就当成两个东西 */
export const BLUE_STEP = 20;

const SKIES = {
  sunset: { top: [28, 44, 92], horizon: [255, 148, 88], sun: [255, 236, 198], glow: [255, 168, 96] },
  bluehour: { top: [12, 26, 62], horizon: [126, 158, 196], sun: [226, 238, 255], glow: [120, 160, 220] },
  overcast: { top: [126, 134, 146], horizon: [200, 204, 209], sun: [255, 255, 255], glow: [220, 224, 228] },
  night: { top: [5, 9, 24], horizon: [34, 46, 78], sun: [236, 240, 255], glow: [96, 120, 180] },
};

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

function num(v, fallback) {
  if (v === null || v === undefined || v === "") return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

export function normalize(opts) {
  const raw = opts ?? {};
  return {
    mode: MODES.some((m) => m[0] === raw.mode) ? raw.mode : DEFAULT.mode,
    strength: clamp(num(raw.strength, DEFAULT.strength), 0, 100),
    threshold: clamp(num(raw.threshold, DEFAULT.threshold), MIN_THRESHOLD, MAX_THRESHOLD),
    feather: clamp(num(raw.feather, DEFAULT.feather), MIN_FEATHER, MAX_FEATHER),
    sun: clamp(num(raw.sun, DEFAULT.sun), 0, 100),
    sunX: clamp(num(raw.sunX, DEFAULT.sunX), 0, 100),
    sunY: clamp(num(raw.sunY, DEFAULT.sunY), 0, 100),
    glow: clamp(num(raw.glow, DEFAULT.glow), 0, 100),
    detail: clamp(num(raw.detail, DEFAULT.detail), 0, MAX_DETAIL),
    seed: Math.round(clamp(num(raw.seed, DEFAULT.seed), 0, 9999)),
  };
}

export function isIdentity(opts) {
  return normalize(opts).strength <= 0.5;
}

export function lumaOf(data, i) {
  return data[i] * KR + data[i + 1] * KG + data[i + 2] * KB;
}

/** 整数哈希：同一 (i, seed) 永远同一个 0–1。 */
function hash(i, seed) {
  let h = Math.imul(i ^ 0x9e3779b9, 2246822519) ^ Math.imul(seed, 3266489917);
  h = Math.imul(h ^ (h >>> 15), 668265263);
  h ^= h >>> 13;
  return (h >>> 0) / 4294967296;
}

/* 复用缓冲：不同尺寸就整块重建。
   L 亮度 / B 蓝味 / SCORE 天空分 / MASK 掩码 / FILL 洪泛标记 / TMP 中转 */
let L = new Float32Array(0);
let B = new Float32Array(0);
let SCORE = new Float32Array(0);
let MASK = new Uint8ClampedArray(0);
let FILL = new Uint8ClampedArray(0);
let TMP = new Uint8ClampedArray(0);

function ensure(n) {
  if (SCORE.length === n && TMP.length === n && L.length === n) return;
  L = new Float32Array(n);
  B = new Float32Array(n);
  SCORE = new Float32Array(n);
  MASK = new Uint8ClampedArray(n);
  FILL = new Uint8ClampedArray(n);
  TMP = new Uint8ClampedArray(n);
}

/**
 * 横竖分开的 1D 滑动窗，合起来就是一个方的「取最大」或「取平均」。
 *
 * 取最大用单调队列，是 O(n) 的。之前写的是每个像素扫一个 (2r+1)² 的方窗，
 * 1600×1200 光膨胀就吃掉一秒多 —— 那是纯浪费。
 */
const DEQUE = { idx: new Int32Array(0), val: new Float32Array(0) };

function morphLine(src, dst, len, step, base, r, wantMax) {
  if (DEQUE.idx.length < len) {
    DEQUE.idx = new Int32Array(len);
    DEQUE.val = new Float32Array(len);
  }
  const { idx, val } = DEQUE;
  let head = 0;
  let tail = 0;
  let next = 0;
  for (let p = 0; p < len; p += 1) {
    // 前进到 p+r
    const upto = Math.min(len - 1, p + r);
    while (next <= upto) {
      const v = src[base + next * step];
      while (tail > head) {
        const last = val[tail - 1];
        if (wantMax ? v >= last : v <= last) tail -= 1;
        else break;
      }
      idx[tail] = next;
      val[tail] = v;
      tail += 1;
      next += 1;
    }
    const lo = p - r < 0 ? 0 : p - r;
    while (tail > head && idx[head] < lo) head += 1;
    dst[base + p * step] = tail > head ? val[head] : src[base + p * step];
  }
}

function dilateMax(src, dst, w, h, r) {
  if (r < 1) {
    dst.set(src);
    return;
  }
  for (let y = 0; y < h; y += 1) morphLine(src, TMP, w, 1, y * w, r, true);
  for (let x = 0; x < w; x += 1) morphLine(TMP, dst, h, w, x, r, true);
}

/** 盒式模糊，横竖两趟，用来把边界揉软。 */
function boxLine(src, dst, w, h, r, horizontal) {
  const len = horizontal ? w : h;
  const lines = horizontal ? h : w;
  const step = horizontal ? 1 : w;
  const span = r * 2 + 1;
  for (let li = 0; li < lines; li += 1) {
    const base = horizontal ? li * w : li;
    let acc = 0;
    for (let k = -r; k <= r; k += 1) acc += src[base + clamp(k, 0, len - 1) * step];
    for (let p = 0; p < len; p += 1) {
      dst[base + p * step] = Math.round(acc / span);
      acc += src[base + clamp(p + r + 1, 0, len - 1) * step] - src[base + clamp(p - r, 0, len - 1) * step];
    }
  }
}

function blurMask(src, dst, w, h, r) {
  if (r < 1) {
    dst.set(src);
    return;
  }
  boxLine(src, TMP, w, h, r, true);
  boxLine(TMP, dst, w, h, r, false);
}

/**
 * 天空掩码。
 *
 * 先按四道判据从顶行洪泛出连通的那一片，然后膨胀 + 模糊成软边。
 * 膨胀必须做：模糊会把边界往里收一圈，收掉的那圈正好是树梢、屋檐这类半明半暗的
 * 过渡带，不补回来的话换完天，树梢边上会留一条原来的蓝。
 */
export function skyMask(data, width, height, opts) {
  const o = normalize(opts);
  const w = Math.max(1, Math.floor(width));
  const h = Math.max(1, Math.floor(height));
  const n = w * h;
  ensure(n);
  MASK.fill(0);
  FILL.fill(0);
  const mask = MASK.subarray(0, n);
  if (!data || data.length < n * 4) return { mask, coverage: 0 };

  const hist = new Int32Array(256);
  for (let i = 0; i < n; i += 1) {
    const j = i * 4;
    const l = data[j] * KR + data[j + 1] * KG + data[j + 2] * KB;
    L[i] = l;
    B[i] = data[j + 2] - (data[j] + data[j + 1]) / 2;
    hist[l < 0 ? 0 : l > 255 ? 255 : Math.round(l)] += 1;
  }

  // 5 分位与 90 分位给出这张图的亮度跨度，门槛落在下五分位往上四成
  let cum = 0;
  let p05 = 0;
  let p90 = 255;
  let got05 = false;
  for (let v = 0; v < 256; v += 1) {
    cum += hist[v];
    if (!got05 && cum * 20 >= n) {
      p05 = v;
      got05 = true;
    }
    if (cum * 10 >= n * 9) {
      p90 = v;
      break;
    }
  }
  const span = p90 - p05;
  // 整幅几乎是同一个颜色（跨度小于 10）时跨度给不出任何信息：一张纯蓝天空和一张
  // 纯灰墙都是跨度 0。这时改用一个绝对门槛，配合下面「暗但明显偏蓝也算」那一条，
  // 天空过去、地面出局。
  const gate = span < 10 ? 128 : p05 + span * 0.4;

  TMP.set(MASK);
  const scale = Math.max(1, Math.min(w, h) / 480);
  for (let y = 0; y < h; y += 1) {
    const base = y * w;
    const up = (y > 0 ? y - 1 : y) * w;
    const dn = (y < h - 1 ? y + 1 : y) * w;
    for (let x = 0; x < w; x += 1) {
      const i = base + x;
      const j = i * 4;
      const l = L[i];
      const blue = clamp((B[i] / 255) * 2.6 + 0.5, 0, 1);
      // 暗但明显偏蓝的也留下：蓝调时刻的天空本身就不亮，纯按亮度会把它整片砍掉
      const pass = l >= gate || (l > 26 && blue > 0.72);
      if (!pass || data[j + 3] === 0) {
        SCORE[i] = 0;
        continue;
      }
      const bright = l / 255;
      const lf = L[base + (x > 0 ? x - 1 : x)];
      const rt = L[base + (x < w - 1 ? x + 1 : x)];
      const grad = ((Math.abs(rt - lf) + Math.abs(L[dn + x] - L[up + x])) / 4) * scale;
      const flat = 1 - clamp(grad / 12, 0, 1);
      const height = clamp(1 - y / (h * 0.72), 0, 1);
      SCORE[i] = 0.4 * bright + 0.28 * flat + 0.2 * blue + 0.12 * height;
    }
  }

  const t = (o.threshold - MIN_THRESHOLD) / (MAX_THRESHOLD - MIN_THRESHOLD);
  const thr = 0.24 + clamp(t, 0, 1) * 0.5;
  const stack = new Int32Array(n);
  let top = 0;

  const push = (i) => {
    FILL[i] = 1;
    stack[top++] = i;
  };
  const seedRow = (y) => {
    for (let x = 0; x < w; x += 1) {
      const i = y * w + x;
      if (!FILL[i] && SCORE[i] >= thr) push(i);
    }
  };
  seedRow(0);
  // 顶行一个都没有时（画面上缘被树枝封住），往下 3% 再试
  if (!top) {
    const rows = Math.max(2, Math.round(h * 0.03));
    for (let y = 1; y < rows && !top; y += 1) seedRow(y);
  }

  while (top > 0) {
    const i = stack[--top];
    const x = i % w;
    const y = (i - x) / w;
    const b = B[i];
    const visit = (k) => {
      if (FILL[k] || SCORE[k] < thr) return;
      if (Math.abs(B[k] - b) > BLUE_STEP) return;
      push(k);
    };
    if (x > 0) visit(i - 1);
    if (x < w - 1) visit(i + 1);
    if (y > 0) visit(i - w);
    if (y < h - 1) visit(i + w);
  }

  let count = 0;
  for (let i = 0; i < n; i += 1) if (FILL[i]) count += 1;
  if (!count) return { mask, coverage: 0 };
  // coverage 报的是洪泛出来那一片的比例，不含羽化 —— 羽化是描边，不是「找到了多少天」。
  // 否则羽化一拉大，一小条天空也能凑够覆盖门槛，把整幅图按一条窄带的天去染。
  const coverage = count / n;

  const r = Math.max(1, Math.round((o.feather / 100) * Math.max(2, Math.min(w, h) * 0.03)));
  for (let i = 0; i < n; i += 1) TMP[i] = FILL[i] ? 255 : 0;
  dilateMax(TMP, MASK, w, h, r);
  blurMask(MASK, TMP, w, h, r);
  mask.set(TMP);
  return { mask, coverage };
}

/**
 * 画一张全幅的天空。返回 { rgb: Uint8ClampedArray(n*3), horizon }。
 * 渐变用掩码的最低点当水平线，这样太阳落在地平线上，不是落在画面正中。
 */
export function paintSky(width, height, opts, horizon) {
  const o = normalize(opts);
  const w = Math.max(1, Math.floor(width));
  const h = Math.max(1, Math.floor(height));
  const n = w * h;
  const sky = SKIES[o.mode];
  const out = new Uint8ClampedArray(n * 3);
  const horizonY = clamp(horizon ?? 0.62, 0.08, 1) * h;
  const sunX = (o.sunX / 100) * w;
  const sunY = (o.sunY / 100) * h;
  const discR = (o.sun / 100) * Math.min(w, h) * 0.09;
  const glowR = discR * 2 + (o.glow / 100) * Math.min(w, h) * 0.55;

  for (let y = 0; y < h; y += 1) {
    const t = clamp(y / Math.max(1, horizonY), 0, 1);
    const g = t * t * (3 - 2 * t);
    const br = sky.top[0] + (sky.horizon[0] - sky.top[0]) * g;
    const bg = sky.top[1] + (sky.horizon[1] - sky.top[1]) * g;
    const bb = sky.top[2] + (sky.horizon[2] - sky.top[2]) * g;
    for (let x = 0; x < w; x += 1) {
      const i = (y * w + x) * 3;
      let r = br;
      let gg = bg;
      let b = bb;
      if (o.sun > 0) {
        const d = Math.hypot(x - sunX, y - sunY);
        if (d <= discR) {
          const k = 1 - (d / Math.max(1, discR)) ** 3;
          r += (sky.sun[0] - r) * k;
          gg += (sky.sun[1] - gg) * k;
          b += (sky.sun[2] - b) * k;
        }
        if (d < glowR) {
          const k = (1 - d / glowR) ** 2.4 * (o.glow / 100) * 0.85;
          r += (sky.glow[0] - r) * k;
          gg += (sky.glow[1] - gg) * k;
          b += (sky.glow[2] - b) * k;
        }
      }
      out[i] = r;
      out[i + 1] = gg;
      out[i + 2] = b;
    }
  }

  // 星空：只在天色最暗的那一种里点星，密度按面积给，位置亮度全走哈希
  if (o.mode === "night") {
    const count = Math.round((w * h) / 900);
    for (let s = 0; s < count; s += 1) {
      const sxp = Math.floor(hash(s * 3, o.seed) * w);
      const syp = Math.floor(hash(s * 3 + 1, o.seed) * horizonY);
      const bright = 0.35 + hash(s * 3 + 2, o.seed) * 0.65;
      for (let dy = -1; dy <= 1; dy += 1) {
        for (let dx = -1; dx <= 1; dx += 1) {
          const xx = sxp + dx;
          const yy = syp + dy;
          if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
          const fall = dx || dy ? (dx && dy ? 0.16 : 0.34) : 1;
          const i = (yy * w + xx) * 3;
          const k = bright * fall;
          out[i] += (255 - out[i]) * k;
          out[i + 1] += (250 - out[i + 1]) * k;
          out[i + 2] += (255 - out[i + 2]) * k;
        }
      }
    }
  }
  return { rgb: out, horizon: horizonY / h };
}

/** 从掩码估水平线：取被选中像素 y 的 92 分位，避开树梢那几个尖。 */
export function horizonOf(mask, w, h) {
  const rows = new Array(h).fill(0);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) if (mask[y * w + x] > 128) rows[y] += 1;
  }
  let total = 0;
  for (let y = 0; y < h; y += 1) total += rows[y];
  if (!total) return 0.62;
  const goal = total * 0.92;
  let acc = 0;
  for (let y = 0; y < h; y += 1) {
    acc += rows[y];
    if (acc >= goal) return clamp((y + 1) / h, 0.1, 1);
  }
  return 0.62;
}

/**
 * 换天。返回 { data, touched, coverage, horizon, mode }。
 * touched 数的是「真的被换掉且颜色变了」的像素，强度 0 时一定是 0。
 */
export function replaceSky(data, width, height, opts) {
  const o = normalize(opts);
  const w = Math.max(1, Math.floor(width));
  const h = Math.max(1, Math.floor(height));
  const n = w * h;
  const out = new Uint8ClampedArray(data ? data.length : 0);
  if (!data || data.length < n * 4) {
    return { data: out, touched: 0, coverage: 0, horizon: 0.62, mode: o.mode };
  }
  out.set(data);
  const { mask, coverage } = skyMask(data, w, h, o);
  const horizon = horizonOf(mask, w, h);
  if (coverage < MIN_COVERAGE || o.strength <= 0.5) {
    return { data: out, touched: 0, coverage, horizon, mode: o.mode };
  }

  const { rgb } = paintSky(w, h, o, horizon);
  const k = o.strength / 100;

  // 原图亮度除以它自己的模糊值 → 高频（云、光斑）。detail 决定留多少。
  let ratio = null;
  if (o.detail > 0) {
    const r = Math.max(2, Math.round(Math.min(w, h) * 0.02));
    for (let i = 0; i < n; i += 1) TMP[i] = clamp(L[i], 0, 255);
    const cross = new Float32Array(n);
    boxLine(TMP, cross, w, h, r, true);
    TMP.set(cross.map((v) => clamp(v, 0, 255)));
    boxLine(TMP, cross, w, h, r, false);
    ratio = new Float32Array(n);
    const dk = o.detail / 100;
    for (let i = 0; i < n; i += 1) {
      const base = cross[i] > 4 ? cross[i] : 4;
      ratio[i] = 1 + (L[i] / base - 1) * dk;
    }
  }

  let touched = 0;
  for (let i = 0; i < n; i += 1) {
    const m = (mask[i] / 255) * k;
    if (m <= 0.002) continue;
    const j = i * 4;
    if (data[j + 3] === 0) continue;
    const f = ratio ? ratio[i] : 1;
    let moved = false;
    for (let c = 0; c < 3; c += 1) {
      const sky = rgb[i * 3 + c] * f;
      const v = data[j + c] + (sky - data[j + c]) * m;
      const q = v < 0 ? 0 : v > 255 ? 255 : Math.round(v);
      if (q !== out[j + c]) moved = true;
      out[j + c] = q;
    }
    if (moved) touched += 1;
  }
  return { data: out, touched, coverage, horizon, mode: o.mode };
}
