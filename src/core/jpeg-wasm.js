import createMozjpeg from "@jsquash/jpeg/codec/enc/mozjpeg_enc.js";
import { defaultOptions } from "@jsquash/jpeg/meta.js";

/**
 * mozjpeg 编码（渐进式 + 优化哈夫曼 + trellis）。
 *
 * 为什么不直接用 `@jsquash/jpeg/encode.js`：
 * 同一个理由，它把 wasm 模块包在 `initEmscriptenModule` 里，多一层 instantiateWasm 自定义；
 * 这里直接实例化 codec，产物只有一份 mozjpeg_enc.wasm。
 *
 * 只在 quality 0.5-0.8 有收益：实测 1200×800，q0.6 省 28%-36%、q0.75 省 26%-38%，
 * 但 q0.9 只省 3% 甚至更大（照片类 +1.7%），而 trellis 让耗时涨到 700ms 以上。
 * 所以固定用默认参数走中低质量，不做高质量档。
 */

let modulePromise = null;

async function ready() {
  if (!modulePromise) modulePromise = createMozjpeg({ noInitialRun: true });
  return modulePromise;
}

/**
 * @param {ImageData} imageData
 * @param {number} quality 0-100，这是 mozjpeg 的质量，不是 canvas 的 0-1
 * @returns {Promise<ArrayBuffer>}
 */
export default async function encodeMozjpeg(imageData, quality = 75) {
  const codec = await ready();
  const opts = { ...defaultOptions, quality: Math.round(quality) };
  const output = codec.encode(
    new Uint8Array(imageData.data.buffer),
    imageData.width,
    imageData.height,
    opts
  );
  if (!output) throw new Error("JPEG 编码失败");
  return output.buffer;
}
