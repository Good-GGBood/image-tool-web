// 水印：把一行文字按比例画到画布上。零 DOM 依赖。
// 所有尺寸都以画布宽度的比例表达，所以 1600px 预览和 4000px 原图上观感一致。

import { clamp } from "./format.js";

export const DEFAULT = {
  text: "",
  size: 0.045, // 字号 = 图宽 × size
  color: "#ffffff",
  opacity: 0.65,
  rotate: -20,
  u: 0.5, // 水印中心，0~1 归一化
  v: 0.86,
  tile: false,
};

export const PRESETS = [
  { key: "bc", label: "底部居中", u: 0.5, v: 0.88, tile: false },
  { key: "br", label: "右下角", u: 0.8, v: 0.9, tile: false },
  { key: "mc", label: "居中", u: 0.5, v: 0.5, tile: false },
  { key: "tile", label: "平铺", u: 0.5, v: 0.5, tile: true },
];

export const COLORS = ["#ffffff", "#000000", "#5b8cff", "#ffd166"];

/** 水印文字在给定画布上的包围盒（导出时也用这个判断有没有内容） */
export function measureWatermark(ctx, opts, W, H) {
  const text = (opts.text || "").trim();
  if (!text) return null;
  const fontSize = fontFor(opts.size, W);
  ctx.save();
  ctx.font = fontSpec(fontSize);
  const tw = ctx.measureText(text).width;
  ctx.restore();
  const w = Math.max(1, tw);
  const h = Math.max(1, fontSize * 1.2);
  return { x: opts.u * W - w / 2, y: opts.v * H - h / 2, w, h, fontSize };
}

function fontFor(size, W) {
  return Math.max(9, Math.round(W * clamp(size, 0.01, 0.3)));
}

function fontSpec(fontSize) {
  return `600 ${fontSize}px system-ui, -apple-system, "Segoe UI", "Noto Sans SC", sans-serif`;
}

/**
 * 把水印画到 ctx。ctx 必须已经画好底图、坐标系是左上原点、尺寸为 W×H。
 * 平铺模式忽略 u/v，按旋转后的网格铺满整张画布。
 */
export function drawWatermark(ctx, opts, W, H) {
  const text = (opts.text || "").trim();
  if (!text) return;
  const fontSize = fontFor(opts.size, W);
  const rad = (clamp(opts.rotate, -90, 90) * Math.PI) / 180;

  ctx.save();
  ctx.globalAlpha = clamp(opts.opacity, 0.02, 1);
  ctx.fillStyle = opts.color || "#ffffff";
  ctx.font = fontSpec(fontSize);
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";

  if (opts.tile) {
    // 旋转后铺满矩形需要覆盖对角线长度的方形区域
    const tw = Math.max(ctx.measureText(text).width, fontSize * 2);
    const stepX = tw + fontSize * 2.4;
    const stepY = fontSize * 3.4;
    const diag = Math.hypot(W, H) / 2 + stepX;
    ctx.translate(W / 2, H / 2);
    ctx.rotate(rad);
    let row = 0;
    for (let y = -diag; y <= diag; y += stepY, row++) {
      // 隔行错开半格，避免竖条纹
      const offset = row % 2 ? stepX / 2 : 0;
      for (let x = -diag + offset; x <= diag; x += stepX) {
        ctx.fillText(text, x, y);
      }
    }
  } else {
    ctx.translate(opts.u * W, opts.v * H);
    ctx.rotate(rad);
    ctx.fillText(text, 0, 0);
  }
  ctx.restore();
}
