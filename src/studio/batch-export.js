// 「批量处理」和「套用到全部」共享文件命名、进度、取消与打包。
import { overridesForAll, stateFor } from "../core/applyall.js";
import { EXT } from "../core/encode.js";
import { formatBytes, parseBytes } from "../core/format.js";
import { batchNames, MAX_START } from "../core/batch-names.js";
import { exportImage } from "../core/pipeline.js";
import { createZip, zipNames } from "../core/zip.js";
import { el } from "../ui/dom.js";
import { field, group, hint, quickValues, FORMAT_LABEL } from "./controls.js";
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
    type: "text", maxlength: 64, placeholder: "留空沿用原名", oninput: rename,
  });
  const start = el("input", {
    type: "number", min: 0, max: MAX_START, step: 1, value: 1, required: true, oninput: rename,
  });
  const padding = el("select", { onchange: rename },
    el("option", { value: "auto", text: "自动" }),
    el("option", { value: "0", text: "不补零" }),
    ...[2, 3, 4, 5, 6].map(n => el("option", { value: n, text: n + " 位" })),
  );
  const original = el("input", { type: "checkbox", onchange: rename });
  const options = el("div.batch-numbering", { hidden: true },
    el("div.batch-fields", {}, field("起始编号", start), field("编号位数", padding)),
    el("label.ce-check", {}, original, el("span", { text: "编号后保留原文件名" })),
  );
  const summary = el("div.export-summary");
  const example = hint("");
  example.classList.add("batch-example");
  const edge = el("input", {
    type: "number", min: 1, step: 1, placeholder: "留空保持原尺寸", oninput: rename,
  });
  const sizes = quickValues(target.input, "常用体积上限", [
    ["", "不限"], ["100 KB", "100 KB"], ["500 KB", "500 KB"], ["1 MB", "1 MB"],
  ], v => v ? parseBytes(v) : "");
  const settings = group("输出文件",
    !apply && field("最大边长（像素）", edge),
    !apply && quickValues(edge, "常用最大边长", [
      ["", "原尺寸"], ["1080", "1080"], ["1920", "1920"], ["2560", "2560"],
    ]),
    field("统一编号前缀", prefix), options, example,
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
    return batchNames(count, {
      prefix: prefix.value, start: start.valueAsNumber, padding: padding.value, original: original.checked,
    });
  }
  function rename() {
    job.cancel();
    previewName();
  }
  function previewName() {
    const count = order?.length ?? ws.docs.length;
    options.hidden = !prefix.value.trim();
    start.disabled = options.hidden;
    const startInvalid = !start.disabled && !start.validity.valid;
    start.setAttribute("aria-invalid", String(startInvalid));
    edge.setAttribute("aria-invalid", String(!edge.validity.valid));
    const invalid = !count ? "请检查导出范围" : startInvalid ? "请检查起始编号"
      : !target.input.validity.valid ? "请检查体积上限" : !edge.validity.valid ? "请输入有效的最大边长" : "";
    summary.hidden = !ws.docs.length;
    summary.classList.toggle("is-bad", Boolean(invalid));
    summary.textContent = invalid || [count + " 张", FORMAT_LABEL[opts.format],
      opts.target ? "上限 " + formatBytes(opts.target) : null,
      edge.value ? "最长 " + edge.value + " px" : null].filter(Boolean).join(" · ");
    example.hidden = !count;
    if (!count) return;
    if (startInvalid) {
      example.textContent = "起始编号需要填写 0 到 " + MAX_START + " 之间的整数。";
      return;
    }
    const naming = numbering(count);
    const file = i => ws.docs[order?.[i] ?? i].file.name;
    const sample = Array.from({ length: Math.min(3, count) }, (_, i) => naming.entry(file(i), i, EXT[opts.format]));
    const names = zipNames(sample);
    example.textContent = "示例文件名 " + names.join("\n") +
      (count > names.length ? "\n等 " + count + " 张" : "") + "。重名时自动加序号。\n压缩包 " + naming.archive(file(0), apply);
  }

  const job = exportJob(ws, {
    title,
    valid() {
      if (range && !range.valid()) return false;
      if (!target.input.reportValidity() || (!apply && !edge.reportValidity()) || !start.reportValidity()) return false;
      if (!apply || canApply()) return true;
      ws.toast("当前没有可套用的效果，可用「批量处理」转格式。");
      return false;
    },
    async execute({ docs: all, signal, update }) {
      const docs = selected(all);
      const { format, quality, target: targetBytes } = opts;
      const naming = numbering(docs.length);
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
        entries.push({ name: naming.entry(doc.file.name, i, res.ext), blob: res.blob });
      }
      update("正在打包…", "取消打包");
      const zip = await createZip(entries, { signal });
      signal.throwIfAborted();
      const note = "已打包 " + entries.length + " 张，共 " + formatBytes(zip.size) +
        (missed ? "，其中 " + missed + " 张超过体积上限。" : "。");
      return { blob: zip, name: naming.archive(docs[0].file.name, apply), note };
    },
  });
  job.progress.classList.add("batch-progress");
  return { ...job, settings, sizes, summary, refreshSelection, optionsChanged: rename };
}
