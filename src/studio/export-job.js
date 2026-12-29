import { el } from "../ui/dom.js";
import { primaryBtn } from "./controls.js";
import { download } from "./workspace.js";

/** 多图和分块工具一次只跑一个导出。最终下载前再检查一次，避免列表已变动仍下发旧文件。 */
export function exportJob(ws, { title, minDocs = 1, maxDocs = Infinity, enabled = () => true, valid, execute }) {
  let active = null;
  let disposed = false;
  const label = typeof title === "function" ? title : () => title;
  const button = primaryBtn(label(), start);
  button.dataset.ownState = "true";
  const progress = el("div.hint.export-progress", { role: "status", hidden: true });

  function update(message) {
    progress.textContent = message;
    progress.hidden = !message;
  }
  function ready() {
    return ws.docs.length >= minDocs && ws.docs.length <= maxDocs && enabled();
  }
  function sync() {
    button.disabled = disposed || (!active && !ready());
    button.lastChild.textContent = active ? "取消导出" : label();
  }
  function finish(controller) {
    if (active !== controller) return;
    active = null;
    sync();
    ws.status.done();
  }
  function cancel() {
    if (!active) {
      update("");
      sync();
      return;
    }
    // 原生编码可能稍后才返回，先释放按钮与进度。旧回调不能触碰下一次导出。
    const controller = active;
    finish(controller);
    update("已取消，未下载文件。");
    controller.abort();
  }
  async function start() {
    if (disposed) return;
    if (active) { cancel(); return; }
    if (!ready() || (valid && !valid())) return;
    const controller = new AbortController();
    active = controller;
    const { signal } = controller;
    function report(message, cancelLabel) {
      if (active !== controller) return;
      update(message);
      if (cancelLabel) button.lastChild.textContent = cancelLabel;
    }
    sync();
    update("正在准备…");
    ws.status.show("正在导出…");
    try {
      const result = await execute({ docs: ws.docs.slice(), signal, update: report });
      signal.throwIfAborted();
      // 批量清理可能全部跳过，只显示处理结果。
      if (!result.skipped) download(result.blob, result.name);
      report(result.note);
    } catch (error) {
      if (signal.aborted || active !== controller) return;
      report("导出失败，" + (error.message || error));
      ws.toast(progress.textContent, { type: "error" });
    } finally {
      finish(controller);
    }
  }

  const off = ["load", "docs", "select"].map(event => ws.on(event, cancel));
  sync();
  return {
    button, progress, cancel, sync,
    dispose() {
      disposed = true;
      off.forEach(unsubscribe => unsubscribe());
      cancel();
    },
  };
}
