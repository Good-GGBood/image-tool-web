import { makeCanvas, ctx2d } from "../core/encode.js";

/** 返回原列表中的下标。往返模式将首尾各放一次，循环接缝不会重复停留。 */
export function frameOrder(count, direction = "forward") {
  const indices = Array.from({ length: count }, (_, i) => i);
  if (direction === "reverse") indices.reverse();
  if (direction === "bounce") {
    for (let i = count - 2; i > 0; i--) indices.push(i);
  }
  return indices;
}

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

/** 只估算准备编码时保留的不同帧的 RGBA。输出、量化器和源图片另占内存。 */
export function frameBudget(items, maxEdge, pixelBudget = 80e6) {
  const { width, height } = frameSize(items, maxEdge);
  const pixels = items.length * width * height;
  let suggested = null;
  if (pixels > pixelBudget) {
    // 与面板长边滑杆使用同一档位。仍可能超出预算时，仅建议减小帧数。
    for (let edge = maxEdge - 20; edge >= 120; edge -= 20) {
      const size = frameSize(items, edge);
      if (items.length * size.width * size.height <= pixelBudget) {
        suggested = edge;
        break;
      }
    }
  }
  return { width, height, pixels, suggested, large: pixels > pixelBudget };
}

// 预览和成品走同一个画幅换算，先清掉上一帧再居中补透明边。
export function drawFrame(ctx, item, width, height, drawImage) {
  const k = Math.min(width / item.width, height / item.height);
  const w = Math.max(1, Math.round(item.width * k));
  const h = Math.max(1, Math.round(item.height * k));
  ctx.clearRect(0, 0, width, height);
  drawImage(ctx, item, Math.round((width - w) / 2), Math.round((height - h) / 2), w, h);
}

// 复用一张画布。每隔一小段时间让浏览器处理取消、排序和重绘。
async function prepare(docs, options, signal, update, drawImage) {
  const { width, height } = frameSize(docs, options.maxEdge);
  const canvas = makeCanvas(width, height);
  const ctx = ctx2d(canvas);
  const frames = [];
  const rendered = new Map();
  let last = performance.now();
  try {
    for (const doc of docs) {
      signal.throwIfAborted();
      // 往返序列的回程直接引用对应去程的像素。不同文档即使同名也分别处理。
      if (!rendered.has(doc)) {
        drawFrame(ctx, doc, width, height, drawImage);
        rendered.set(doc, { data: ctx.getImageData(0, 0, width, height).data, width, height });
      }
      frames.push(rendered.get(doc));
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
      worker.postMessage({ frames, options }, [...new Set(frames.map(f => f.data.buffer))]);
    });
  } catch {
    return null;
  } finally {
    if (cancel) signal.removeEventListener("abort", cancel);
    worker?.terminate();
  }
}

export async function animationTask(docs, options, signal, update, drawImage) {
  let frames = await prepare(docs, options, signal, update, drawImage);
  signal.throwIfAborted();
  const message = await background(frames, options, signal);
  signal.throwIfAborted();
  if (message?.error) throw new Error(message.error);
  if (message) return message.result;
  // Worker 模块加载失败时，已经转移的像素缓冲不能重用。
  if (!frames[0].data.byteLength) frames = await prepare(docs, options, signal, update, drawImage);
  const { encodeAnimation } = await import("../core/animation-output.js");
  signal.throwIfAborted();
  return encodeAnimation(frames, options);
}
