// GIF 编码：gifenc（Matt DesLauriers, MIT）封装。
// GIF 只有 256 色 + 1 位透明，照片会很脏，所以只在用户明确选 GIF 时走这里。

import * as gifencNs from "gifenc";

import { ctx2d } from "./encode.js";

// gifenc 同时发 ESM 与 CJS。浏览器走 ESM（命名导出可用），Node 解析到 CJS 时
// 只能拿到 module.exports 对象，命名导出探测不到 —— 这里两种形态都兜住。
const gifenc = gifencNs.GIFEncoder ? gifencNs : gifencNs.default;
const { GIFEncoder, quantize, applyPalette } = gifenc;

export const GIF_MIME = "image/gif";

/** GIF 的调色板最多 256 项 */
const MAX_COLORS = 256;

/**
 * @param {any} canvas 已渲染好的画布
 * @param {{maxColors?:number}} opts
 * @returns {Promise<Blob>}
 */
export async function encodeGif(canvas, { maxColors = MAX_COLORS } = {}) {
  const ctx = ctx2d(canvas);
  const { data, width, height } = ctx.getImageData(0, 0, canvas.width, canvas.height);

  // GIF 没有半透明：alpha < 128 视作全透明，其余拉成不透明，
  // 否则浏览器把半透明像素当成黑底，导出的图会发灰。
  const rgba = new Uint8ClampedArray(data.length);
  let hasAlpha = false;
  for (let i = 0; i < data.length; i += 4) {
    const a = data[i + 3];
    if (a < 128) {
      hasAlpha = true;
      rgba[i] = rgba[i + 1] = rgba[i + 2] = 0;
      rgba[i + 3] = 0;
    } else {
      rgba[i] = data[i];
      rgba[i + 1] = data[i + 1];
      rgba[i + 2] = data[i + 2];
      rgba[i + 3] = 255;
    }
  }

  const palette = quantize(rgba, Math.min(MAX_COLORS, Math.max(2, maxColors)), {
    format: hasAlpha ? "rgba4444" : "rgb565",
    oneBitAlpha: hasAlpha,
  });
  const index = applyPalette(rgba, palette, hasAlpha ? "rgba4444" : "rgb565");

  const gif = GIFEncoder();
  gif.writeFrame(index, width, height, {
    palette,
    transparent: hasAlpha,
    // 透明像素在调色板里的下标：quantize 会把全透明归到 0
    transparentIndex: 0,
    repeat: 0,
  });
  gif.finish();

  return new Blob([gif.bytes()], { type: GIF_MIME });
}
