// PNG 重压：canvas 自带的 PNG 编码器只做无损重编码，截图和扁平插画的体积降不下来。
// 这里用 upng-js（MIT）走两条路 —— 无损重编码（换更好的滤波器）与调色板量化。
// 另外给一个 on-demand 的 oxipng 档：它对已经编好的 PNG 再搜一遍滤波/策略组合，像素不动。

import { ctx2d } from "./encode.js";

/** 量化档位：0 表示无损。UPNG 的 ps 参数就是这个意思。 */
export const LEVELS = [
  { key: "lossless", label: "无损", colors: 0 },
  { key: "256", label: "256 色", colors: 256 },
  { key: "128", label: "128 色", colors: 128 },
  { key: "64", label: "64 色", colors: 64 },
];

let upng = null;
async function loadUpng() {
  if (!upng) {
    const mod = await import("upng-js");
    upng = mod.default ?? mod;
  }
  return upng;
}

let oxipng = null;
async function loadOxipng() {
  if (!oxipng) {
    const mod = await import("./oxipng-wasm.js");
    oxipng = mod.default;
  }
  return oxipng;
}

/**
 * 重新编码一张画布为 PNG。colors=0 走无损，>0 走调色板量化。
 * @returns {Promise<{blob: Blob, colors: number}>}
 */
export async function encodePngOptimized(canvas, { colors = 0 } = {}) {
  const lib = await loadUpng();
  const ctx = ctx2d(canvas);
  const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
  // UPNG 要的是 RGBA 的 ArrayBuffer；getImageData 的 buffer 本身就是这一块
  const bytes = lib.encode([img.data.buffer], canvas.width, canvas.height, colors);
  return { blob: new Blob([bytes], { type: "image/png" }), colors };
}

/**
 * 把一张已经编好的 PNG 交给 oxipng 再压一遍。同样是无损，只换滤波与 zlib 策略。
 * 慢 —— 600 万像素的图 level 2 要十秒上下，所以面板只在人点了才跑。
 * @param {Blob} blob 合法 PNG
 * @param {number} level 0-6，默认 2（1 在 upng 已经滤波过的图上几乎不省，4 以上只是更慢）
 * @returns {Promise<Blob>}
 */
export async function squeezePng(blob, { level = 2 } = {}) {
  const recompress = await loadOxipng();
  const bytes = await recompress(new Uint8Array(await blob.arrayBuffer()), level);
  return new Blob([bytes], { type: "image/png" });
}
