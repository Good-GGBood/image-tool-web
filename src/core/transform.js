// 几何变换：裁剪 → 旋转 → 翻转 → 缩放。零 DOM 依赖（只用 Canvas2D 接口）。

/**
 * state = {
 *   crop: {x,y,w,h} | null,   // 以源图像素为坐标系，null 表示整图
 *   rotate: 0|90|180|270,
 *   flipH: boolean,
 *   flipV: boolean,
 *   resize: {w,h} | {maxEdge} | null,     // 输出像素尺寸，null 表示按旋转后裁剪尺寸
 * }
 */

export function createState(width, height) {
  return {
    crop: { x: 0, y: 0, w: width, h: height },
    rotate: 0,
    flipH: false,
    flipV: false,
    resize: null,
  };
}

/** 旋转 90/270 时宽高互换 */
export function rotatedSize(w, h, rotate) {
  return rotate % 180 === 0 ? [w, h] : [h, w];
}

/** 输出尺寸（不含 resize） */
function baseOutputSize(state) {
  const c = state.crop ?? { w: 1, h: 1 };
  return rotatedSize(c.w, c.h, state.rotate || 0);
}

/** 最终输出尺寸，含 resize */
export function outputSize(state) {
  const [w, h] = baseOutputSize(state);
  const r = state.resize;
  // 最大边是上限而不是固定宽高。裁剪或旋转后重新计算，不能压扁竖图或放大小图。
  if (r?.maxEdge > 0) {
    const { width, height } = fitPreview(w, h, r.maxEdge);
    return { width, height };
  }
  if (!r || !r.w) return { width: w, height: h };
  if (r.h) return { width: Math.max(1, Math.round(r.w)), height: Math.max(1, Math.round(r.h)) };
  // 只给宽时按比例
  const width = Math.max(1, Math.round(r.w));
  return { width, height: Math.max(1, Math.round((h / w) * width)) };
}

// 即使是等比缩放，宽高分别取整后实际比例也会不同。绘制和坐标换算必须共用两个轴的比例。
function axisScales(crop, size, rotate) {
  const [w, h] = rotatedSize(size.width, size.height, rotate);
  return [w / crop.w, h / crop.h];
}

/**
 * 把 source 按 state 画进 ctx。ctx 的当前变换会被重置。
 * @param {CanvasRenderingContext2D|OffscreenCanvasRenderingContext2D} ctx
 * @param {CanvasImageSource} source
 * @param {object} state
 * @param {{width:number,height:number}} size 目标画布尺寸
 */
export function paint(ctx, source, state, size) {
  const c = state.crop ?? { x: 0, y: 0, w: source.width, h: source.height };
  const rotate = ((state.rotate || 0) % 360 + 360) % 360;
  const rad = (rotate * Math.PI) / 180;

  const [scaleX, scaleY] = axisScales(c, size, rotate);

  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.clearRect(0, 0, size.width, size.height);

  ctx.translate(size.width / 2, size.height / 2);
  ctx.rotate(rad);
  ctx.scale(state.flipH ? -1 : 1, state.flipV ? -1 : 1);
  ctx.scale(scaleX, scaleY);
  ctx.drawImage(source, c.x, c.y, c.w, c.h, -c.w / 2, -c.h / 2, c.w, c.h);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
}

/**
 * paint() 的逆变换：把输出画布坐标映射回源图像素坐标。
 * 裁剪页用它把画面上框选的矩形换算成 state.crop。
 * @param {number} u 画布坐标 x
 * @param {number} v 画布坐标 y
 * @param {object} state 同一个 state（crop 决定中心，rotate/flip 决定朝向）
 * @param {{width:number,height:number}} size 实际输出或预览画布尺寸
 */
export function outputToSource(u, v, state, size) {
  const c = state.crop ?? { x: 0, y: 0, w: size.width, h: size.height };
  const rotate = ((state.rotate || 0) % 360 + 360) % 360;
  const rad = (rotate * Math.PI) / 180;
  const [scaleX, scaleY] = axisScales(c, size, rotate);
  const fh = state.flipH ? -1 : 1;
  const fv = state.flipV ? -1 : 1;

  const U = u - size.width / 2;
  const V = v - size.height / 2;
  // 逆旋转
  const a2 = U * Math.cos(rad) + V * Math.sin(rad);
  const b2 = -U * Math.sin(rad) + V * Math.cos(rad);
  // 逆翻转 + 逆缩放
  const a1 = a2 / fh;
  const b1 = b2 / fv;

  return { x: c.x + c.w / 2 + a1 / scaleX, y: c.y + c.h / 2 + b1 / scaleY };
}

/**
 * 输出坐标系的矩形 → 源图矩形。90° 倍数旋转 + 轴翻转下矩形仍是矩形，
 * 取两个对角点做包围盒即可，结果精确。
 */
export function rectToSource(rect, state, size) {
  const p1 = outputToSource(rect.x, rect.y, state, size);
  const p2 = outputToSource(rect.x + rect.w, rect.y + rect.h, state, size);
  const x = Math.min(p1.x, p2.x);
  const y = Math.min(p1.y, p2.y);
  return { x, y, w: Math.abs(p2.x - p1.x), h: Math.abs(p2.y - p1.y) };
}

/**
 * rectToSource 的正向：源图矩形 → 输出坐标系矩形（裁剪页把当前选框画回界面用）。
 */
function sourceToOutput(sx, sy, state, size) {
  const c = state.crop ?? { x: 0, y: 0, w: size.width, h: size.height };
  const rotate = ((state.rotate || 0) % 360 + 360) % 360;
  const rad = (rotate * Math.PI) / 180;
  const [scaleX, scaleY] = axisScales(c, size, rotate);

  const X = (state.flipH ? -1 : 1) * (sx - (c.x + c.w / 2)) * scaleX;
  const Y = (state.flipV ? -1 : 1) * (sy - (c.y + c.h / 2)) * scaleY;
  return {
    x: size.width / 2 + X * Math.cos(rad) - Y * Math.sin(rad),
    y: size.height / 2 + X * Math.sin(rad) + Y * Math.cos(rad),
  };
}

/** 源图矩形 → 输出坐标系包围盒 */
export function sourceRectToOutput(rect, state, size) {
  const a = sourceToOutput(rect.x, rect.y, state, size);
  const b = sourceToOutput(rect.x + rect.w, rect.y + rect.h, state, size);
  return {
    x: Math.min(a.x, b.x),
    y: Math.min(a.y, b.y),
    w: Math.abs(b.x - a.x),
    h: Math.abs(b.y - a.y),
  };
}

/** 预览用的缩小尺寸，长边不超过 maxDim */
export function fitPreview(width, height, maxDim) {
  const m = Math.max(width, height);
  if (m <= maxDim) return { width, height, scale: 1 };
  const scale = maxDim / m;
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
    scale,
  };
}

/** 在预览坐标系里画棋盘格透明底（细节层，不参与导出） */
export function paintCheckerboard(ctx, width, height, cell = 8) {
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = "#e9edf5";
  for (let y = 0; y < height; y += cell) {
    for (let x = (y / cell) % 2 === 0 ? 0 : cell; x < width; x += cell * 2) {
      ctx.fillRect(x, y, cell, cell);
    }
  }
  ctx.restore();
}
