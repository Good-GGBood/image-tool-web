import { makeCanvas, ctx2d } from "./encode.js";

/**
 * 高质量缩放（Lanczos3 / Catmull-Rom / Mitchell / 三角形）。
 *
 * 为什么不直接用 `@jsquash/resize` 的入口：它会同时 import hqx 与 magic-kernel 两个
 * codec，打包时三份 wasm（36KB + 132KB + 20KB）全进 dist。这里只引 resize 那一份。
 *
 * 为什么值得单独做一个工具：`drawImage` 缩小走浏览器的双线性采样，跨 3 倍以上时
 * 细节会直接跳过采样点、出现锯齿与摩尔纹；Lanczos3 是 6 瓣窗口、在**线性光**里算，
 * 大倍率下边缘明显更干净。它与 transform 里的 `state.resize` 分工不同：那个只是
 * 改画布尺寸，paint 里仍是 drawImage；这里的每一步都过 wasm 重采样。
 */

/** 顺序必须与 codec 里的 resizeMethods 一致：0=triangle 1=catrom 2=mitchell 3=lanczos3 */
export const METHODS = [
  { key: "lanczos3", label: "Lanczos", index: 3 },
  { key: "catrom", label: "Catmull-Rom", index: 1 },
  { key: "mitchell", label: "Mitchell", index: 2 },
  { key: "triangle", label: "三角形", index: 0 },
];

export const DEFAULT = { method: "lanczos3" };

let resizeFn = null;

async function load() {
  if (!resizeFn) {
    const mod = await import("@jsquash/resize/lib/resize/pkg/squoosh_resize.js");
    await mod.default();
    resizeFn = mod.resize;
  }
  return resizeFn;
}

function indexOf(method) {
  return METHODS.find((m) => m.key === method)?.index ?? 3;
}

/**
 * 缩放一张画布，返回新画布，原画布不动。
 * @param {any} canvas 有 width/height 且能被 drawImage 读到的画布
 * @param {number} width 目标宽
 * @param {number} height 目标高
 * @param {{method?: string}} [opts]
 * @returns {Promise<{canvas: any, width: number, height: number}>}
 */
export async function resizeCanvas(canvas, width, height, opts = {}) {
  const w = Math.max(1, Math.round(width));
  const h = Math.max(1, Math.round(height));

  const src = makeCanvas(canvas.width, canvas.height);
  const sctx = ctx2d(src);
  sctx.drawImage(canvas, 0, 0);
  const img = sctx.getImageData(0, 0, canvas.width, canvas.height);
  if (img.width === w && img.height === h) return { canvas: src, width: w, height: h };

  const resize = await load();
  const out = resize(
    new Uint8Array(img.data.buffer),
    img.width,
    img.height,
    w,
    h,
    indexOf(opts.method ?? DEFAULT.method),
    true,
    true,
  );

  const dst = makeCanvas(w, h);
  const dctx = ctx2d(dst);
  const data = dctx.createImageData(w, h);
  data.data.set(out);
  dctx.putImageData(data, 0, 0);
  return { canvas: dst, width: w, height: h };
}

/** 按长边/宽/高三个目标算最终尺寸。三选一，其余留 0。 */
export function targetSize(width, height, { edge = 0, w = 0, h = 0 } = {}) {
  if (w) return { width: Math.max(1, Math.round(w)), height: Math.max(1, Math.round((height / width) * w)) };
  if (h) return { width: Math.max(1, Math.round((width / height) * h)), height: Math.max(1, Math.round(h)) };
  if (edge) {
    const k = edge / Math.max(width, height);
    return {
      width: Math.max(1, Math.round(width * k)),
      height: Math.max(1, Math.round(height * k)),
    };
  }
  return { width, height };
}
