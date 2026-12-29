// GIF 拆帧：用 omggif（MIT）把每一帧解出来，按 disposal 规则叠成完整画面。
// 零 DOM，只吃字节、吐 ImageData 形状的对象。与 gif.js / anim.js 正好相反的方向。

import { checkPixels } from "./decode.js";

/** 一次最多处理前 60 帧。 */
export const MAX_FRAMES = 60;

let readerLib = null;

/** omggif 是 CJS，ESM 下默认导出与命名导出两种形态都兜住 */
async function loadReader() {
  if (!readerLib) {
    const ns = await import("omggif");
    readerLib = ns.GifReader ? ns : ns.default;
  }
  return readerLib;
}

/**
 * 把逻辑屏幕上一块矩形清成透明 —— disposal 2 的要求。
 * 不清的话，只有部分区域更新的帧会留着上一帧的残影。
 */
function clearRect(buf, width, frame) {
  for (let y = 0; y < frame.height; y++) {
    const rowStart = ((frame.y + y) * width + frame.x) * 4;
    buf.fill(0, rowStart, rowStart + frame.width * 4);
  }
}

/** 只读 GIF 结构和时长，直到迭代 pixels() 才分配像素。 */
export async function openGif(bytes, { maxFrames = MAX_FRAMES } = {}) {
  const { GifReader } = await loadReader();
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);

  let reader;
  try {
    reader = new GifReader(u8);
  } catch (err) {
    throw new Error(`这不是有效的 GIF：${err.message || err}`);
  }

  const width = reader.width;
  const height = reader.height;
  const total = reader.numFrames();
  if (!total) throw new Error("这个 GIF 里没有画面");

  checkPixels(width, height);
  const limit = Math.min(total, MAX_FRAMES, Math.max(1, Math.floor(maxFrames) || 1));
  const frames = Array.from({ length: limit }, (_, i) => {
    const f = reader.frameInfo(i);
    if (!f.width || !f.height || f.x + f.width > width || f.y + f.height > height) {
      throw new Error(`第 ${i + 1} 帧的矩形无效或超出画幅`);
    }
    return f;
  });

  // 调用方在下一次迭代前使用当前像素。每轮重新从头合成，支持取消后重试。
  function* pixels(count = limit, signal) {
    signal?.throwIfAborted();
    const canvas = new Uint8ClampedArray(width * height * 4);
    for (let i = 0; i < Math.min(count, limit); i++) {
      signal?.throwIfAborted();
      const info = frames[i];
      const snapshot = info.disposal === 3 && i + 1 < count ? canvas.slice() : null;
      reader.decodeAndBlitFrameRGBA(i, canvas);
      yield canvas;
      if (info.disposal === 2) clearRect(canvas, width, info);
      else if (snapshot) canvas.set(snapshot);
    }
  }
  return { width, height, loop: reader.loopCount(), total, frames, pixels, truncated: limit < total };
}

/** 需要独立保留每帧像素的调用方仍可一次读回全部帧。 */
export async function readGifFrames(bytes, opts) {
  const { width, height, loop, total, frames, pixels, truncated } = await openGif(bytes, opts);
  return {
    width, height, loop, total, truncated,
    frames: Array.from(pixels(), (data, i) => ({ data: data.slice(), width, height, delay: frames[i].delay })),
  };
}

/** 几毫秒一帧 → 总时长（秒）。delay 是 1/100 秒，0 表示"由播放器决定"，按 100ms 算 */
export function totalSeconds(frames) {
  let cs = 0;
  for (const f of frames) cs += f.delay > 0 ? f.delay : 10;
  return cs / 100;
}
