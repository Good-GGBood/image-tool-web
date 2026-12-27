/**
 * 字中画：把画面裁成文字的形状。
 *
 * 和「标题卡」不是一回事：那边字是压在照片上的一层，看得见字也看得见照片；
 * 这里照片只在笔画里，笔画外面要么是纯色、要么是被压暗的原图。
 * 和「文字水印」更不是一回事：水印是给画面盖一个记号，这里是让字本身变成画面。
 * 和「形状裁切」的区别是那个按矩形/椭圆/星形裁，形状是固定的几个；
 * 这里的形状就是这行字。
 *
 * 三条判据：
 * ① **文字是形状，不是图层** —— 笔画里是照片原来的像素，不缩放不重采样，
 *    所以字的每一笔都带着画面那个位置的细节（把人脸放进「山」的三竖里）。
 * ② **字距要能调，而且必须逐字画** —— 海报体的大字距不是排版间距，
 *    是把每个字当图形摆开。逐字 `fillText` 会丢掉西文的字偶距，
 *    但这一页要的就是大字的图形感，不是正文排版。
 * ③ **字外怎么处理是三个不同的活** —— 纯色（最像海报）、原图压暗（还看得见背景）、
 *    透明（导出 PNG 再叠到别的地方）。不用 `ctx.filter` 模糊：Safari 不支持，
 *    预览和导出会不一样。
 *
 * 这个文件不碰 DOM：画布由调用方用 `makeCanvas`/`ctx2d` 递进来（同 `doubleexposure.js`），
 * 所以 Node 里可以用一个只记录调用序列的假 ctx 测。
 */

import { ALIGNS, MAX_WIDTH, MIN_WIDTH, tokens, wrapLines, fontSpec } from "./typeset.js";

export { ALIGNS, MIN_WIDTH, MAX_WIDTH };

export const OUTSIDES = [
  ["solid", "纯色"],
  ["dim", "原图压暗"],
  ["clear", "透明"],
];

export const DEFAULT = {
  text: "字中画",
  size: 0.22,
  weight: 900,
  tracking: 0.04,
  lineGap: 1.12,
  align: "center",
  x: 0.5,
  y: 0.5,
  width: 0.92,
  outside: "solid",
  color: "#0d1014",
  dim: 62,
  stroke: 0,
  strokeColor: "#f7f3ea",
  zoom: 1,
};

