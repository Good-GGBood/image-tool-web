// 镜面倒影：原图下面接一段翻转的自身，向上渐隐，看起来像放在玻璃台面上。
// 产品图、封面图常用。零 DOM：画的时候只用调用方给的 ctx。
//
// 倒影是"再画一遍源图"，不复制像素 —— 所以源图改了，倒影跟着变。

import { boxBlur } from "./sharpen.js";

export const DEFAULT = {
  // 默认必须是不动：这个对象是工作区的初始状态，写非零等于给每张图偷偷加倒影
  ratio: 0, // 倒影高度占原图高度的比例：0 就是不生成
  gap: 0.03, // 原图与倒影之间的空隙，占原图高度
  fade: 0.85, // 渐隐强度：0 到底都不透明，1 到一半就没了
  blur: 0, // 倒影模糊半径（像素），越大越像隔着毛玻璃
};

export const MAX_BLUR = 12;

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

export function normalize(opts = {}) {
  const o = opts || {};
  const num = (v, fallback) => (Number.isFinite(v) ? v : fallback);
  return {
    ratio: clamp(num(o.ratio, DEFAULT.ratio), 0, 1),
    gap: clamp(num(o.gap, DEFAULT.gap), 0, 0.5),
    fade: clamp(num(o.fade, DEFAULT.fade), 0, 1),
    blur: Math.round(clamp(num(o.blur, DEFAULT.blur), 0, MAX_BLUR)),
  };
}

export function isIdentity(opts) {
  return normalize(opts).ratio <= 0;
}

/**
 * 输出尺寸。ratio 为 0 时连空隙一起不算 —— 没有倒影就没有理由留白。
 * @returns {{width:number, height:number, gapPx:number, reflH:number}}
 */
export function reflectionSize(width, height, opts = DEFAULT) {
  const o = normalize(opts);
  const w = Math.max(1, Math.round(width));
  const h = Math.max(1, Math.round(height));
  const reflH = Math.round(h * o.ratio);
  if (reflH <= 0) return { width: w, height: h, gapPx: 0, reflH: 0 };
  const gapPx = Math.round(h * o.gap);
  return { width: w, height: h + gapPx + reflH, gapPx, reflH };
}

/**
 * 把原图和倒影画进 ctx。ctx 的画布必须是 reflectionSize() 给出的尺寸。
 * @param {CanvasRenderingContext2D} ctx
 * @param {CanvasImageSource} source
 */
export function drawReflection(ctx, source, width, height, opts = DEFAULT) {
  const o = normalize(opts);
  const w = Math.max(1, Math.round(width));
  const h = Math.max(1, Math.round(height));
  const { height: outH, gapPx, reflH } = reflectionSize(w, h, o);

  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalCompositeOperation = "source-over";
  ctx.globalAlpha = 1;
  ctx.clearRect(0, 0, w, outH);
  ctx.drawImage(source, 0, 0, w, h);
  if (reflH <= 0) return;

  const top = h + gapPx;

  // 倒影只取源图底部那一条：整张翻过来再裁，边缘会和原图接不上
  const sh = Math.min(h, reflH);
  const sy = h - sh;

  // 渐隐要在裁剪区内做，否则 destination-in 会把上面的原图一起吃掉
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, top, w, reflH);
  ctx.clip();

  ctx.save();
  ctx.translate(0, top + sh);
  ctx.scale(1, -1);
  ctx.drawImage(source, 0, sy, w, sh, 0, 0, w, sh);
  ctx.restore();

  // 模糊必须在遮罩之前：boxBlur 把 alpha 全写成 0，先模糊再渐隐才不会把渐隐抹掉；
  // 而且只写回 RGB —— 倒影的透明度靠 next 一步的渐变算，不能被模糊覆盖。
  if (o.blur > 0) {
    const img = ctx.getImageData(0, top, w, reflH);
    const blurred = boxBlur(img.data, w, reflH, o.blur);
    for (let i = 0; i < img.data.length; i += 4) {
      img.data[i] = blurred[i];
      img.data[i + 1] = blurred[i + 1];
      img.data[i + 2] = blurred[i + 2];
    }
    ctx.putImageData(img, 0, top);
  }

  // 渐变遮罩：从顶部的实到 fade 处的全透明，之后一直是透明。
  // fade 为 0 是"不渐隐"：整段一样实，不能写成两个同位置的 stop（后一个会把前一个盖掉）。
  const grad = ctx.createLinearGradient(0, top, 0, top + reflH);
  grad.addColorStop(0, "rgba(0,0,0,1)");
  if (o.fade > 0) {
    const solidEnd = 1 - o.fade;
    if (solidEnd > 0) grad.addColorStop(solidEnd, "rgba(0,0,0,1)");
    grad.addColorStop(1, "rgba(0,0,0,0)");
  } else {
    grad.addColorStop(1, "rgba(0,0,0,1)");
  }
  ctx.globalCompositeOperation = "destination-in";
  ctx.fillStyle = grad;
  ctx.fillRect(0, top, w, reflH);
  ctx.restore();

  ctx.globalCompositeOperation = "source-over";
}
