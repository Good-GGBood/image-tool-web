import { makeCanvas, ctx2d } from "../core/encode.js";

export function frameSize(docs, maxEdge) {
  let w = 0;
  let h = 0;
  for (const doc of docs) {
    w = Math.max(w, doc.width);
    h = Math.max(h, doc.height);
  }
  const k = Math.min(1, maxEdge / Math.max(w, h, 1));
  return { width: Math.max(1, Math.round(w * k)), height: Math.max(1, Math.round(h * k)) };
}

// 复用一张画布，透明补边。每隔一小段时间让浏览器处理取消、排序和重绘。
async function prepare(docs, options, signal, update) {
  const { width, height } = frameSize(docs, options.maxEdge);
  const canvas = makeCanvas(width, height);
  const ctx = ctx2d(canvas);
  const frames = [];
  let last = performance.now();
  try {
    for (const doc of docs) {
      signal.throwIfAborted();
      const k = Math.min(width / doc.width, height / doc.height);
      const w = Math.max(1, Math.round(doc.width * k));
      const h = Math.max(1, Math.round(doc.height * k));
      ctx.clearRect(0, 0, width, height);
      ctx.drawImage(doc.source, Math.round((width - w) / 2), Math.round((height - h) / 2), w, h);
      frames.push({ data: ctx.getImageData(0, 0, width, height).data, width, height });
      if (performance.now() - last > 16) {
        update("正在准备第 " + frames.length + " / " + docs.length + " 帧…");
        await new Promise(resolve => setTimeout(resolve, 0));
        last = performance.now();
      }
    }
    signal.throwIfAborted();
    update("正在编码 " + docs.length + " 帧…");
    return frames;
  } finally {
    canvas.width = canvas.height = 1;
  }
}

async function background(frames, options, signal) {
  if (typeof Worker !== "function") return null;
  let worker;
  let cancel;
  try {
    worker = new Worker(new URL("../workers/animation.js", import.meta.url), { type: "module", name: "image-animation" });
    return await new Promise(resolve => {
      cancel = () => resolve(null);
      signal.addEventListener("abort", cancel, { once: true });
      worker.onerror = event => { event.preventDefault(); resolve(null); };
      worker.onmessageerror = cancel;
      worker.onmessage = event => resolve(event.data);
      worker.postMessage({ frames, options }, frames.map(f => f.data.buffer));
    });
  } catch {
    return null;
  } finally {
    if (cancel) signal.removeEventListener("abort", cancel);
    worker?.terminate();
  }
}

export async function animationTask(docs, options, signal, update) {
  let frames = await prepare(docs, options, signal, update);
  signal.throwIfAborted();
  const message = await background(frames, options, signal);
  signal.throwIfAborted();
  if (message?.error) throw new Error(message.error);
  if (message) return message.result;
  // Worker 模块加载失败时，已经转移的像素缓冲不能重用。
  if (!frames[0].data.byteLength) frames = await prepare(docs, options, signal, update);
  const { encodeAnimation } = await import("../core/animation-output.js");
  signal.throwIfAborted();
  return encodeAnimation(frames, options);
}
