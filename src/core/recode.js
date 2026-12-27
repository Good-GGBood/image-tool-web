// 在专用的临时画布上比较各档体积。Worker 和不支持 Worker 的浏览器共用。
import { canvasToBlob, ctx2d } from "./encode.js";
import { encodeJpegPixels, QUALITIES } from "./jpeg.js";
import { encodePngPixels, LEVELS, squeezePng } from "./png.js";

export async function recode(kind, source, signal) {
  signal?.throwIfAborted();
  if (kind === "oxipng") return squeezePng(source, { level: 2 });
  const { width, height } = source;
  const ctx = ctx2d(source);
  const size = width + " × " + height;
  const rows = [];
  if (kind === "jpeg") {
    // 画布仅供本次比较使用。白底只画一次，浏览器和 mozjpeg 共用。
    ctx.save();
    ctx.resetTransform();
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = "destination-over";
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, width, height);
    ctx.restore();
    const image = ctx.getImageData(0, 0, width, height);
    for (const q of QUALITIES) {
      signal?.throwIfAborted();
      const native = await canvasToBlob(source, "image/jpeg", q.quality / 100);
      signal?.throwIfAborted();
      const blob = await encodeJpegPixels(image, q.quality);
      rows.push({ ...q, browser: native.size, moz: blob.size, blob });
    }
    return { size, rows };
  }

  const original = await canvasToBlob(source, "image/png");
  const image = ctx.getImageData(0, 0, width, height);
  for (const level of LEVELS) {
    if (signal) await new Promise(resolve => setTimeout(resolve, 0)); // 主线程回退路径让出事件循环
    signal?.throwIfAborted();
    const { blob } = await encodePngPixels(image, level.colors);
    rows.push({ ...level, size: blob.size, blob });
  }
  return { size, original: original.size, rows };
}
