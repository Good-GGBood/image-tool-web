// 严格复用动图的透明色处理，单帧不写循环扩展。
import { encodeAnimatedGif } from "./anim.js";
import { ctx2d } from "./encode.js";

export { GIF_MIME } from "./anim.js";

export function encodeGif(canvas, { maxColors = 256 } = {}) {
  const frame = ctx2d(canvas).getImageData(0, 0, canvas.width, canvas.height);
  return encodeAnimatedGif([frame], { maxColors, loop: false });
}
