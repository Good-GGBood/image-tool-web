/**
 * 刮刻（scraperboard）：黑卡纸上用刀刮掉墨层，露出底下的白粉。
 *
 * 和另外几个容易混的分工：
 *   木刻     —— 白纸黑墨：暗部留墨、亮部刻掉，线条顺着木纹走
 *   转素描   —— 铅笔连续调，只变亮不变黑
 *   半调网点 —— 用点的大小还原灰阶，点排在规则网屏上
 *   抖动减色 —— 用噪点扩散误差，中间调是撒开的点
 *   这个     —— 反过来：整幅先是一块涂满墨的黑板，只有刀刮过的地方才发白。
 *               刮痕顺着形体的走向排，所以亮处整片刮白、中间调是细白线、
 *               最暗处几乎不动刀 —— 灰阶是靠「刮掉多少」还原的，不是靠「盖多少」
 */

export const DEFAULT = { scrape: 0, hatch: 60, flow: 50, taper: 45, grit: 40, seed: 17 };

export const MIN_HATCH = 0;
export const MAX_HATCH = 100;
export const MIN_FLOW = 0;
export const MAX_FLOW = 100;
export const MIN_TAPER = 0;
export const MAX_TAPER = 100;
export const MIN_GRIT = 0;
export const MAX_GRIT = 100;

export const PRESETS = [
  { key: "none", label: "不刮", scrape: 0, hatch: 60, flow: 50, taper: 45, grit: 40, seed: 17 },
  { key: "light", label: "轻刮", scrape: 42, hatch: 74, flow: 62, taper: 30, grit: 26, seed: 17 },
  { key: "classic", label: "黑卡", scrape: 100, hatch: 58, flow: 55, taper: 46, grit: 40, seed: 23 },
  { key: "dense", label: "密刻", scrape: 100, hatch: 92, flow: 70, taper: 24, grit: 22, seed: 41 },
  { key: "rough", label: "粗刮", scrape: 96, hatch: 30, flow: 38, taper: 72, grit: 76, seed: 7 },
];

// 没刮到的地方是那块黑板的颜色，刮开是白粉。都不是纯黑纯白 ——
// 印刷的墨层带一点暖，白粉比纸还软一点。
export const BOARD = [24, 21, 19];
export const CHALK = [241, 237, 227];

// 刀口是一条一条的，两条之间留出的墨在哪里落地是随机的，
// 所以第二刀换个角度补几笔，中间调才不会看着像一块条纹布。
const CROSS = 0.42;
const CROSS_ANGLE = 1.15;
// 第二刀的角度是固定的，余弦正弦直接算一次存下来，别在逐像素里调 atan2。
const CROSS_COS = Math.cos(CROSS_ANGLE);
const CROSS_SIN = Math.sin(CROSS_ANGLE);

// 梯度弱的地方退回这个固定角（大致是「从右上往左下」的顺手方向）。
const BASE_ANGLE = -0.62;

