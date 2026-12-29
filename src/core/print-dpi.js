// 只用于 Canvas 刚生成的排版文件。保留图像压缩流，不重复编码像素。
import { makeChunk, SIGNATURE, u32 } from "./png-chunks.js";

async function pngDensity(blob, dpi) {
  const signature = new Uint8Array(await blob.slice(0, 8).arrayBuffer());
  if (!SIGNATURE.every((n, i) => signature[i] === n)) throw new Error("无法读取 PNG 文件头");
  const ppm = u32(Math.round(dpi / 0.0254));
  const physical = makeChunk("pHYs", [...ppm, ...ppm, 1]);
  let at = 8;
  let keep = 0;
  const parts = [];
  while (at + 12 <= blob.size) {
    const header = await blob.slice(at, at + 8).arrayBuffer();
    const type = String.fromCharCode(...new Uint8Array(header, 4));
    const length = new DataView(header).getUint32(0);
    const next = at + length + 12;
    if (next > blob.size || (at === 8 && (type !== "IHDR" || length !== 13))) break;
    if (type === "pHYs") {
      parts.push(blob.slice(keep, at));
      keep = next;
    }
    if (type === "IDAT") {
      parts.push(blob.slice(keep, at), physical, blob.slice(at));
      return new Blob(parts, { type: blob.type });
    }
    at = next;
  }
  throw new Error("无法定位 PNG 像素数据");
}

async function jpegDensity(blob, dpi) {
  const header = new Uint8Array(await blob.slice(0, 20).arrayBuffer());
  if (header[0] !== 0xff || header[1] !== 0xd8) throw new Error("无法读取 JPEG 文件头");
  const density = [1, dpi >> 8, dpi & 255, dpi >> 8, dpi & 255];
  if (header[2] === 0xff && header[3] === 0xe0 &&
      String.fromCharCode(...header.subarray(6, 11)) === "JFIF\0") {
    if (header.length < 20 || header[4] * 256 + header[5] < 16) throw new Error("JPEG 密度字段不完整");
    header.set(density, 13);
    return new Blob([header, blob.slice(header.length)], { type: blob.type });
  }
  const jfif = new Uint8Array([0xff, 0xe0, 0, 16, 74, 70, 73, 70, 0, 1, 2, ...density, 0, 0]);
  return new Blob([blob.slice(0, 2), jfif, blob.slice(2)], { type: blob.type });
}

/** 在首个 IDAT 前写入每米像素数，或用 JFIF APP0 记录每英寸像素数。 */
export async function withPrintDpi(blob, dpi) {
  if (!Number.isInteger(dpi) || dpi < 1 || dpi > 65535) throw new RangeError("打印分辨率超出范围");
  if (blob.type === "image/png") return pngDensity(blob, dpi);
  if (blob.type === "image/jpeg") return jpegDensity(blob, dpi);
  throw new Error("只支持 PNG 和 JPEG 排版文件");
}
