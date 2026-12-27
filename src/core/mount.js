/**
 * 装裱：把一张照片放进一个带样式的框里。
 *
 * 和「圆角卡片」不是一回事：那边是均匀一圈内边距加圆角，四边永远一样宽；
 * 这里每一边可以各宽各的 —— 拍立得的下边要宽出好几倍，那是留给写字的；
 * 而且框本身有样式：卡纸的斜面、胶片片基的齿孔、压在内侧的一圈衬线。
 * 和「出血与裁切」也不是一回事：那边是为上机印刷对刀，这边只是为了看图。
 */

export const MOUNTS = [
  ["plain", "均匀留白"],
  ["polaroid", "拍立得"],
  ["mat", "卡纸画框"],
  ["film", "胶片片基"],
];

export const DEFAULT = {
  style: "polaroid",
  size: 5,
  fat: 2.4,
  color: "#f6f3ec",
  line: 0,
  lineColor: "#20242c",
  depth: 30,
};

export const MIN_SIZE = 0;
export const MAX_SIZE = 14;
export const MIN_FAT = 1;
export const MAX_FAT = 4;
export const MIN_LINE = 0;
export const MAX_LINE = 3;
export const MIN_DEPTH = 0;
export const MAX_DEPTH = 100;

/** 片基是黑的，不给改 —— 米白色的「胶片」是假的 */
export const FILM_BASE = "#12151b";
export const FILM_HOLE = "#f2eee4";

function clamp(v, lo, hi) {
  return Math.min(hi, Math.max(lo, v));
}

function num(v, fallback) {
  if (v === null || v === undefined || v === "") return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function round1(v) {
  return Math.round(v * 10) / 10;
}

export function normalize(opts) {
  const src = opts && typeof opts === "object" ? opts : {};
  const style = MOUNTS.some(([key]) => key === src.style) ? src.style : DEFAULT.style;
  return {
    style,
    size: round1(clamp(num(src.size, DEFAULT.size), MIN_SIZE, MAX_SIZE)),
    fat: Math.round(clamp(num(src.fat, DEFAULT.fat), MIN_FAT, MAX_FAT) * 100) / 100,
    color: typeof src.color === "string" && src.color ? src.color : DEFAULT.color,
    line: Math.round(clamp(num(src.line, DEFAULT.line), MIN_LINE, MAX_LINE) * 100) / 100,
    lineColor: typeof src.lineColor === "string" && src.lineColor ? src.lineColor : DEFAULT.lineColor,
    depth: Math.round(clamp(num(src.depth, DEFAULT.depth), MIN_DEPTH, MAX_DEPTH)),
  };
}

/**
 * 四边各留多少，输出多大。
 *
 * 留白按**短边**的比例算，不是按宽也不算面积：同一组参数在 3:2 与 2:3
 * 上看到的框一样厚，换一张图不用重调。下边再乘 fat —— 拍立得就是靠这个。
 */
export function geomOf(width, height, opts) {
  const o = normalize(opts);
  const base = Math.min(width, height);
  const side = Math.round((base * o.size) / 100);
  const bottomPad = Math.round(side * o.fat);
  const line = Math.round((base * o.line) / 100);
  return {
    style: o.style,
    side,
    bottomPad,
    line,
    depth: o.depth,
    width: width + side * 2,
    height: height + side + bottomPad,
    box: { x: side, y: side, w: width, h: height },
  };
}

export function mountSize(width, height, opts) {
  const g = geomOf(width, height, opts);
  return { width: g.width, height: g.height };
}

/** 留白都是 0 就没装裱 —— 拍立得的下边也是 size 乘出来的，size 0 时一起归零 */
export function isIdentity(opts) {
  return geomOf(1000, 1000, opts).side <= 0;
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

/**
 * 卡纸斜面：开孔四周往里的一圈渐变。
 * 真实的卡纸是 45° 切出来的，切口的纸芯比表面白一点、还带一道暗边；
 * 这里只用「贴着开孔最暗、往外渐隐」来暗示那道切口，不做两个颜色的纸芯。
 */
function paintBevel(ctx, x, y, w, h, bevel, alpha) {
  const dark = `rgba(0,0,0,${alpha.toFixed(3)})`;
  const clear = "rgba(0,0,0,0)";
  const strips = [
    [x - bevel, y - bevel, bevel, h + bevel * 2, x, y, x - bevel, y],
    [x + w, y - bevel, bevel, h + bevel * 2, x + w, y, x + w + bevel, y],
    [x, y - bevel, w, bevel, x, y, x, y - bevel],
    [x, y + h, w, bevel, x, y + h, x, y + h + bevel],
  ];
  for (const [sx, sy, sw, sh, x0, y0, x1, y1] of strips) {
    const g = ctx.createLinearGradient(x0, y0, x1, y1);
    g.addColorStop(0, dark);
    g.addColorStop(1, clear);
    ctx.fillStyle = g;
    ctx.fillRect(sx, sy, sw, sh);
  }
}

/** 胶片片基的齿孔：上下各排一行，数量跟着画宽走，不留半颗 */
function paintHoles(ctx, x, w, topY, bottomY, side) {
  const hw = Math.min(side * 0.52, 26);
  const hh = Math.min(side * 0.46, 20);
  if (hw < 1.6 || hh < 1.6) return 0;
  const count = Math.max(2, Math.floor(w / (hw * 2.1)));
  const step = w / count;
  const r = hh * 0.24;
  ctx.fillStyle = FILM_HOLE;
  for (let i = 0; i < count; i++) {
    const cx = x + step * (i + 0.5);
    for (const cy of [topY, bottomY]) {
      roundRectPath(ctx, cx - hw / 2, cy - hh / 2, hw, hh, r);
      ctx.fill();
    }
  }
  return count * 2;
}

/**
 * 画一张装裱好的照片。几何量按 outW 与"原图+框"的比值缩放，
 * 所以预览传缩小过的 outW 也得到一致的外观。
 */
export function paintMount(ctx, source, sw, sh, outW, outH, opts = {}) {
  const o = normalize(opts);
  const g = geomOf(sw, sh, opts);
  const k = outW / g.width;

  const side = g.side * k;
  const bottom = g.bottomPad * k;
  const x = side;
  const y = side;
  const w = Math.max(1, outW - side * 2);
  const h = Math.max(1, outH - side - bottom);
  const base = o.style === "film" ? FILM_BASE : o.color;

  ctx.fillStyle = base;
  ctx.fillRect(0, 0, outW, outH);

  const bevel = Math.min(side * 0.34, 14 * k);
  if (o.style === "mat" && o.depth > 0 && bevel > 0.5) {
    ctx.save?.();
    paintBevel(ctx, x, y, w, h, bevel, (o.depth / 100) * 0.46);
    ctx.restore?.();
  }

  let holes = 0;
  if (o.style === "film" && side > 2 * k) {
    const holeH = Math.min(side * 0.46, 20 * k);
    holes = paintHoles(ctx, x, w, side / 2, outH - bottom / 2, Math.min(side, holeH / 0.46));
  }

  if (g.line > 0) {
    const lw = Math.max(1, g.line * k);
    ctx.strokeStyle = o.lineColor;
    ctx.lineWidth = lw;
    // 衬线压在内侧，只占框那一侧，不咬照片
    ctx.strokeRect(x - lw / 2, y - lw / 2, w + lw, h + lw);
  }

  ctx.drawImage(source, x, y, w, h);

  return { ...g, side, bottomPad: bottom, holes, base };
}
