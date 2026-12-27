// 交叉冲洗（cross process）：把正片当负片冲、或负片当正片冲，出来的偏色不是「调」出来的。
//
// 跟已有的几个调色不是一回事：
//   分色调是「按亮度加一层偏色」——亮部一个色相、暗部一个色相，通道之间没有交叉；
//   色彩平衡是「三段各挪三根轴」——每段一个固定偏移，曲线形状还是直的；
//   曲线只有一根，作用在亮度上，三个通道同进同出；
//   色阶能分通道，但它是「校准」：把三个通道的黑白场对齐，形状是分段直线。
// 这里三个通道各有一条**形状不同**的曲线：红在暗部往下压、亮部往上抬；蓝正好相反；
// 绿只跟三分之一。红蓝两条在中间调交叉 —— 所以它叫交叉冲洗。
//
// 三条必须成立：
// 1. 曲线吃的是**通道自己的值**，不是亮度。拿亮度查一张表再加偏移，出来只是「染色」：
//    阴影不会偏青、高光不会偏黄，看上去跟分色调没区别。
// 2. 红蓝必须真的交叉：暗部 R 低 B 高（青），亮部 R 高 B 低（黄）。
//    只拉其中一条，得到的是整体偏青或整体偏黄 —— 那叫白平衡没调好。
// 3. 正片负冲要把高光削平、暗部压死，这是它「不自然」的来源，也是它好看的原因。
//    只做偏色不做削顶，看着像蒙了一层色片。

import { clamp } from "./format.js";

export const DEFAULT = { amount: 0, style: "slide", contrast: 55, cast: 60, fade: 0 };

export const STYLES = [
  { key: "slide", label: "正片负冲" },
  { key: "negative", label: "负片正冲" },
];

export const MIN_CONTRAST = 0;
export const MAX_CONTRAST = 100;
export const MIN_CAST = 0;
export const MAX_CAST = 100;
export const MIN_FADE = 0;
export const MAX_FADE = 100;

/** 正片负冲时单个通道最多被推多少级（0–255 里的绝对值） */
const SLIDE_CAST = 78;

/** 负片正冲偏色弱得多：真冲出来主要是「平」，不是「艳」 */
const NEG_CAST = 40;

const styleOf = (key) => (key === "negative" ? "negative" : "slide");

const num = (v, fallback) => (v === null || v === undefined || v === "" ? fallback : Number(v));

export function normalize(opts = {}) {
  const src = opts ?? {};
  return {
    amount: clamp(num(src.amount, DEFAULT.amount), 0, 100),
    style: styleOf(src.style),
    contrast: clamp(num(src.contrast, DEFAULT.contrast), MIN_CONTRAST, MAX_CONTRAST),
    cast: clamp(num(src.cast, DEFAULT.cast), MIN_CAST, MAX_CAST),
    fade: clamp(num(src.fade, DEFAULT.fade), MIN_FADE, MAX_FADE),
  };
}

export function isIdentity(opts) {
  return !(normalize(opts).amount > 0.5);
}

const smooth = (t) => t * t * (3 - 2 * t);

/**
 * 可调软硬的 S 曲线：k=0 是直线，k=1 是几乎硬台阶。
 * 写法是「直线与 smoothstep 的加权和」，两者都单调，混出来必然单调，
 * 不会因为肩部过硬而出现死白之后又亮回来的假象。
 */
export function toneCurve(v, k) {
  const x = clamp(v, 0, 255) / 255;
  const amt = clamp(k, 0, 1) * 0.9;
  if (amt <= 0.0005) return x * 255;
  const span = Math.max(0.08, 1 - clamp(k, 0, 1) * 0.86);
  const s = smooth(clamp((x - 0.5) / span + 0.5, 0, 1));
  return (x * (1 - amt) + s * amt) * 255;
}

/**
 * 三个通道的查表。返回 {r,g,b} 三条 256 项 Uint8Array。
 * 红与蓝的偏移互为相反数 —— 这是「交叉」二字的全部含义。
 */
export function buildLuts(opts) {
  const o = normalize(opts);
  const peak = (o.style === "negative" ? NEG_CAST : SLIDE_CAST) * (o.cast / 100);
  const fadeK = o.fade / 100;
  const lift = fadeK * 46;
  const sink = fadeK * 18;

  const r = new Uint8Array(256);
  const g = new Uint8Array(256);
  const b = new Uint8Array(256);

  for (let v = 0; v < 256; v++) {
    const t = v / 255;
    // 正片负冲：对比拉满；负片正冲：往中间压平，只留一点对比
    const base = o.style === "negative"
      ? toneCurve(v, o.contrast / 100 * 0.5) * 0.72 + 34
      : toneCurve(v, o.contrast / 100);

    // 红蓝互为相反数，零点在中间调：暗部偏青、亮部偏黄
    const shift = (smooth(t) * 2 - 1) * peak;

    // 抬黑位、压亮位：先落在「骨架」上，再加偏色。
    // 顺序反了的话，暗部那一下 -peak 会先把红通道推到 0 以下，抬黑位就被夹没了。
    const lifted = lift > 0 ? base + lift * (1 - clamp(base, 0, 255) / 255) - sink * (clamp(base, 0, 255) / 255) : base;

    let rv;
    let gv;
    let bv;
    if (o.style === "negative") {
      // 负片正冲：整体往品红推（红蓝抬、绿压），幅度随亮度稍微减弱
      const magenta = peak * 0.55 * (1 - t * 0.4);
      rv = lifted + shift * 0.35 + magenta;
      gv = lifted - shift * 0.2 - magenta * 0.72;
      bv = lifted - shift * 0.35 + magenta * 0.86;
    } else {
      rv = lifted + shift;
      gv = lifted - shift * 0.34;
      bv = lifted - shift;
    }

    // 抬黑位、压亮位不能「加在偏移之后」：暗部那一下 -peak 会先把红推到 0 以下，
    // 加多少都被夹掉。所以先把偏色算完夹回 0–255，再把整段输出范围重新映射到
    // [lift, 255 - sink] —— 这样黑位必然被抬到 lift，亮位必然被压到 255 - sink。
    const clampR = clamp(rv, 0, 255);
    const clampG = clamp(gv, 0, 255);
    const clampB = clamp(bv, 0, 255);
    const span = 255 - lift - sink;
    r[v] = Math.round(lift + (clampR / 255) * span);
    g[v] = Math.round(lift + (clampG / 255) * span);
    b[v] = Math.round(lift + (clampB / 255) * span);
  }
  return { r, g, b };
}

/**
 * 主过程：三个通道各查各的表，再按 amount 与原值线性混。只改 RGB，alpha 原样带过。
 */
export function crossProcess(data, width, height, opts) {
  const o = normalize(opts);
  const out = { touched: 0, amount: o.amount, style: o.style };
  if (!(o.amount > 0.5) || !width || !height) return out;

  const { r, g, b } = buildLuts(o);
  const a = o.amount / 100;
  let touched = 0;
  const total = width * height;
  for (let i = 0, p = 0; i < total; i += 1, p += 4) {
    if (data[p + 3] === 0) continue;
    const or = data[p];
    const og = data[p + 1];
    const ob = data[p + 2];
    const nr = r[or];
    const ng = g[og];
    const nb = b[ob];
    if (nr === or && ng === og && nb === ob) continue;
    data[p] = or + (nr - or) * a;
    data[p + 1] = og + (ng - og) * a;
    data[p + 2] = ob + (nb - ob) * a;
    touched += 1;
  }
  out.touched = touched;
  return out;
}
