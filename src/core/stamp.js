// 图片水印：把一张 logo 贴到画布上。零 DOM，只吃 CanvasImageSource。
// 尺寸一律按画布宽度比例表达，所以 1000px 预览和 4000px 导出上观感一致。

import { clamp } from "./format.js";

export const DEFAULT = {
  scale: 0.18, // logo 宽 = 画布宽 × scale
  opacity: 0.85,
  rotate: 0,
  u: 0.86, // 中心位置，0~1 归一化
  v: 0.86,
  gap: 0.04, // 平铺时相邻 logo 的额外间距，按 logo 宽比例算
  tile: false,
};

export const PRESETS = [
  { key: "br", label: "右下角", u: 0.86, v: 0.86, tile: false },
  { key: "bl", label: "左下角", u: 0.14, v: 0.86, tile: false },
  { key: "tr", label: "右上角", u: 0.86, v: 0.14, tile: false },
  { key: "mc", label: "居中", u: 0.5, v: 0.5, tile: false },
  { key: "tile", label: "平铺", u: 0.5, v: 0.5, tile: true },
];

/** logo 画到 W 宽的画布上时占多大（保持自身宽高比） */
export function stampSize(sw, sh, W, opts = DEFAULT) {
  const width = Math.max(4, Math.round(W * clamp(opts.scale, 0.02, 1)));
  const height = Math.max(1, Math.round((sh / Math.max(1, sw)) * width));
  return { width, height };
}

/** 单个（非平铺）logo 在画布上的包围盒，导出前用它判断位置对不对 */
export function measureStamp(src, W, H, opts = DEFAULT) {
  const size = stampSize(src.width, src.height, W, opts);
  const cx = clamp(opts.u, 0, 1) * W;
  const cy = clamp(opts.v, 0, 1) * H;
  return { x: cx - size.width / 2, y: cy - size.height / 2, w: size.width, h: size.height };
}

/**
 * 把 logo 画到 ctx。ctx 必须已经画好底图、坐标系是左上原点、尺寸为 W×H。
 * 平铺模式忽略 u/v，按旋转后的网格铺满整张画布。
 */
export function drawStamp(ctx, src, W, H, opts = {}) {
  const o = { ...DEFAULT, ...opts };
  if (!src || !src.width) return;
  const size = stampSize(src.width, src.height, W, o);
  const rad = (clamp(o.rotate, -90, 90) * Math.PI) / 180;

  ctx.save();
  ctx.globalAlpha = clamp(o.opacity, 0.02, 1);

  if (o.tile) {
    const stepX = size.width * (1 + clamp(o.gap, 0, 2));
    const stepY = size.height * (1 + clamp(o.gap, 0, 2));
    // 旋转后要盖住整张矩形，得用对角线当半径
    const diag = Math.hypot(W, H) / 2 + stepX;
    ctx.translate(W / 2, H / 2);
    ctx.rotate(rad);
    let row = 0;
    for (let y = -diag; y <= diag; y += stepY, row++) {
      // 隔行错开半格，避免竖条纹
      const offset = row % 2 ? stepX / 2 : 0;
      for (let x = -diag + offset; x <= diag; x += stepX) {
        ctx.drawImage(src, x, y, size.width, size.height);
      }
    }
  } else {
    ctx.translate(clamp(o.u, 0, 1) * W, clamp(o.v, 0, 1) * H);
    ctx.rotate(rad);
    ctx.drawImage(src, -size.width / 2, -size.height / 2, size.width, size.height);
  }
  ctx.restore();
}
