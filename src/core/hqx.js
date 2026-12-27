// 像素图整数倍放大：HQX（hqx 算法，来自 @jsquash/resize 里的 squooshhqx wasm）。
// 像素画、图标、像素风截图直接拉大只会得到大方块，HQX 会按 2/3/4 倍把斜边补圆，
// 但绝不会插值出原图没有的颜色 —— 这跟「缩放」面板的 Lanczos 是两件事。

import { makeCanvas } from "./encode.js";

export const FACTORS = [2, 3, 4];
export const DEFAULT = { factor: 2 };

// 放大后超过这么多像素就拒绝：4 倍面积是 16 倍，4MP 进去就是 64MP，标签页直接躺下
export const MAX_PIXELS = 40e6;

let hqxFn = null;
async function load() {
  if (!hqxFn) {
    // 只引 hqx 这一份 codec：包的入口会同时拉 resize 与 magic-kernel 两份 wasm
    const mod = await import("@jsquash/resize/lib/hqx/pkg/squooshhqx.js");
    await mod.default();
    hqxFn = mod.resize;
  }
  return hqxFn;
}

export function clampFactor(v) {
  const n = Math.round(Number(v) || 0);
  return FACTORS.includes(n) ? n : DEFAULT.factor;
}

/** 输入输出的字节序都是 ImageData 的小端 RGBA(ABGR)，直接共用同一块缓冲即可。 */
export async function upscalePixel(canvas, factor = DEFAULT.factor) {
  const f = clampFactor(factor);
  const width = canvas.width;
  const height = canvas.height;
  if (!width || !height) throw new Error("这张图没有像素");
  const outW = width * f;
  const outH = height * f;
  if (outW * outH > MAX_PIXELS) {
    throw new Error(`放大后是 ${Math.round((outW * outH) / 1e6)}MP，超过 ${MAX_PIXELS / 1e6}MP，先缩小再放大`);
  }

  const src = makeCanvas(width, height);
  const sctx = src.getContext("2d");
  sctx.drawImage(canvas, 0, 0);
  const img = sctx.getImageData(0, 0, width, height);

  const resize = await load();
  const out = resize(new Uint32Array(img.data.buffer.slice(0)), width, height, f);

  const dst = makeCanvas(outW, outH);
  const dctx = dst.getContext("2d");
  const d = dctx.createImageData(outW, outH);
  d.data.set(new Uint8ClampedArray(out.buffer, out.byteOffset, out.length * 4));
  dctx.putImageData(d, 0, 0);
  return { canvas: dst, width: outW, height: outH, factor: f };
}
