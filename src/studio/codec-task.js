// Worker 创建或加载失败时在原线程执行。编码本身报错直接交给面板，避免重复昂贵的工作。
async function background(kind, input, signal) {
  if (typeof Worker !== "function" || typeof OffscreenCanvas !== "function" ||
      typeof createImageBitmap !== "function") return null;
  let source;
  let worker;
  try {
    source = kind === "oxipng" ? input : await createImageBitmap(input);
    if (signal.aborted) return null;
    worker = new Worker(new URL("../workers/recode.js", import.meta.url), { type: "module", name: "image-recode" });
    return await new Promise(resolve => {
      signal.addEventListener("abort", () => resolve(null), { once: true });
      worker.onmessage = event => resolve(event.data);
      worker.onmessageerror = () => resolve(null);
      worker.onerror = event => { event.preventDefault(); resolve(null); };
      worker.postMessage({ kind, source }, kind === "oxipng" ? [] : [source]);
    });
  } catch {
    return null;
  } finally {
    worker?.terminate();
    source?.close?.();
  }
}

async function run(kind, input, signal) {
  const message = await background(kind, input, signal);
  signal.throwIfAborted();
  if (message?.error) throw new Error(message.error);
  if (message) return message.result;
  const { recode } = await import("../core/recode.js");
  return recode(kind, input, signal);
}

/** 每个面板只保留一个任务。销毁后不能再把旧图的结果写入当前工作区。 */
export function codecTask(ws, calcBtn, goBtn, sync) {
  let active = null;
  const label = calcBtn.textContent;
  calcBtn.dataset.ownState = "true";
  goBtn.dataset.ownState = "true";
  function cancel() {
    if (!active) return;
    active.abort();
    active = null;
    ws.status.done();
    calcBtn.textContent = label;
    sync();
  }
  async function start(kind, input, accept) {
    if (active || !ws.doc) return;
    const doc = ws.doc;
    const controller = new AbortController();
    active = controller;
    const name = kind === "jpeg" ? "mozjpeg" : kind === "png" ? "PNG" : "oxipng";
    ws.status.show("正在编码 " + name + "…");
    calcBtn.textContent = "取消计算";
    sync();
    try {
      const result = await run(kind, input(), controller.signal);
      if (!controller.signal.aborted && doc === ws.doc) accept(result);
    } catch (error) {
      if (!controller.signal.aborted) ws.toast(name + " 编码失败，" + error.message, { type: "error" });
    } finally {
      if (active === controller) cancel();
    }
  }
  return { start, cancel, busy: () => active !== null };
}
