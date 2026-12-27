import { encodeAnimatedGif } from "./anim.js";
import { encodeAnimatedPng, inspectApng } from "./apng.js";

/** 后台线程和不支持 Worker 的浏览器共用这个编码入口。 */
export async function encodeAnimation(frames, options) {
  if (options.format === "gif") return { blob: await encodeAnimatedGif(frames, options) };
  const blob = await encodeAnimatedPng(frames, options);
  const check = inspectApng(await blob.arrayBuffer());
  if (!check.seqOk || check.frames !== frames.length || check.rects.length !== frames.length ||
      check.plays !== options.plays || check.delays.some(ms => ms !== options.delay)) {
    throw new Error("动画帧或播放参数未通过检查");
  }
  const full = check.rects.filter(r => r.width === check.width && r.height === check.height).length;
  return { blob, full };
}
