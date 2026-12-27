// 标注：在图上圈重点、拉箭头、打序号。
//
// 和"水印"不是一回事：水印是平铺的版权标记，标注是**指着某处说这里**。
// 所以标注必须画在所有东西最上面（连水印之上）—— 它是最后加上去的那层。
//
// 存的是归一化坐标（0–1 相对画布宽高），不是像素：预览按屏宽缩、导出按全分辨率，
// 一套坐标两边都对得上。线宽也按短边存比例，横图竖图的粗细观感才一致。

export const DEFAULT = { items: [] };

/** 一页放太多就成糊了，超了丢最早的 */
export const MAX_ITEMS = 60;

export const TYPES = [
  ["arrow", "箭头"],
  ["rect", "方框"],
  ["ellipse", "圆圈"],
  ["badge", "序号"],
];

export const COLORS = ["#ff3b30", "#ffcc00", "#34c759", "#0a84ff", "#ffffff", "#000000"];

export const DEFAULT_ITEM = {
  type: "arrow",
  x0: 0.3,
  y0: 0.3,
  x1: 0.7,
  y1: 0.7,
  color: "#ff3b30",
  width: 0.006,
  opacity: 1,
  fill: false,
  label: 1,
};

const MIN_WIDTH = 0.001;
const MAX_WIDTH = 0.08;

function num(v, fallback) {
  if (v === null || v === undefined || v === "") return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

/**
 * 夹一条标注。未知类型退回箭头，坏数值退回默认。
 * @param {object} item
 * @returns {object|null}
 */
export function clampItem(item) {
  if (!item || typeof item !== "object") return null;
  const d = DEFAULT_ITEM;
  const type = TYPES.some(([k]) => k === item.type) ? item.type : d.type;
  const color = typeof item.color === "string" && item.color ? item.color : d.color;
  return {
    type,
    // 允许刷到画外一点：箭头常常从画面外面指进来
    x0: clamp(num(item.x0, d.x0), -0.5, 1.5),
    y0: clamp(num(item.y0, d.y0), -0.5, 1.5),
    x1: clamp(num(item.x1, d.x1), -0.5, 1.5),
    y1: clamp(num(item.y1, d.y1), -0.5, 1.5),
    color,
    width: clamp(num(item.width, d.width), MIN_WIDTH, MAX_WIDTH),
    opacity: clamp(num(item.opacity, d.opacity), 0, 1),
    fill: Boolean(item.fill),
    label: Math.max(1, Math.round(num(item.label, d.label))),
  };
}

/**
 * 整理一份标注状态：丢坏项、顺序保留、超出上限只留最新的。
 * @param {object} ann
 * @returns {{items: object[]}}
 */
export function normalize(ann) {
  const list = Array.isArray(ann?.items) ? ann.items : [];
  const items = [];
  for (const raw of list) {
    const it = clampItem(raw);
    if (it) items.push(it);
  }
  // 上限按"最新"算：新画的在后面，丢前面的
  return { items: items.length > MAX_ITEMS ? items.slice(items.length - MAX_ITEMS) : items };
}

/** 一条标注都没画就是"不动" */
export function isIdentity(ann) {
  return !ann || !Array.isArray(ann.items) || ann.items.length === 0;
}

/**
 * 标注占的框（像素，已排序）。
 * @param {object} item
 * @param {number} width
 * @param {number} height
 */
export function itemBox(item, width, height) {
  const x0 = Math.min(item.x0, item.x1) * width;
  const y0 = Math.min(item.y0, item.y1) * height;
  const x1 = Math.max(item.x0, item.x1) * width;
  const y1 = Math.max(item.y0, item.y1) * height;
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

/** 线宽像素值：按短边算，所以横图竖图一样粗 */
export function lineWidthFor(item, width, height) {
  return Math.max(1, item.width * Math.min(width, height));
}

const hexLuma = (hex) => {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex);
  if (!m) return 0.5;
  const n = parseInt(m[1], 16);
  return ((n >> 16) & 255) * 0.299 + ((n >> 8) & 255) * 0.587 + (n & 255) * 0.114;
};

function drawArrow(ctx, ax, ay, bx, by, lw, short) {
  const dx = bx - ax;
  const dy = by - ay;
  const len = Math.hypot(dx, dy);
  if (len < 1e-6) return;
  const ux = dx / len;
  const uy = dy / len;
  // 箭头长度跟着线宽走，但不小于短边的 1.6%：太短看不见，太长会把整条杆吃光
  const head = Math.max(lw * 3.4, short * 0.016);
  const h = Math.min(head, len * 0.7);
  // 杆子收在箭头底下，不然尖端会有一条线穿出来
  const sx = bx - ux * h;
  const sy = by - uy * h;
  ctx.beginPath();
  ctx.moveTo(ax, ay);
  ctx.lineTo(sx, sy);
  ctx.stroke();
  // 张角一半约 24°
  const c = Math.cos(0.42);
  const s = Math.sin(0.42);
  ctx.beginPath();
  ctx.moveTo(bx, by);
  ctx.lineTo(bx - (ux * c - uy * s) * h, by - (uy * c + ux * s) * h);
  ctx.lineTo(bx - (ux * c + uy * s) * h, by - (uy * c - ux * s) * h);
  ctx.closePath();
  ctx.fill();
}

function drawBadge(ctx, bx, by, r, label, color) {
  ctx.beginPath();
  ctx.arc(bx, by, r, 0, Math.PI * 2);
  ctx.fill();
  // 白底配深字，深底配白字：白圆上写白字等于没写
  const ink = hexLuma(color) > 168 ? "#111111" : "#ffffff";
  ctx.fillStyle = ink;
  ctx.font = `700 ${Math.max(9, r * 1.15)}px system-ui, -apple-system, "Segoe UI", "Noto Sans SC", sans-serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(String(label), bx, by);
  ctx.fillStyle = color;
}

/**
 * 把标注画到画布上（浏览器与离屏画布都能用）。
 * @param {CanvasRenderingContext2D} ctx
 * @param {object[]} items
 * @param {number} width
 * @param {number} height
 * @returns {number} 画了几条
 */
export function drawAnnotations(ctx, items, width, height) {
  if (!Array.isArray(items) || !items.length) return 0;
  const short = Math.min(width, height);
  let drawn = 0;
  for (const raw of items) {
    const it = clampItem(raw);
    if (!it) continue;
    const ax = it.x0 * width;
    const ay = it.y0 * height;
    const bx = it.x1 * width;
    const by = it.y1 * height;
    const lw = lineWidthFor(it, width, height);
    ctx.save();
    ctx.globalAlpha = it.opacity;
    ctx.strokeStyle = it.color;
    ctx.fillStyle = it.color;
    ctx.lineWidth = lw;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    if (it.type === "arrow") {
      drawArrow(ctx, ax, ay, bx, by, lw, short);
    } else if (it.type === "badge") {
      // 序号落在终点，半径按线宽的倍数与短边取大：小图上也能看清
      drawBadge(ctx, bx, by, Math.max(lw * 2.1, short * 0.026), it.label, it.color);
    } else {
      const box = itemBox(it, width, height);
      if (it.type === "rect") {
        ctx.beginPath();
        ctx.rect(box.x, box.y, box.w, box.h);
      } else {
        ctx.beginPath();
        ctx.ellipse(box.x + box.w / 2, box.y + box.h / 2, Math.max(0.5, box.w / 2), Math.max(0.5, box.h / 2), 0, 0, Math.PI * 2);
      }
      if (it.fill) ctx.fill();
      else ctx.stroke();
    }
    ctx.restore();
    drawn += 1;
  }
  return drawn;
}
