// 出血与裁切标记：把一张图整理成「能交给印厂」的文件。
//
// 屏幕上的图是「像素到像素」，纸上的图是「毫米 + 刀线」。差的是三件事：
// 1. 出血。裁刀不会正好落在你画的边界上，机器总会偏零点几毫米。画面必须比成品多出一圈，
//    多出来的那圈叫出血 —— 裁歪了也只裁到出血里，不会露出一条白边。所以出血不是「加个边框」，
//    它要把边缘那一列 / 那一行的颜色往外拉出去，让画面在成品线之外继续存在。
// 2. 裁切标记。告诉刀「往这儿切」的八条短线，写在成品框四个角的外面，并且跟成品框留一道缝 ——
//    线要是压在画面上，裁完之后那条线就留在成品里了。
// 3. 规矩线与色标。四色套印要对齐，靠的是四边中点那四个十字规矩线；色标是一排标准色块，
//    印出来先看它，就知道这一版偏没偏色、墨量够不够。
//
// 三件事都只改「成品框之外的空白」，成品区一个像素都不动，所以它排在所有效果之后。

export const DEFAULT = {
  bleed: 0, // 出血，毫米
  dpi: 300, // 冲印 / 印刷分辨率
  marks: 0, // 裁切标记
  reg: 0, // 规矩线
  bar: 0, // 色标
  markLen: 5, // 标记线长，毫米
  markGap: 2, // 标记线离成品框的距离，毫米
  back: "#ffffff",
  ink: "#101010",
};

/** 面板一打开就是这个：3mm 出血 + 裁切标记 + 规矩线 + 色标，是印厂最常要的那一套 */
export const STANDARD = { ...DEFAULT, bleed: 3, marks: 1, reg: 1, bar: 1 };

export const DPIS = [
  [150, "150"],
  [300, "300"],
  [600, "600"],
];

export const MAX_BLEED = 15; // mm，再大就不是裁切余量了
export const MIN_MARK = 2; // mm
export const MAX_MARK = 12; // mm
export const MAX_GAP = 10; // mm

/** 色标：青品黄黑四色 + 红绿蓝三原色 + 纸白，印出来一眼能看出偏色 */
export const BAR = ["#00e5ff", "#ff00d4", "#ffe600", "#101010", "#ff2d2d", "#26d926", "#2d5bff", "#ffffff"];

