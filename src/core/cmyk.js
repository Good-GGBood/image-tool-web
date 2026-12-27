// 印刷打样：把屏幕上的 RGB 按「印到纸上会变成什么样」重算一遍。
//
// 这不是加滤镜，是换一套颜色模型走个来回：RGB → CMYK（分色）→ 受油墨总量限制 → 回 RGB
// → 过一遍纸与油墨的物理限制。屏幕是发光的、色域宽；纸是反光的、靠青品黄黑四色油墨吸光，
// 印出来必然更闷、更脏、暗部的鲜艳色根本印不出来。打样的意义就是**在印之前先看到这个损失**。
//
// 四条必须成立：
// 1. 分色要能配方。黑版（GCR）的比例决定「用多少黑墨去换掉等量的青品黄」—— 黑墨便宜、稳、
//    不容易套印不准；但放太多画面会发死、暗部没有层次。这是印刷厂每天在调的东西。
// 2. 油墨总量有上限。四色叠在一起纸吃不住（干燥慢、蹭脏、透印），商用胶印一般 300%–340%。
//    超了先减青品黄、黑留着：黑是结构，减了画面会塌成灰雾。
// 3. 印出来的白不是屏幕的白、黑也不是屏幕的黑。纸有底色（铜版纸偏冷、新闻纸偏黄），
//    油墨密度有限（最黑只能到十几级灰），网点扩大还会把中间调压暗一档。
// 4. 回 RGB 必须走同一条公式的反向，不能随手乘个系数 —— 否则「打样」和「实际印出来」
//    就对不上，看着没问题印出来一片糊。

import { clamp } from "./format.js";

export const DEFAULT = { amount: 0, inkLimit: 300, gcr: 60, paper: 0, gain: 22, mark: 0 };

export const MIN_INK = 120;
export const MAX_INK = 400;

/** 纸张档位：0 铜版纸（白、冷）、100 新闻纸（黄、灰）。 */
export const PAPER_STOPS = [
  [0, "铜版纸"],
  [30, "胶版纸"],
  [70, "再生纸"],
  [100, "新闻纸"],
];

export const PRESETS = [
  { key: "none", label: "不打样", amount: 0, inkLimit: 300, gcr: 60, paper: 0, gain: 22, mark: 0 },
  { key: "coated", label: "铜版纸胶印", amount: 100, inkLimit: 320, gcr: 55, paper: 0, gain: 14, mark: 0 },
  { key: "matte", label: "胶版纸", amount: 100, inkLimit: 300, gcr: 70, paper: 30, gain: 24, mark: 0 },
  { key: "news", label: "新闻纸", amount: 100, inkLimit: 240, gcr: 85, paper: 100, gain: 38, mark: 0 },
  { key: "mark", label: "看哪里印不出", amount: 100, inkLimit: 300, gcr: 60, paper: 0, gain: 22, mark: 100 },
];

