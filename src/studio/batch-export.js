// 「批量处理」和「套用到全部」共享文件命名、进度、取消与打包。
import { overridesForAll, stateFor } from "../core/applyall.js";
import { EXT } from "../core/encode.js";
import { baseName, formatBytes, stripExt } from "../core/format.js";
import { exportImage } from "../core/pipeline.js";
import { createZip, zipNames } from "../core/zip.js";
import { el } from "../ui/dom.js";
import { field, group, hint } from "./controls.js";
import { exportJob } from "./export-job.js";
import { applySource, batchSource } from "./batch-source.js";
import { effectOptsOf } from "./workspace.js";

/** ZIP 与 PDF 使用同一张编辑参数表和坐标换算。 */
export function exportDocument(ws, doc, edited, params, maxEdge = 0) {
  if (!edited) return exportImage(doc.source, stateFor(doc, { resize: { maxEdge } }), params);
  const { state, edits } = batchSource(ws, doc, maxEdge);
  const options = edits ? { ...effectOptsOf(edits, params), signal: params.signal } : params;
  return exportImage(doc.source, state, options);
}

export function batchExport(ws, { opts, target, canApply, range }) {
  const apply = !!canApply;
  const title = apply ? "套用到全部并下载 ZIP" : "处理并下载 ZIP";
  const prefix = el("input", {
    type: "text", maxlength: 64, placeholder: "留空沿用原名", oninput: previewName,
  });
  const example = hint("");
  const edge = el("input", { type: "number", min: 1, step: 1, placeholder: "留空保持原尺寸" });
  const settings = group("输出文件",
    !apply && field("最大边长（像素）", edge),
    field("统一编号前缀", prefix), example,
  );

  let order;
  function selected(docs) {
    return order ? order.map(i => docs[i]) : docs;
  }

  function refreshSelection() {
    order = range?.read(ws.docs.length);
    previewName();
    return selected(ws.docs);
  }

  function numbering(count) {
    const value = prefix.value.trim().replace(/[\\/]/g, "_");
    const digits = Math.max(3, String(count).length);
    return (name, i) => value ? value + "-" + String(i + 1).padStart(digits, "0") : stripExt(baseName(name)) || "image";
  }
  function previewName() {
    const count = order?.length ?? ws.docs.length;
    example.hidden = !count;
    if (!count) return;
    const first = numbering(count)(ws.docs[order?.[0] ?? 0].file.name, 0);
    const [name] = zipNames([first + "." + EXT[opts.format]]);
    example.textContent = "示例文件名 " + name + "。重名时自动加序号。";
  }

  const job = exportJob(ws, {
    title,
    valid() {
      if (range && !range.valid()) return false;
      if (!target.input.reportValidity() || (!apply && !edge.reportValidity())) return false;
      if (!apply || canApply()) return true;
      ws.toast("当前没有可套用的效果，可用「批量处理」转格式。");
      return false;
    },
    async execute({ docs: all, signal, update }) {
      const docs = selected(all);
      const { format, quality, target: targetBytes } = opts;
      const nameOf = numbering(docs.length);
      const perImage = !apply && opts.edited;
      const maxEdge = edge.value ? edge.valueAsNumber : 0;
      const state = apply ? structuredClone(ws.state) : null;
      const placement = { keepRegions: opts.keepRegions, keepCrop: opts.keepCrop };
      const params = { format, quality, targetBytes, signal };
      const entries = [];
      let missed = 0;
      const effects = apply ? { ...effectOptsOf(ws, params, overridesForAll()), signal } : null;
      for (const [i, doc] of docs.entries()) {
        signal.throwIfAborted();
        update("正在处理 " + doc.file.name, "取消处理（" + (i + 1) + " / " + docs.length + "）");
        const source = apply && applySource(ws, doc, state, placement);
        const res = apply
          ? await exportImage(doc.source, source.state, { ...effects, regions: source.regions })
          : await exportDocument(ws, doc, perImage, params, maxEdge);
        signal.throwIfAborted();
        if (!res.reached) missed++;
        entries.push({ name: nameOf(doc.file.name, i) + "." + res.ext, blob: res.blob });
      }
      update("正在打包…", "取消打包");
      const zip = await createZip(entries, { signal });
      signal.throwIfAborted();
      const base = stripExt(baseName(docs[0].file.name)) || "images";
      const note = "已打包 " + entries.length + " 张，共 " + formatBytes(zip.size) +
        (missed ? "，其中 " + missed + " 张超过体积上限。" : "。");
      return { blob: zip, name: base + (apply ? "-applied.zip" : "-batch.zip"), note };
    },
  });
  job.progress.classList.add("batch-progress");
  return { ...job, settings, previewName, refreshSelection };
}
