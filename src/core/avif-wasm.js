import createAvifEncoder from "@jsquash/avif/codec/enc/avif_enc.js";
import { defaultOptions } from "@jsquash/avif/meta.js";

/**
 * 单线程 AVIF 编码。
 *
 * 为什么不直接用 `@jsquash/avif/encode.js` 的 encode：
 * 它会先 await threads() 探测 SharedArrayBuffer，支持多线程时动态 import
 * avif_enc_mt.js，于是打包结果里同时存在 avif_enc.wasm 与 avif_enc_mt.wasm
 * 两份各 3.4MB 的文件，dist 白胖一倍。这里固定引单线程版，产物只留一份。
 *
 * 代价：多核大图编码慢一些（实测 1600×1067、quality 70 约 2.4s，可接受）。
 */

let modulePromise = null;

/**
 * @param {ImageData} imageData
 * @param {object} options 见 @jsquash/avif 的 defaultOptions
 * @returns {Promise<ArrayBuffer>}
 */
export default async function encodeAvif(imageData, options = {}) {
  if (!modulePromise) modulePromise = createAvifEncoder({ noInitialRun: true });
  const codec = await modulePromise;

  const opts = { ...defaultOptions, ...options };
  const output = codec.encode(
    new Uint8Array(imageData.data.buffer),
    imageData.width,
    imageData.height,
    opts
  );
  if (!output) throw new Error("AVIF 编码失败");

  return output.buffer;
}
