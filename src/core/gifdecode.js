// GIF 拆帧：用 omggif（MIT）把每一帧解出来，按 disposal 规则叠成完整画面。
// 零 DOM，只吃字节、吐 ImageData 形状的对象。与 gif.js / anim.js 正好相反的方向。

/** 一帧一张完整画面，全在内存里 —— 超过这个数就别一锅端了 */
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

/**
 * @param {Uint8Array|ArrayBuffer} bytes GIF 文件字节
 * @param {{maxFrames?:number}} opts
 * @returns {Promise<{width:number,height:number,total:number,loop:number,frames:Array<{data:Uint8ClampedArray,width:number,height:number,delay:number}>,truncated:boolean}>}
 */
export async function readGifFrames(bytes, { maxFrames = MAX_FRAMES } = {}) {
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

  const limit = Math.min(total, Math.max(1, maxFrames));
  const canvas = new Uint8ClampedArray(width * height * 4);
  const frames = [];
  // disposal 3 要求"回到上一帧"，所以上一帧画之前得留一份快照
  let snapshot = null;

  for (let i = 0; i < limit; i++) {
    const info = reader.frameInfo(i);

    if (i > 0) {
      const prev = reader.frameInfo(i - 1);
      if (prev.disposal === 2) clearRect(canvas, width, prev);
      else if (prev.disposal === 3 && snapshot) canvas.set(snapshot);
    }
    if (info.disposal === 3) snapshot = canvas.slice();

    // 透明像素不动原有内容，这是 GIF 的合成规则，不是缺陷
    reader.decodeAndBlitFrameRGBA(i, canvas);
    frames.push({
      data: canvas.slice(),
      width,
      height,
      delay: info.delay,
    });
  }

  return { width, height, loop: reader.loopCount(), total, frames, truncated: limit < total };
}

/** 几毫秒一帧 → 总时长（秒）。delay 是 1/100 秒，0 表示"由播放器决定"，按 100ms 算 */
export function totalSeconds(frames) {
  let cs = 0;
  for (const f of frames) cs += f.delay > 0 ? f.delay : 10;
  return cs / 100;
}