function num(value, fallback) {
  if (value === null || value === undefined || value === "") return fallback;
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

export function normalize(opts) {
  const o = opts ?? {};
  return {
    amount: clamp(num(o.amount, DEFAULT.amount), 0, 100),
    inkLimit: clamp(num(o.inkLimit, DEFAULT.inkLimit), MIN_INK, MAX_INK),
    gcr: clamp(num(o.gcr, DEFAULT.gcr), 0, 100),
    paper: clamp(num(o.paper, DEFAULT.paper), 0, 100),
    gain: clamp(num(o.gain, DEFAULT.gain), 0, 100),
    mark: clamp(num(o.mark, DEFAULT.mark), 0, 100),
  };
}

export function isIdentity(opts) {
  if (!opts) return true;
  return !(num(opts.amount, 0) > 0.5);
}

export function presetOf(key) {
  return PRESETS.find((p) => p.key === key) ?? null;
}

/**
 * 纸张色偏（0–255 里的绝对偏移）。
 * 铜版纸基本中性，纸越糙越黄：新闻纸偏暖十几级、蓝通道低八级。
 */
export function tintOf(paper) {
  const p = clamp(num(paper, 0), 0, 100) / 100;
  return [13 * p, 8 * p, -8 * p];
}

/** 纸张档位的中文名，给面板显示用。 */
export function paperLabel(paper) {
  const p = clamp(num(paper, 0), 0, 100);
  let best = PAPER_STOPS[0];
  for (const s of PAPER_STOPS) if (Math.abs(s[0] - p) < Math.abs(best[0] - p)) best = s;
  return best[1];
}

/**
 * RGB → CMYK（0–1）。
 * 分色就是印刷厂那套「先取黑、再减掉黑」：黑 = 三通道里最小的那个（灰成分），
 * 剩下的青品黄是各自超出黑的那部分。GCR 决定这个黑取到几成 ——
 * 取满是全灰成分替代，画面靠黑版撑；取 0 就只有青品黄三层叠出来的黑（费墨、容易套不准）。
 */
export function rgbToCmyk(r, g, b, gcr = 60) {
  const R = clamp(r, 0, 255) / 255;
  const G = clamp(g, 0, 255) / 255;
  const B = clamp(b, 0, 255) / 255;
  const k = (1 - Math.max(R, G, B)) * clamp(gcr / 100, 0, 1);
  const denom = Math.max(1e-6, 1 - k);
  return [
    clamp((1 - R - k) / denom, 0, 1),
    clamp((1 - G - k) / denom, 0, 1),
    clamp((1 - B - k) / denom, 0, 1),
    k,
  ];
}

/** CMYK → RGB（0–255 浮点），与 rgbToCmyk 严格互逆。 */
export function cmykToRgb(c, m, y, k) {
  const K = 1 - clamp(k, 0, 1);
  return [
    (1 - clamp(c, 0, 1)) * K * 255,
    (1 - clamp(m, 0, 1)) * K * 255,
    (1 - clamp(y, 0, 1)) * K * 255,
  ];
}

/**
 * 套油墨总量上限。
 * 超了按比例减青品黄、黑不动 —— 黑是画面的结构（轮廓、暗部层次），减了整幅会塌；
 * 青品黄减掉只是「少上点色」，看着偏淡但骨架还在。
 * 黑的自身上限一定小于 MIN_INK（120%），所以「减完还超」不可能发生，不用第三档。
 * @returns {{cmyk:number[], over:number}} over 是超出的百分点（总量单位 %，没超为 0）
 */
export function limitInk(cmyk, limit = 300) {
  const cap = clamp(limit, MIN_INK, MAX_INK) / 100;
  const [c, m, y, k0] = cmyk;
  const k = clamp(k0, 0, 1);
  const total = (c + m + y + k) * 100;
  const room = Math.max(1e-6, cap - k);
  const cmY = c + m + y;
  if (cmY <= room + 1e-9) return { cmyk: [c, m, y, k], over: 0 };
  const f = room / cmY;
  return { cmyk: [c * f, m * f, y * f, k], over: total - cap * 100 };
}

/**
 * 这个颜色按当前上限会超多少油墨（0–1 的比例，没超为 0）。
 * 印刷上「印不出来」的两大来源之一就是超量 —— 暗部那些又深又艳的颜色。
 */
export function inkOverflow(r, g, b, opts) {
  const o = normalize(opts);
  const cmyk = rgbToCmyk(r, g, b, o.gcr);
  const total = (cmyk[0] + cmyk[1] + cmyk[2] + cmyk[3]) * 100;
  if (total <= 0) return 0;
  return limitInk(cmyk, o.inkLimit).over / total;
}

/**
 * 纸上的明暗：油墨密度 + 网点扩大。
 * floor 是「纸吸饱墨能到多黑」——屏幕能给 0，纸上只能到十几级，压不到底画面就发灰。
 * 网点扩大把中间调往下拽一档（0 与 255 两端不动），这就是印出来总比屏幕上「厚」的原因。
 */
function printTone(v, gain, paper) {
  const p = clamp(paper, 0, 100) / 100;
  const floor = 9 + p * 9;
  const white = 252 - p * 6;
  const g = clamp(gain, 0, 100) / 100;
  const t = clamp(v, 0, 255) / 255;
  const mid = t * (1 - g * 0.55 * (1 - t));
  return floor + (white - floor) * mid;
}

/**
 * 打样。
 * @param {Uint8ClampedArray} data RGBA
 * @param {number} width
 * @param {number} height
 * @param {object} opts
 * @returns {{touched:number, over:number, marked:number}} over 超油墨的点数，marked 被标出来的点数
 */
export function softProof(data, width, height, opts) {
  const o = normalize(opts);
  const w = Math.max(0, Math.floor(width));
  const h = Math.max(0, Math.floor(height));
  if (!data || w < 1 || h < 1 || o.amount <= 0.5) return { touched: 0, over: 0, marked: 0 };

  const k = o.amount / 100;
  const tint = tintOf(o.paper);
  const mark = o.mark / 100;
  let touched = 0;
  let over = 0;
  let marked = 0;

  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] === 0) continue;
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];

    const cmyk = rgbToCmyk(r, g, b, o.gcr);
    const limited = limitInk(cmyk, o.inkLimit);
    const total = (cmyk[0] + cmyk[1] + cmyk[2] + cmyk[3]) * 100;
    const ratio = limited.over > 0 && total > 0 ? limited.over / total : 0;
    if (ratio > 0.02) over += 1;

    const back = cmykToRgb(limited.cmyk[0], limited.cmyk[1], limited.cmyk[2], limited.cmyk[3]);
    let nr = printTone(back[0], o.gain, o.paper) + tint[0];
    let ng = printTone(back[1], o.gain, o.paper) + tint[1];
    let nb = printTone(back[2], o.gain, o.paper) + tint[2];

    // 超限处刷洋红标记（印刷校样的惯用做法），标记强度由 mark 控制
    if (mark > 0 && ratio > 0.02) {
      marked += 1;
      const t = Math.min(1, ratio * 12) * mark;
      nr += (228 - nr) * t;
      ng += (30 - ng) * t;
      nb += (198 - nb) * t;
    }

    const rn = clamp(Math.round(r + (nr - r) * k), 0, 255);
    const gn = clamp(Math.round(g + (ng - g) * k), 0, 255);
    const bn = clamp(Math.round(b + (nb - b) * k), 0, 255);
    if (rn !== r || gn !== g || bn !== b) touched += 1;
    data[i] = rn;
    data[i + 1] = gn;
    data[i + 2] = bn;
  }

  return { touched, over, marked };
}
