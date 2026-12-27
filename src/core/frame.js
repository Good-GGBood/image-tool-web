// 圆角卡片：给截图补圆角、内边距、阴影和渐变底，出来是一张能直接发出去的图。
// 零 DOM，只吃 canvas。与 fill.js 的分工：那边换长宽比不改画面，这里不改比例只改外观。

export const BACKS = [
  ["none", "透明"],
  ["color", "纯色"],
  ["gradient", "渐变"],
];

export const DEFAULT = {
  radius: 4, // 圆角，相对短边的百分比
  pad: 7, // 内边距，相对短边的百分比
  back: "gradient",
  color: "#101319",
  from: "#1f6feb",
  to: "#8b5cf6",
  shadow: 30, // 阴影模糊半径，像素（会跟着预览缩放）
  stroke: 0, // 描边宽度，像素
  strokeColor: "#ffffff",
};

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, Number(v) || 0));

function geom(width, height, opts) {
  const o = { ...DEFAULT, ...opts };
  const base = Math.min(width, height);
  const pad = Math.round((base * clamp(o.pad, 0, 25)) / 100);
  const radius = Math.round((base * clamp(o.radius, 0, 50)) / 100);
  return { pad, radius };
}

/** 输出尺寸 = 原图 + 两侧边距。边距为 0 时与原图同尺寸。 */
export function framedSize(width, height, opts = {}) {
  const { pad } = geom(width, height, opts);
  return { width: width + pad * 2, height: height + pad * 2, pad };
}

function roundRectPath(ctx, x, y, w, h, r) {
  const rr = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  if (rr <= 0) {
    ctx.rect(x, y, w, h);
    return;
  }
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + rr, rr);
  ctx.arcTo(x + w, y + h, x + w - rr, y + h, rr);
  ctx.arcTo(x, y + h, x, y + h - rr, rr);
  ctx.arcTo(x, y, x + rr, y, rr);
  ctx.closePath();
}

function paintBack(ctx, outW, outH, o) {
  if (o.back === "none") return;
  if (o.back === "color") {
    ctx.fillStyle = o.color;
    ctx.fillRect(0, 0, outW, outH);
    return;
  }
  const g = ctx.createLinearGradient(0, 0, outW, outH);
  g.addColorStop(0, o.from);
  g.addColorStop(1, o.to);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, outW, outH);
}

/**
 * 画一张卡片。几何量按 outW 与"原图+边距"的比值缩放，
 * 所以预览时传缩小过的 outW 也能得到一致的外观。
 */
export function paintFrame(ctx, source, sw, sh, outW, outH, opts = {}) {
  const o = { ...DEFAULT, ...opts };
  const { pad, radius } = geom(sw, sh, opts);
  const k = outW / (sw + pad * 2);

  const inset = pad * k;
  const r = radius * k;
  const x = inset;
  const y = inset;
  const w = outW - inset * 2;
  const h = outH - inset * 2;

  paintBack(ctx, outW, outH, o);

  // 阴影只能落在边距里 —— 边距为 0 时没有空间，直接不画
  const blur = clamp(o.shadow, 0, 80) * k;
  if (blur > 0 && inset > 0) {
    ctx.save();
    ctx.shadowColor = "rgba(0,0,0,.38)";
    ctx.shadowBlur = blur;
    ctx.shadowOffsetY = blur * 0.35;
    ctx.fillStyle = "#000";
    roundRectPath(ctx, x, y, w, h, r);
    ctx.fill();
    ctx.restore();
  }

  ctx.save();
  roundRectPath(ctx, x, y, w, h, r);
  ctx.clip();
  ctx.drawImage(source, x, y, w, h);
  ctx.restore();

  const stroke = clamp(o.stroke, 0, 12) * k;
  if (stroke > 0) {
    ctx.strokeStyle = o.strokeColor;
    ctx.lineWidth = stroke;
    // 描边压在内侧，不然会溢到背景上
    roundRectPath(ctx, x + stroke / 2, y + stroke / 2, w - stroke, h - stroke, Math.max(0, r - stroke / 2));
    ctx.stroke();
  }
}