const MM_PER_INCH = 25.4;

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function num(v, fallback) {
  if (v === null || v === undefined || v === "") return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function flag(v) {
  return num(v, 0) ? 1 : 0;
}

function pick(a, b) {
  return typeof a === "string" && a ? a : b;
}

/** 一毫米是多少像素。所有尺寸都存毫米，只在这一处换成像素 —— 换 DPI 时整张图的规矩跟着变 */
export function pxPerMm(dpi) {
  return clamp(num(dpi, DEFAULT.dpi), 72, 1200) / MM_PER_INCH;
}

export function normalize(opts = {}) {
  const o = opts ?? {};
  return {
    bleed: clamp(num(o.bleed, DEFAULT.bleed), 0, MAX_BLEED),
    dpi: clamp(num(o.dpi, DEFAULT.dpi), 72, 1200),
    marks: flag(o.marks),
    reg: flag(o.reg),
    bar: flag(o.bar),
    markLen: clamp(num(o.markLen, DEFAULT.markLen), MIN_MARK, MAX_MARK),
    markGap: clamp(num(o.markGap, DEFAULT.markGap), 0, MAX_GAP),
    back: pick(o.back, DEFAULT.back),
    ink: pick(o.ink, DEFAULT.ink),
  };
}

/** 什么都不加时输出跟原图一样大，此时这个面板没有任何意义 */
export function isIdentity(opts = {}) {
  const o = normalize(opts);
  return o.bleed === 0 && !o.marks && !o.reg && !o.bar;
}

/**
 * 算输出尺寸与成品框的位置。成品框（trim）永远在画布正中（横向），
 * 往外依次是出血、缝、标记线 —— 这个顺序不能换：标记线压在出血上就等于压在画面上。
 * 色标单独占下方一条带，所以下边距比另外三边多一条带的高度。
 */
export function prepressSize(width, height, opts = {}) {
  const o = normalize(opts);
  const k = pxPerMm(o.dpi);
  const bleed = Math.round(o.bleed * k);
  const markLen = Math.round(o.markLen * k);
  const markGap = Math.round(o.markGap * k);
  // 关掉标记线与规矩线就不必给它们留位置
  const room = o.marks || o.reg ? markLen + markGap : 0;
  // 色标压在标记带下面，自己一条，绝不跟裁切线和规矩线抢地方
  const barBand = o.bar ? markLen + markGap : 0;
  const padX = bleed + room;
  const padTop = bleed + room;
  const padBottom = bleed + room + barBand;
  const w = Math.max(1, Math.round(width));
  const h = Math.max(1, Math.round(height));
  return {
    width: w + padX * 2,
    height: h + padTop + padBottom,
    trim: { x: padX, y: padTop, w, h },
    bleed,
    padX,
    padTop,
    padBottom,
    barBand,
    markLen,
    markGap,
  };
}

function line(ctx, x0, y0, x1, y1) {
  ctx.beginPath();
  ctx.moveTo(x0, y0);
  ctx.lineTo(x1, y1);
  ctx.stroke();
}

/**
 * 把画面画进出血区。四条边是把边缘那一列 / 那一行拉出去（不是镜像、不是补白），
 * 四个角用一个像素铺满 —— 拉出去的颜色必须跟紧邻的画面接得上，否则裁完会看见一道色差。
 */
function paintBleed(ctx, source, sw, sh, t, b) {
  if (!b) {
    ctx.drawImage(source, 0, 0, sw, sh, t.x, t.y, t.w, t.h);
    return;
  }
  const bx = t.x - b;
  const by = t.y - b;
  const right = t.x + t.w;
  const bottom = t.y + t.h;
  ctx.drawImage(source, 0, 0, sw, sh, t.x, t.y, t.w, t.h);
  ctx.drawImage(source, 0, 0, 1, sh, bx, t.y, b, t.h); // 左
  ctx.drawImage(source, sw - 1, 0, 1, sh, right, t.y, b, t.h); // 右
  ctx.drawImage(source, 0, 0, sw, 1, t.x, by, t.w, b); // 上
  ctx.drawImage(source, 0, sh - 1, sw, 1, t.x, bottom, t.w, b); // 下
  ctx.drawImage(source, 0, 0, 1, 1, bx, by, b, b);
  ctx.drawImage(source, sw - 1, 0, 1, 1, right, by, b, b);
  ctx.drawImage(source, 0, sh - 1, 1, 1, bx, bottom, b, b);
  ctx.drawImage(source, sw - 1, sh - 1, 1, 1, right, bottom, b, b);
}

/** 八条裁切标记：每个角两条，一条横一条竖，都不许碰到成品框 */
function paintMarks(ctx, g) {
  const { trim: t, markLen: L, markGap: gap } = g;
  const x0 = t.x;
  const x1 = t.x + t.w;
  const y0 = t.y;
  const y1 = t.y + t.h;
  line(ctx, x0 - gap - L, y0, x0 - gap, y0);
  line(ctx, x0, y0 - gap - L, x0, y0 - gap);
  line(ctx, x1 + gap, y0, x1 + gap + L, y0);
  line(ctx, x1, y0 - gap - L, x1, y0 - gap);
  line(ctx, x0 - gap - L, y1, x0 - gap, y1);
  line(ctx, x0, y1 + gap, x0, y1 + gap + L);
  line(ctx, x1 + gap, y1, x1 + gap + L, y1);
  line(ctx, x1, y1 + gap, x1, y1 + gap + L);
  return 8;
}

/** 四条边中点各一个十字规矩线，套印对不齐时靠它看偏移量 */
function paintReg(ctx, g) {
  const { trim: t, bleed: b, markLen: L, markGap: gap } = g;
  const r = Math.max(1, L * 0.28);
  const arm = L * 0.62;
  const cx0 = t.x - b - gap - L / 2;
  const cx1 = t.x + t.w + b + gap + L / 2;
  const cy0 = t.y - b - gap - L / 2;
  const cy1 = t.y + t.h + b + gap + L / 2;
  const midX = t.x + t.w / 2;
  const midY = t.y + t.h / 2;
  for (const [x, y] of [
    [cx0, midY],
    [cx1, midY],
    [midX, cy0],
    [midX, cy1],
  ]) {
    line(ctx, x - arm, y, x + arm, y);
    line(ctx, x, y - arm, x, y + arm);
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.stroke();
  }
  return 4;
}

/** 色标：一排方色块，占下方专属那一条带，左右居中 */
function paintBar(ctx, g) {
  const { trim: t, bleed: b, markGap: gap, barBand, width } = g;
  if (barBand <= 0) return 0;
  const top = t.y + t.h + b + gap + Math.round(barBand * 0.12);
  const avail = Math.min(barBand - Math.round(barBand * 0.24), width - 2 * gap);
  const size = Math.max(2, Math.floor(avail / BAR.length));
  const total = size * BAR.length;
  const startX = Math.round((width - total) / 2);
  for (let i = 0; i < BAR.length; i++) {
    ctx.fillStyle = BAR[i];
    ctx.fillRect(startX + i * size, top, size, size);
  }
  return BAR.length;
}

/**
 * 画整张印前文件。返回几何量，面板可以直接拿去显示。
 * `ctx` 上的变换由调用方决定 —— 预览时可以先把坐标乘以缩放比，几何量不用改。
 */
export function paintPrepress(ctx, source, sw, sh, opts = {}) {
  const o = normalize(opts);
  const g = prepressSize(sw, sh, o);

  ctx.save?.();
  ctx.globalAlpha = 1;
  ctx.fillStyle = o.back;
  ctx.fillRect(0, 0, g.width, g.height);

  paintBleed(ctx, source, sw, sh, g.trim, g.bleed);

  ctx.strokeStyle = o.ink;
  ctx.lineWidth = Math.max(1, Math.round(g.markLen * 0.12));
  let marks = 0;
  let cross = 0;
  let swatch = 0;
  if (o.marks) marks = paintMarks(ctx, g);
  if (o.reg) cross = paintReg(ctx, g);
  if (o.bar) swatch = paintBar(ctx, g);
  ctx.restore?.();

  return { ...g, marks, cross, swatch, dpi: o.dpi };
}
