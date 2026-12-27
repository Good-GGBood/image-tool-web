// JPEG 重编码：浏览器的 canvas.toBlob 只做基线编码，同一质量下比 mozjpeg 大两三成。
// mozjpeg 会算最优哈夫曼表、写渐进式、在量化表上做 trellis 搜索 —— 观感一样，体积更小。
// 代价是慢：1200×800 的图要一两百毫秒到几百毫秒，所以只在人点了才跑。

import { makeCanvas, ctx2d } from "./encode.js";

/** 面板给的四档。60-80 是 mozjpeg 收益最大的区间，90 往上基本白干（见 README）。 */
export const QUALITIES = [
  { key: "q55", label: "55", quality: 55 },
  { key: "q65", label: "65", quality: 65 },
  { key: "q75", label: "75", quality: 75 },
  { key: "q85", label: "85", quality: 85 },
];

let moz = null;
async function loadMoz() {
  if (!moz) {
    const mod = await import("./jpeg-wasm.js");
    moz = mod.default;
  }
  return moz;
}

/**
 * 用 mozjpeg 编一张 JPEG。
 *
 * JPEG 没有透明通道，先铺白底再取像素：直接拿带 alpha 的 ImageData 过去，
 * 透明处 RGB 是 0，编出来是一片黑，跟屏幕上看到的不一样。
 *
 * @param {HTMLCanvasElement|OffscreenCanvas} canvas
 * @param {number} quality 0-100（mozjpeg 的刻度，不是 canvas 的 0-1）
 * @returns {Promise<Blob>}
 */
export async function encodeJpegMozjpeg(canvas, quality = 75) {
  const flat = makeCanvas(canvas.width, canvas.height);
  const fctx = ctx2d(flat);
  fctx.fillStyle = "#ffffff";
  fctx.fillRect(0, 0, flat.width, flat.height);
  fctx.drawImage(canvas, 0, 0);
  const img = fctx.getImageData(0, 0, flat.width, flat.height);
  return encodeJpegPixels(img, quality);
}

/** 多档比较时复用同一份已经铺过白底的像素。 */
export async function encodeJpegPixels(img, quality) {
  const encode = await loadMoz();
  const buf = await encode(img, quality);
  return new Blob([buf], { type: "image/jpeg" });
}
