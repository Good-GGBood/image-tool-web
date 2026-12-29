import { makeCanvas, ctx2d } from "../core/encode.js";

// https://www.w3.org/TR/png-3/#11fcTL
// APNG 的清除与恢复编号分别是 1、2。每帧展示完，再按该帧的规则恢复局部区域。
// 复用同一块画布，调用方在继续迭代前完成当前帧的编码。
export async function* apngFrames(info, count, signal) {
  const canvas = makeCanvas(info.width, info.height);
  try {
    const ctx = ctx2d(canvas);
    for (let i = 0; i < count; i++) {
      signal?.throwIfAborted();
      const { png, x, y, w, h, dispose, blend } = info.frames[i];
      const restore = dispose === 2 && i > 0 && i + 1 < count;
      const before = restore ? ctx.getImageData(x, y, w, h) : null;
      const image = await createImageBitmap(new Blob([png], { type: "image/png" }));
      try {
        signal?.throwIfAborted();
        if (blend === 0) ctx.clearRect(x, y, w, h);
        ctx.drawImage(image, x, y);
      } finally {
        image.close();
      }
      yield canvas;
      if (before) ctx.putImageData(before, x, y);
      else if (dispose === 1 || (dispose === 2 && i === 0)) ctx.clearRect(x, y, w, h);
    }
  } finally {
    canvas.width = canvas.height = 1;
  }
}