export const MIN_SIZE = 0.04;
export const MAX_SIZE = 0.42;
export const MIN_TRACKING = -0.06;
export const MAX_TRACKING = 0.6;
export const MIN_LINE_GAP = 0.8;
export const MAX_LINE_GAP = 2.4;
export const MIN_DIM = 0;
export const MAX_DIM = 92;
export const MIN_STROKE = 0;
export const MAX_STROKE = 100;
export const MIN_ZOOM = 1;
export const MAX_ZOOM = 3;
export const MAX_LINES = 6;

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function num(v, fallback) {
  if (v === null || v === undefined || v === "") return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function pick(value, keys, fallback) {
  return keys.indexOf(value) >= 0 ? value : fallback;
}

export function normalize(opts) {
  const o = opts ?? {};
  const size = clamp(num(o.size, DEFAULT.size), MIN_SIZE, MAX_SIZE);
  return {
    text: typeof o.text === "string" ? o.text.slice(0, 400) : DEFAULT.text,
    size,
    weight: Math.round(clamp(num(o.weight, DEFAULT.weight), 100, 900) / 100) * 100,
    tracking: clamp(num(o.tracking, DEFAULT.tracking), MIN_TRACKING, MAX_TRACKING),
    lineGap: clamp(num(o.lineGap, DEFAULT.lineGap), MIN_LINE_GAP, MAX_LINE_GAP),
    align: pick(o.align, ["left", "center", "right"], DEFAULT.align),
    x: clamp(num(o.x, DEFAULT.x), 0, 1),
    y: clamp(num(o.y, DEFAULT.y), 0, 1),
    width: clamp(num(o.width, DEFAULT.width), MIN_WIDTH, MAX_WIDTH),
    outside: pick(o.outside, ["solid", "dim", "clear"], DEFAULT.outside),
    color: typeof o.color === "string" && o.color ? o.color : DEFAULT.color,
    dim: clamp(num(o.dim, DEFAULT.dim), MIN_DIM, MAX_DIM),
    stroke: clamp(num(o.stroke, DEFAULT.stroke), MIN_STROKE, MAX_STROKE),
    strokeColor:
      typeof o.strokeColor === "string" && o.strokeColor ? o.strokeColor : DEFAULT.strokeColor,
    zoom: clamp(num(o.zoom, DEFAULT.zoom), MIN_ZOOM, MAX_ZOOM),
  };
}

/** 没填字就什么都不用画 —— 这是唯一的一个「等于没开」的判据 */
export function isIdentity(opts) {
  return normalize(opts).text.trim().length === 0;
}

export function slugOf(text) {
  return String(text).replace(/\s+/g, "");
}

/**
 * 把一行切成「逐字画」用的原子。汉字本来就是一个原子；西文一段会被拆成一个个字母，
 * 因为大字的图形感比字偶距重要（见文件头第 ② 条）。
 */
function glyphsOf(line) {
  const out = [];
  for (const atom of tokens(line)) {
    if (/^\s+$/.test(atom)) {
      out.push(" ");
      continue;
    }
    for (const ch of atom) out.push(ch);
  }
  return out;
}

/** 这一行带上字距之后有多宽（末字后面不加字距） */
function lineWidthOf(ctx, glyphs, px, trackingPx) {
  let total = 0;
  for (const g of glyphs) {
    total += ctx.measureText(g).width + trackingPx;
    if (g === " ") total += trackingPx;
  }
  return Math.max(0, total - trackingPx);
}

/**
 * 算好每一行画在哪。`ctx` 必须已经能 measureText。
 * @returns {null | {rows, px, lineHeight, blockTop, blockHeight, trackingPx}}
 */
export function layoutMask(ctx, opts, width, height) {
  const o = normalize(opts);
  const value = o.text.replace(/\r/g, "");
  if (!value.trim()) return null;
  const px = Math.max(8, Math.round(Math.min(width, height) * o.size));
  const maxWidth = Math.max(px, o.width * width);
  ctx.font = fontSpec(px, o.weight);
  const lines = wrapLines(ctx, value, maxWidth).slice(0, MAX_LINES);
  if (!lines.length) return null;
  const trackingPx = px * o.tracking;
  const rows = lines.map((text) => {
    const glyphs = glyphsOf(text);
    return { text, glyphs, width: lineWidthOf(ctx, glyphs, px, trackingPx) };
  });
  const lineHeight = px * o.lineGap;
  const blockHeight = lineHeight * rows.length;
  const blockTop = o.y * height - blockHeight / 2;
  return { rows, px, lineHeight, blockTop, blockHeight, trackingPx, maxWidth };
}

/** 把算好的每一行真的画上去（不填不描，只管字符位置） */
function paintRows(ctx, plan, o, width, height, mode) {
  const { rows, px, lineHeight, blockTop, trackingPx } = plan;
  const left = o.x * width - plan.maxWidth / 2;
  // 画的这一笔也得先把字号换上去：measureText 和 fillText 读的都是 ctx.font，
  // 漏掉这句，量出来是 62 号、画出来还是默认 10 号。
  ctx.font = fontSpec(px, o.weight);
  ctx.textBaseline = "middle";
  rows.forEach((row, i) => {
    const y = blockTop + lineHeight * (i + 0.5);
    let x;
    if (o.align === "left") x = left;
    else if (o.align === "right") x = left + plan.maxWidth - row.width;
    else x = left + (plan.maxWidth - row.width) / 2;
    for (const g of row.glyphs) {
      if (mode === "stroke") ctx.strokeText(g, x, y);
      else ctx.fillText(g, x, y);
      x += ctx.measureText(g).width + trackingPx;
      if (g === " ") x += trackingPx;
    }
  });
  return { px, lines: rows.length };
}

/**
 * 画一张字中画。
 * @param {{makeCanvas: Function, ctx2d: Function}} env 画布工厂（浏览器传 encode.js 里那两个）
 * @param {CanvasImageSource} source 原图
 * @param {number} width 输出宽
 * @param {number} height 输出高
 * @param {object} opts
 * @returns {null | {canvas, lines, px, inside}} 没填字时返回 null
 */
export function paintTextMask(env, source, width, height, opts) {
  const o = normalize(opts);
  if (!o.text.trim()) return null;
  const w = Math.max(1, Math.round(width));
  const h = Math.max(1, Math.round(height));

  // 量的和画的必须是同一套字号与字体，所以先在临时画布上量好行。
  const probe = env.ctx2d(env.makeCanvas(1, 1));
  const plan = layoutMask(probe, o, w, h);
  if (!plan) return null;

  // ① 文字当蒙版：白字画在透明底上。
  const maskCanvas = env.makeCanvas(w, h);
  const mctx = env.ctx2d(maskCanvas);
  mctx.fillStyle = "#ffffff";
  mctx.strokeStyle = "#ffffff";
  mctx.lineWidth = 0;
  paintRows(mctx, plan, o, w, h, "fill");

  // ② 照片裁进笔画里：画完照片再按蒙版留下有字的地方。
  const insideCanvas = env.makeCanvas(w, h);
  const ictx = env.ctx2d(insideCanvas);
  const z = o.zoom;
  const dw = w * z;
  const dh = h * z;
  ictx.drawImage(source, (w - dw) / 2, (h - dh) / 2, dw, dh);
  ictx.globalCompositeOperation = "destination-in";
  ictx.drawImage(maskCanvas, 0, 0);

  // ③ 合到输出上：先铺字外那一层，再把笔画里的照片盖上去。
  const canvas = env.makeCanvas(w, h);
  const ctx = env.ctx2d(canvas);
  if (o.outside === "solid") {
    ctx.fillStyle = o.color;
    ctx.fillRect(0, 0, w, h);
  } else if (o.outside === "dim") {
    ctx.drawImage(source, 0, 0, w, h);
    ctx.fillStyle = `rgba(8, 10, 14, ${(o.dim / 100).toFixed(3)})`;
    ctx.fillRect(0, 0, w, h);
  }
  ctx.drawImage(insideCanvas, 0, 0);

  // ④ 描边压在笔画外沿：深色底上不描边的话，字和背景糊成一片。
  const strokePx = (o.stroke / 100) * plan.px * 0.14;
  if (strokePx > 0.15) {
    ctx.strokeStyle = o.strokeColor;
    ctx.lineWidth = strokePx;
    paintRows(ctx, plan, o, w, h, "stroke");
  }
  return { canvas, lines: plan.rows.length, px: plan.px, inside: "destination-in" };
}