const GAP_MIN = 4;
const GAP_MAX = 20;

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function clamp01(v) {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function num(v, fallback) {
  if (v === null || v === undefined || v === "") return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function wrapSeed(v) {
  const n = Math.round(num(v, DEFAULT.seed));
  return ((n % 100000) + 100000) % 100000;
}

function smoothstep(x, lo, hi) {
  const t = clamp01((x - lo) / Math.max(1e-6, hi - lo));
  return t * t * (3 - 2 * t);
}

/** 整数哈希：同一个 seed 每次一样，预览与导出对得上。 */
function hash2(x, y, seed) {
  let h = Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263) + Math.imul(seed | 0, 1442695041);
  h = (h ^ (h >>> 13)) | 0;
  h = Math.imul(h, 1274126177) | 0;
  h = (h ^ (h >>> 16)) >>> 0;
  return h / 4294967295;
}

/** 取小数部分：从同一个像素哈希派生出互不相关的几个值。 */
function fracOf(v) {
  const m = v - Math.floor(v);
  return m < 0 ? m + 1 : m;
}

/** 一维平滑噪声：让方向场与刀痕缓慢起伏，别整幅一个角度。 */
function wave(t, seed) {
  const i = Math.floor(t);
  const f = t - i;
  const a = hash2(i, 0, seed);
  const b = hash2(i + 1, 0, seed);
  const s = f * f * (3 - 2 * f);
  return a + (b - a) * s;
}

let LUM = new Float32Array(0);
let BLUR = new Float32Array(0);
let TMP = new Float32Array(0);
let TX = new Float32Array(0);
let TY = new Float32Array(0);

function ensure(n) {
  if (LUM.length === n) return;
  LUM = new Float32Array(n);
  BLUR = new Float32Array(n);
  TMP = new Float32Array(n);
  TX = new Float32Array(n);
  TY = new Float32Array(n);
}

/** 横竖两趟盒式，边界按最近像素延拓（补零会在画面边上留一圈假的高对比）。 */
function boxLine(src, dst, w, h, r, horizontal) {
  const denom = r * 2 + 1;
  if (horizontal) {
    for (let y = 0; y < h; y++) {
      const row = y * w;
      for (let x = 0; x < w; x++) {
        let s = 0;
        for (let k = -r; k <= r; k++) {
          const xx = x + k < 0 ? 0 : x + k >= w ? w - 1 : x + k;
          s += src[row + xx];
        }
        dst[row + x] = s / denom;
      }
    }
  } else {
    for (let x = 0; x < w; x++) {
      for (let y = 0; y < h; y++) {
        let s = 0;
        for (let k = -r; k <= r; k++) {
          const yy = y + k < 0 ? 0 : y + k >= h ? h - 1 : y + k;
          s += src[yy * w + x];
        }
        dst[y * w + x] = s / denom;
      }
    }
  }
}

function blur(src, dst, w, h, r) {
  if (r < 1) {
    dst.set(src);
    return;
  }
  boxLine(src, TMP, w, h, r, true);
  boxLine(TMP, dst, w, h, r, false);
}

/**
 * 把外部传进来的参数收拢成一份能直接用的。
 * @param {object|null} opts
 */
export function normalize(opts) {
  const o = opts ?? {};
  return {
    scrape: clamp(num(o.scrape, DEFAULT.scrape), 0, 100),
    hatch: clamp(num(o.hatch, DEFAULT.hatch), MIN_HATCH, MAX_HATCH),
    flow: clamp(num(o.flow, DEFAULT.flow), MIN_FLOW, MAX_FLOW),
    taper: clamp(num(o.taper, DEFAULT.taper), MIN_TAPER, MAX_TAPER),
    grit: clamp(num(o.grit, DEFAULT.grit), MIN_GRIT, MAX_GRIT),
    seed: wrapSeed(o.seed),
  };
}

/**
 * 刮的力度是 0 就是原图；别的参数怎么调都不该单独生效。
 * @param {object|null} opts
 */
export function isIdentity(opts) {
  return normalize(opts).scrape <= 0.5;
}

/**
 * 预设；未知键返回出厂默认（不是「不刮」，这样面板上的复位按钮能复用）。
 * @param {string} key
 */
export function presetOf(key) {
  const hit = PRESETS.find((p) => p.key === key);
  return { ...(hit ?? DEFAULT) };
}

/**
 * 一条刀痕的间距与刀口长度。
 * @param {object|null} opts
 */
export function scratchGrid(opts) {
  const o = normalize(opts);
  const gap = GAP_MAX - (GAP_MAX - GAP_MIN) * (o.hatch / 100);
  const seg = 9 + 30 * (o.taper / 100);
  return { gap, seg, cross: CROSS };
}

/**
 * @param {Uint8ClampedArray} data RGBA
 * @param {number} width
 * @param {number} height
 * @param {object} opts
 * @returns {{touched:boolean, gap:number, coverage:number}}
 */
export function scraperboard(data, width, height, opts) {
  if (isIdentity(opts) || width < 1 || height < 1) {
    return { touched: false, gap: 0, coverage: 0 };
  }
  const o = normalize(opts);
  const k = o.scrape / 100;
  const kFlow = o.flow / 100;
  const kTaper = o.taper / 100;
  const kGrit = o.grit / 100;

  const g = scratchGrid(o);
  const gap = g.gap;
  const seg = g.seg;

  const total = width * height;
  ensure(total);

  for (let i = 0, p = 0; i < total; i++, p += 4) {
    LUM[i] = (data[p] * 0.299 + data[p + 1] * 0.587 + data[p + 2] * 0.114) / 255;
  }

  // 方向场要用糊过的亮度求梯度：原图的噪点会把方向搅成麻，
  // 糊一遍之后剩下的都是形体的走向。
  blur(LUM, BLUR, width, height, 2);

  const bx = Math.cos(BASE_ANGLE);
  const by = Math.sin(BASE_ANGLE);

  for (let y = 0; y < height; y++) {
    const ym = y > 0 ? y - 1 : 0;
    const yp = y < height - 1 ? y + 1 : height - 1;
    for (let x = 0; x < width; x++) {
      const xm = x > 0 ? x - 1 : 0;
      const xp = x < width - 1 ? x + 1 : width - 1;
      const i = y * width + x;

      const gx = (BLUR[y * width + xp] - BLUR[y * width + xm]) * 0.5;
      const gy = (BLUR[yp * width + x] - BLUR[ym * width + x]) * 0.5;
      const len = Math.sqrt(gx * gx + gy * gy);

      // 刀痕的走向是隔着等高线刮，也就是跟梯度垂直。
      // 梯度太弱（平地上）就别信它，退回一个固定角加一点慢起伏。
      const trust = kFlow * smoothstep(len, 0.004, 0.02);
      const wob = (wave(x * 0.008 + y * 0.011, o.seed) - 0.5) * 0.9;
      const cx = Math.cos(BASE_ANGLE + wob);
      const cy = Math.sin(BASE_ANGLE + wob);
      const nx = len > 1e-6 ? -gy / len : cx;
      const ny = len > 1e-6 ? gx / len : cy;

      let tx = cx + (nx - cx) * trust;
      let ty = cy + (ny - cy) * trust;
      const tl = Math.sqrt(tx * tx + ty * ty);
      if (tl > 1e-6) {
        tx /= tl;
        ty /= tl;
      } else {
        tx = bx;
        ty = by;
      }
      TX[i] = tx;
      TY[i] = ty;
    }
  }

  // 刀口之间的那条墨有多宽：亮度就是「该刮开多少」。
  // 但整块黑板本来就是黑的，直接按比例刮，中间调会白得像过了曝 ——
  // 用一个大于 1 的指数把中间调压下去，暗部才会留住大部分墨。
  const gamma = 0.85 + 0.55 * k;
  // 刀锋的起落让有效覆盖少了一截，先补一点回来，否则整幅偏黑。
  // 补得不能太满：补过头时 taper 越大反而越白，滑块的方向就反了。
  const comp = 1 / Math.max(0.62, 1 - 0.3 * kTaper);

  // 逐像素 Math.pow 是这里最贵的一步，先按 1024 格铺一张曲线表。
  const CURVE = new Float32Array(1024);
  for (let i = 0; i < 1024; i++) CURVE[i] = Math.pow(i / 1023, gamma);

  let hit = 0;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      const p = i * 4;
      if (data[p + 3] === 0) continue;

      const c = CURVE[(clamp01(LUM[i]) * 1023) | 0];

      // 一个像素只取一次哈希，其余几处都从它派出来 —— 逐像素调四次
      // hash2 是这条链里第二贵的开销（最贵的是两次盒式模糊）。
      const hv = hash2(x, y, o.seed + 431);

      const tx = TX[i];
      const ty = TY[i];
      const u = x * tx + y * ty;
      const v = -x * ty + y * tx;
      const band = Math.floor(v / gap);

      // 刀是手的，不是尺的：沿着刀走过去，刀口会轻微上下跑。
      const wob = (hash2(Math.floor(u / 3), band, o.seed + 71) - 0.5) * 1.4;
      const frac = ((v + wob) / gap) % 1;
      const pos = Math.abs((frac < 0 ? frac + 1 : frac) - 0.5) * 2;

      // 一刀不会无限长：抬刀再落刀，两头收尖。
      const si = Math.floor(u / seg);
      const t = u / seg - si;
      const wn = Math.abs(t * 2 - 1);
      const env = kTaper > 0 ? 1 - kTaper * wn * Math.sqrt(wn) : 1;

      let w = clamp01(c * comp) * env;
      let inside = pos < w;

      // 第二刀：换个角度补几笔，只落在第一刀空出来的地方。
      if (!inside && c > 0.16 && c < 0.94) {
        const tx2 = tx * CROSS_COS - ty * CROSS_SIN;
        const ty2 = tx * CROSS_SIN + ty * CROSS_COS;
        const u2 = x * tx2 + y * ty2;
        const v2 = -x * ty2 + y * tx2;
        const gap2 = gap * 1.55;
        const band2 = Math.floor(v2 / gap2);
        const wob2 = (hash2(Math.floor(u2 / 3), band2, o.seed + 149) - 0.5) * 1.4;
        const frac2 = ((v2 + wob2) / gap2) % 1;
        const pos2 = Math.abs((frac2 < 0 ? frac2 + 1 : frac2) - 0.5) * 2;
        const cw = CROSS * smoothstep(c, 0.16, 0.42) * (1 - smoothstep(c, 0.78, 0.94));
        if (pos2 < cw && fracOf(hv * 7.77) < 0.55) inside = true;
      }

      // 粉屑：刮开的地方边上会掉粉，没刮到的地方也会沾几粒白点。
      if (!inside && kGrit > 0 && fracOf(hv * 37.19) > 1 - kGrit * 0.05) inside = true;

      const boardV = 1 + (hv - 0.5) * kGrit * 0.4;
      const chalkV = 1 + (fracOf(hv * 17.83) - 0.5) * kGrit * 0.09;

      const br = BOARD[0] * boardV;
      const bg = BOARD[1] * boardV;
      const bb = BOARD[2] * boardV;
      const cr = CHALK[0] * chalkV;
      const cg = CHALK[1] * chalkV;
      const cb = CHALK[2] * chalkV;

      const r = inside ? cr : br;
      const gg = inside ? cg : bg;
      const b = inside ? cb : bb;

      if (inside) hit++;

      data[p] = data[p] + (r - data[p]) * k;
      data[p + 1] = data[p + 1] + (gg - data[p + 1]) * k;
      data[p + 2] = data[p + 2] + (b - data[p + 2]) * k;
    }
  }

  return { touched: true, gap, coverage: total > 0 ? hit / total : 0 };
}
