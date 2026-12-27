// 遮蔽效果：马赛克 / 模糊。零 DOM 依赖（只用 Canvas2D 接口）。
// 做法统一为"缩到极小的临时画布再放大回去"——马赛克关掉平滑，模糊打开平滑。
// ratio 是相对区域尺寸的比例，所以同一个 region 在预览画布和原图导出上观感一致。

import { sourceRectToOutput, rectToSource } from "./transform.js";
import { makeCanvas, ctx2d } from "./encode.js";

export const MODES = ["mosaic", "blur", "solid"];

const RATIO = { mosaic: 0.06, blur: 0.3 };

/** 把区域夹到画布内并取整 */
export function clampRect(rect, width, height) {
  const x = Math.max(0, Math.min(Math.round(rect.x), width - 1));
  const y = Math.max(0, Math.min(Math.round(rect.y), height - 1));
  const w = Math.max(1, Math.min(Math.round(rect.w), width - x));
  const h = Math.max(1, Math.min(Math.round(rect.h), height - y));
  return { x, y, w, h };
}

/**
 * 在 ctx 所在画布上遮蔽一个矩形。
 * @param {number} strength 强度倍数，越大格子越粗 / 模糊越重
 */
export function smearRegion(ctx, rect, mode = "mosaic", strength = 1) {
  const src = ctx.canvas;
  const r = clampRect(rect, src.width, src.height);
  if (mode === "solid") {
    ctx.save();
    ctx.fillStyle = "#000";
    ctx.fillRect(r.x, r.y, r.w, r.h);
    ctx.restore();
    return;
  }
  const k = Math.max(0.2, Math.min(6, strength || 1));
  // 强度越大 → 临时画布越小 → 格子越粗 / 模糊越重；夹一个下限防止缩到 1px 以下
  const ratio = Math.max(0.01, Math.min(0.95, (RATIO[mode] ?? RATIO.mosaic) / k));
  const tw = Math.max(1, Math.round(r.w * ratio));
  const th = Math.max(1, Math.round(r.h * ratio));

  const tmp = makeCanvas(tw, th);
  const tctx = ctx2d(tmp);
  tctx.imageSmoothingEnabled = true;
  tctx.imageSmoothingQuality = "high";
  tctx.drawImage(src, r.x, r.y, r.w, r.h, 0, 0, tw, th);

  ctx.save();
  ctx.imageSmoothingEnabled = mode === "blur";
  ctx.drawImage(tmp, 0, 0, tw, th, r.x, r.y, r.w, r.h);
  ctx.restore();
}

/** 先遮住敏感像素再做采样。马赛克和模糊与黑框重叠时，最后重新填黑。 */
export function applyRegions(ctx, regions, scale = 1) {
  const paint = rg => {
    const rect = { x: rg.x * scale, y: rg.y * scale, w: rg.w * scale, h: rg.h * scale };
    smearRegion(ctx, rect, rg.mode, rg.strength ?? 1);
  };
  const solid = regions.filter(r => r.mode === "solid");
  for (const rg of solid) paint(rg);
  for (const rg of regions) if (rg.mode !== "solid") paint(rg);
  if (solid.length !== regions.length) for (const rg of solid) paint(rg);
}

// 编辑状态用源图像素；只有浮层和渲染管线用画布像素。不要把被裁掉的框从快照中删掉。
export function sourceRegions(regions, state, size) {
  return regions.map((r) => ({ ...r, ...rectToSource(r, state, size) }));
}

export function canvasRegions(regions, state, size, clip = true) {
  const result = [];
  for (const region of regions) {
    const rect = sourceRectToOutput(region, state, size);
    if (!clip) {
      result.push({ ...region, ...rect });
      continue;
    }
    // 向外取整，避免因预览缩放和舍入漏掉边界像素。
    const x = Math.max(0, Math.floor(rect.x + 1e-7));
    const y = Math.max(0, Math.floor(rect.y + 1e-7));
    const w = Math.min(size.width, Math.ceil(rect.x + rect.w - 1e-7)) - x;
    const h = Math.min(size.height, Math.ceil(rect.y + rect.h - 1e-7)) - y;
    if (w > 0 && h > 0) result.push({ ...region, x, y, w, h });
  }
  return result;
}
