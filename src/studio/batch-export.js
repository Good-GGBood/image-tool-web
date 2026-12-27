// 「批量处理」和「套用到全部」共享文件命名、进度、取消与打包。
import { overridesForAll, stateFor } from "../core/applyall.js";
import { EXT } from "../core/encode.js";
import { baseName, formatBytes, stripExt } from "../core/format.js";
import { exportImage } from "../core/pipeline.js";
import { createZip, zipNames } from "../core/zip.js";
import { el } from "../ui/dom.js";
import { field, group, hint, primaryBtn } from "./controls.js";
import { download, effectOptsOf } from "./workspace.js";

export function batchExport(ws, { opts, target, canApply }) {
  const apply = !!canApply;
  const title = apply ? "套用到全部并下载 ZIP" : "全部处理并下载 ZIP";
  const button = primaryBtn(title, run);
  const progress = el("div.hint.batch-progress", { role: "status", hidden: true });
  const prefix = el("input", {
    type: "text", maxlength: 64, placeholder: "留空沿用原名", oninput: previewName,
  });
  const example = hint("");
  const edge = el("input", { type: "number", min: 1, step: 1, placeholder: "留空保持原尺寸" });
  const settings = group("输出文件",
    !apply && field("最大边长（像素）", edge),
    field("统一编号前缀", prefix), example,
  );

  let active = null;
  function numbering() {
    const value = prefix.value.trim().replace(/[\\/]/g, "_");
    const digits = Math.max(3, String(ws.docs.length).length);
    return (name, i) => value ? value + "-" + String(i + 1).padStart(digits, "0") : stripExt(baseName(name)) || "image";
  }
  function previewName() {
    const first = numbering()(ws.docs[0]?.file.name || "image", 0);
    const [name] = zipNames([first + "." + EXT[opts.format]]);
    example.textContent = "示例文件名 " + name + "。重名时自动加序号。";
  }
  previewName();

  function cancel() {
    if (!active || active.signal.aborted) return;
    active.abort();
    button.lastChild.textContent = "正在取消…";
  }

  async function run() {
    if (active) { cancel(); return; }
    if (!ws.docs.length || !target.input.reportValidity() || (!apply && !edge.reportValidity())) return;
    if (apply && !canApply()) { ws.toast("当前没有可套用的效果，可用「批量处理」转格式。"); return; }

    // 冻结本次导出的列表和所有用户输入；切图、重排或关闭面板时停止，不下载残缺文件。
    const docs = ws.docs.slice();
    const { format, quality, target: targetBytes } = opts;
    const nameOf = numbering();
    const state = apply ? structuredClone(ws.state) : { resize: edge.value ? { maxEdge: edge.valueAsNumber } : null };
    active = new AbortController();
    const { signal } = active;
    const params = { format, quality, targetBytes };
    const entries = [];
    let missed = 0;
    progress.hidden = false;
    ws.status.show("正在处理 " + docs.length + " 张图片…");
    try {
      const effects = apply ? effectOptsOf(ws, params, overridesForAll()) : params;
      for (const [i, doc] of docs.entries()) {
        signal.throwIfAborted();
        button.lastChild.textContent = "取消处理（" + (i + 1) + " / " + docs.length + "）";
        progress.textContent = "正在处理 " + doc.file.name;
        const res = await exportImage(doc.source, stateFor(doc, state), { ...effects, signal });
        signal.throwIfAborted();
        if (!res.reached) missed++;
        entries.push({ name: nameOf(doc.file.name, i) + "." + res.ext, blob: res.blob });
      }
      button.lastChild.textContent = "取消打包";
      progress.textContent = "正在打包…";
      const zip = await createZip(entries, { signal });
      signal.throwIfAborted();
      const base = stripExt(baseName(docs[0].file.name)) || "images";
      download(zip, base + (apply ? "-applied.zip" : "-batch.zip"));
      progress.textContent = "已打包 " + entries.length + " 张，共 " + formatBytes(zip.size) +
        (missed ? "，其中 " + missed + " 张超过体积上限。" : "。");
    } catch (err) {
      progress.textContent = signal.aborted ? "已取消，未下载文件。" : "导出失败，" + (err.message || err);
      if (!signal.aborted) ws.toast(progress.textContent, { type: "error" });
      else if (!button.isConnected) ws.toast("已取消批量导出");
    } finally {
      active = null;
      button.lastChild.textContent = title;
      ws.status.done();
    }
  }

  const off = ws.on("docs", () => { cancel(); previewName(); });
  return { settings, progress, button, previewName, dispose() { off(); cancel(); } };
}
