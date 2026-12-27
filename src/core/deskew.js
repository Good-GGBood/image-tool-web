// 任意角度拉直。裁剪面板的旋转只有 90° 的整数倍，拍歪两三度的照片没法救。
// 零 DOM 依赖（只用 Canvas2D 接口）。

export const DEFAULT = { angle: 0, crop: true, fill: "#ffffff" };

/** 角度夹在 ±45°：再大就不该叫"拉直"，该先去裁剪面板转 90°。 */
export const MAX_ANGLE = 45;

export function clampAngle(v) {
  const n = Number(v);
  if (!Number.isFinite(n)) return 0;
  return Math.max(-MAX_ANGLE, Math.min(MAX_ANGLE, n));
}

const rad = (deg) => (clampAngle(deg) * Math.PI) / 180;

/**
 * 旋转后还能塞进原图的"同比例"最大矩形，返回缩放系数 0~1。
 *
 * 内接矩形尺寸 = W·k × H·k，它转回去之后的两条边要落在原图里：
 *   x' = W·k·|cos| + H·k·|sin| ≤ W
 *   y' = W·k·|sin| + H·k·|cos| ≤ H
 * 两个不等式各解一个 k，取小的。方形图两个解相等，长方图差很多 ——
 * 所以必须传真实的宽高，不能只看角度。
 *
 * 固定比例（而不是"面积最大的任意矩形"）是因为拉直后画面比例变了会很怪。
 */
export function fitRatio(width, height, angle) {
  const t = Math.abs(rad(angle));
  const s = Math.sin(t);
  const c = Math.cos(t);
  if (s < 1e-9) return 1;
  const w = Math.max(1, width);
  const h = Math.max(1, height);
  const kx = w / (w * c + h * s);
  const ky = h / (w * s + h * c);
  return Math.min(1, kx, ky);
}

/** 拉直后的输出尺寸：裁掉空白角就是内接矩形，否则沿用原尺寸。 */
export function deskewSize(width, height, angle, crop = true) {
  if (!crop) return { width, height };
  const k = fitRatio(width, height, angle);
  return {
    width: Math.max(1, Math.round(width * k)),
    height: Math.max(1, Math.round(height * k)),
  };
}

/**
 * 把 source 绕中心转 angle 度画进 (outW, outH) 的画布。
 * @param {CanvasRenderingContext2D} ctx
 * @param {HTMLCanvasElement|OffscreenCanvas|ImageBitmap} source
 * @param {number} angle 正数顺时针（canvas 的 rotate 正方向）
 * @param {{width:number,height:number,fill?:string|null}} opts fill 为 null 时留透明
 */
export function drawDeskew(ctx, source, width, height, angle, opts = {}) {
  const outW = opts.width ?? width;
  const outH = opts.height ?? height;
  const fill = opts.fill ?? null;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, outW, outH);
  if (fill) {
    ctx.fillStyle = fill;
    ctx.fillRect(0, 0, outW, outH);
  }
  // 源图与输出画布同比缩，转过去之后内接矩形正好等于输出画布
  const k = Math.min(outW / Math.max(1, width), outH / Math.max(1, height));
  const sw = Math.max(1, width * k);
  const sh = Math.max(1, height * k);
  ctx.translate(outW / 2, outH / 2);
  ctx.rotate(rad(angle));
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(source, -sw / 2, -sh / 2, sw, sh);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
}

/**
 * 尺寸和角度一次算完。面板预览与导出都走这里，保证两边像素一致。
 * @returns {{width:number,height:number,angle:number,crop:boolean}}
 */
export function deskewPlan(width, height, opts = {}) {
  const angle = clampAngle(opts.angle ?? DEFAULT.angle);
  const crop = opts.crop ?? DEFAULT.crop;
  const size = deskewSize(width, height, angle, crop);
  return { width: size.width, height: size.height, angle, crop };
}
