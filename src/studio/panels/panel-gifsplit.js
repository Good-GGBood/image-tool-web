import { openGif, totalSeconds, MAX_FRAMES } from "../../core/gifdecode.js";
import { makeCanvas, ctx2d } from "../../core/encode.js";
import { frameSplitPanel } from "../frame-split.js";

// 完成一帧才进入下一帧。即使跳过许多中间帧，也定期把控制权还给界面。
async function* gifFrames(info, count, signal) {
  const canvas = makeCanvas(info.width, info.height);
  try {
    const ctx = ctx2d(canvas);
    let last = performance.now();
    for (const data of info.pixels(count, signal)) {
      ctx.putImageData(new ImageData(data, info.width, info.height), 0, 0);
      yield canvas;
      if (performance.now() - last > 32) {
        await new Promise(resolve => setTimeout(resolve, 0));
        last = performance.now();
      }
    }
  } finally {
    canvas.width = canvas.height = 1;
  }
}

export function gifSplitPanel(ws) {
  return frameSplitPanel(ws, {
    name: "GIF",
    accepts: f => /^image\/gif$/i.test(f.type) || /\.gif$/i.test(f.name),
    read: openGif,
    maxFrames: MAX_FRAMES,
    frames: gifFrames,
    seconds: info => totalSeconds(info.frames),
  });
}
