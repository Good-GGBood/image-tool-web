// 万花筒：把画面绕中心切成 N 个扇区，每个扇区镜像后重复铺满一个正方形。
// 这是纯几何变换 —— 不改像素值，所以用 canvas 的变换矩阵做，跟拉直、镜面倒影同一套路子。
//
// 两个容易搞错的地方：
// 1. 扇区必须先 clip 再画源图，画完 restore。不 clip 的话每一层都把整张图盖一遍，
//    最后一层说了算，出来是一张普通图。
// 2. 源图要放大到"短边半宽 ≥ 扇区半径"，否则 zoom=100% 时四个角是空的。
//    铺得不够大，边角就露底色，看着像没画完。

export const DEFAULT = { sectors: 0, rotate: 0, zoom: 1, mirror: true };
export const MIN_SECTORS = 2;
export const MAX_SECTORS = 24;
export const MIN_ZOOM = 0.2;
export const MAX_ZOOM = 4;

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

export function normalize(opts = {}) {
  const o = opts ?? {};
  const num = (v, fallback, lo, hi) => (Number.isFinite(Number(v ?? fallback)) ? clamp(Number(v ?? fallback), lo, hi) : fallback);
  const raw = num(o.sectors, DEFAULT.sectors, 0, MAX_SECTORS);
  // 1 个扇区是"整圈同一块"，等于什么都没做，所以少于 2 一律当关闭
  const sectors = raw < MIN_SECTORS ? 0 : Math.round(raw);
  return {
    sectors,
    rotate: ((num(o.rotate, DEFAULT.rotate, -3600, 3600) % 360) + 360) % 360,
    zoom: num(o.zoom, DEFAULT.zoom, MIN_ZOOM, MAX_ZOOM),
    mirror: o.mirror === undefined ? DEFAULT.mirror : Boolean(o.mirror),
  };
}

export function isIdentity(opts) {
  return normalize(opts).sectors < MIN_SECTORS;
}

/** 输出永远是正方形：万花筒的对称性在非方形画布上会变形，取短边当边长最稳。 */
export function kaleidoSize(width, height, opts) {
  const o = normalize(opts);
  const w = Math.max(1, Math.round(width));
  const h = Math.max(1, Math.round(height));
  if (o.sectors < MIN_SECTORS) return { width: w, height: h, side: Math.min(w, h) };
  const side = Math.min(w, h);
  return { width: side, height: side, side };
}

/** 扇区角度（弧度）。整圈分成 sectors 份，每份再镜像一次，视觉上是 2×sectors 重对称。 */
export function sectorAngle(opts) {
  const o = normalize(opts);
  return o.sectors ? (Math.PI * 2) / o.sectors : 0;
}

/**
 * 把 source 画成万花筒。
 * 画布的宽高由调用方先设成 kaleidoSize() 的结果 —— 这个函数只管画。
 */
export function drawKaleidoscope(ctx, source, width, height, opts) {
  const o = normalize(opts);
  const side = Math.min(Math.max(1, Math.round(width)), Math.max(1, Math.round(height)));
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalCompositeOperation = "source-over";
  ctx.globalAlpha = 1;
  ctx.clearRect(0, 0, side, side);

  if (o.sectors < MIN_SECTORS) {
    ctx.drawImage(source, 0, 0, side, side);
    return;
  }

  const cx = side / 2;
  const cy = side / 2;
  // 半径取半对角线：扇区转到任何角度都能盖住画布，不会在角上留三角空档
  const radius = (side / 2) * Math.SQRT2;
  const step = (Math.PI * 2) / o.sectors;
  const half = step / 2;
  const rot = (o.rotate * Math.PI) / 180;
  // 源图放大到短边半宽刚好等于半径，再乘 zoom（zoom>1 看局部，<1 看全景）
  const s = ((radius * 2) / Math.min(source.width, source.height)) * o.zoom;
  const sw = source.width * s;
  const sh = source.height * s;

  for (let i = 0; i < o.sectors; i += 1) {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(i * step + rot);
    // 隔一个扇区翻一次面：紧挨着的两块是镜像，接缝才连得上
    if (o.mirror && i % 2 === 1) ctx.scale(1, -1);
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.arc(0, 0, radius, -half, half);
    ctx.closePath();
    ctx.clip();
    ctx.drawImage(source, -sw / 2, -sh / 2, sw, sh);
    ctx.restore();
  }
  ctx.setTransform(1, 0, 0, 1, 0, 0);
}
