import optimisePng, { optimise } from "@jsquash/oxipng/codec/pkg/squoosh_oxipng.js";

/**
 * 单线程 oxipng 重压。
 *
 * 与 avif-wasm.js 同样的取舍：`@jsquash/oxipng/optimise.js` 会先探测 SharedArrayBuffer
 * 再动态 import 多线程版（pkg-parallel），打包结果里两份 wasm 各占 164KB / 232KB。
 * 这里直接引单线程 codec，产物只留一份。
 */

let modulePromise = null;

async function ready() {
  if (!modulePromise) modulePromise = optimisePng();
  return modulePromise;
}

/**
 * 把一个已经是 PNG 的字节块再压一遍。无损，只换滤波与压缩参数。
 * @param {Uint8Array} bytes 合法 PNG
 * @param {number} level 0-6，越高越慢越小
 * @returns {Promise<Uint8Array>}
 */
export default async function recompressPng(bytes, level = 2) {
  await ready();
  return optimise(bytes, level, false, false);
}
