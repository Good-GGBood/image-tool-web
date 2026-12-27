import { el } from "../ui/dom.js";
import { primaryBtn } from "./controls.js";
import { download } from "./workspace.js";

/** 多图和分块工具一次只跑一个导出。最终下载前再检查一次，避免列表已变动仍下发旧文件。 */
export function exportJob(ws, { title, minDocs = 1, maxDocs = Infinity, valid, execute }) {
  let active = null;
  const button = primaryBtn(title, start);
  button.dataset.ownState = "true";
  const progress = el("div.hint.export-progress", { role: "status", hidden: true });

  function update(message) {
    progress.textContent = message;
    progress.hidden = !message;
  }
  function sync() {
    button.disabled = active ? active.signal.aborted : ws.docs.length < minDocs || ws.docs.length > maxDocs;
    button.lastChild.textContent = active ? (active.signal.aborted ? "正在取消…" : "取消导出") : title;
  }
  function cancel() {
    if (active) active.abort();
    else update("");
    sync();
  }
  async function start() {
    if (active) { cancel(); return; }
    if (ws.docs.length < minDocs || ws.docs.length > maxDocs || (valid && !valid())) return;
    active = new AbortController();
    const { signal } = active;
    sync();
    update("正在准备…");
    ws.status.show("正在导出…");
    try {
      const result = await execute({ docs: ws.docs.slice(), signal, update });
      signal.throwIfAborted();
      download(result.blob, result.name);
      update(result.note);
    } catch (error) {
      update(signal.aborted ? "已取消，未下载文件。" : "导出失败，" + (error.message || error));
      if (!signal.aborted) ws.toast(progress.textContent, { type: "error" });
    } finally {
      active = null;
      sync();
      ws.status.done();
    }
  }

  const off = ["load", "docs", "select"].map(event => ws.on(event, cancel));
  sync();
  return {
    button, progress,
    dispose() {
      off.forEach(unsubscribe => unsubscribe());
      cancel();
    },
  };
}
