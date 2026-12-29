// 多图与版式类工具：切图 / 拼接 / 转 PDF / 批量。
// 它们都吃左边那份图片列表 —— 单图工具改的是"当前这张"，这里吃的是"全部"。

import { el } from "../../ui/dom.js";
import { formatBytes, stripExt, baseName } from "../../core/format.js";
import { createZip } from "../../core/zip.js";
import { exportImage, renderToCanvas } from "../../core/pipeline.js";
import { outputSize } from "../../core/transform.js";
import { effectOptsOf } from "../workspace.js";
import { createPdfBlob, SIZES } from "../../core/pdf.js";
import { DEFAULT as SPLIT_DEFAULT, PRESETS as SPLIT_PRESETS, clampCount, sliceGrid, computeSlices, splitLines, sliceName } from "../../core/split.js";
import { MODES, ALIGNS, FITS, DEFAULT as STITCH_DEFAULT, computeLayout, stitchSize } from "../../core/stitch.js";
import { makeCanvas, ctx2d, encodeCanvas, supportsFormat, EXT } from "../../core/encode.js";
import { HARD_MAX_PIXELS } from "../../core/decode.js";
import { paintStitch, releaseStitchInputs, stitchInputs } from "../stitch-source.js";
import { exportJob } from "../export-job.js";
import { batchExport, exportDocument } from "../batch-export.js";
import { pageRange } from "../../core/page-range.js";
import { maskCount } from "../batch-source.js";
import {
  field, group, chips, seg, slider, formatSeg, statRow, hint, targetSizeControl,
} from "../controls.js";

const IMG_FORMATS = ["png", "jpeg", "webp", "gif"];
const SLICE_FORMATS = ["png", "jpeg", "webp", "avif", "gif"];

/* ---------------- 切图 ---------------- */

export function splitPanel(ws) {
  return {
    title: "切图",
    desc: "按行列切成小块，打包成一个 ZIP。九宫格、长图分段都行。",
    build() {
      const opts = { ...SPLIT_DEFAULT, format: "png", quality: 0.92, edited: true };
      const info = el("div.stats");
      const overlay = ws.overlay("split");
      const source = seg([[true, "当前成品"], [false, "原始图片"]], true, edited => {
        if (opts.edited === edited) return;
        job.cancel();
        opts.edited = edited;
        onLoad();
      });
      source.setAttribute("aria-label", "图片来源");
      const note = hint("");
      function size() {
        if (!ws.doc) return { width: 12, height: 12 };
        return opts.edited ? outputSize(ws.state) : ws.doc;
      }

      const cols = slider({
        min: 1, max: 12, value: opts.cols, format: (v) => `${v} 列`,
        onInput: (v) => { opts.cols = clampCount(v); refresh(); },
      });
      const rows = slider({
        min: 1, max: 12, value: opts.rows, format: (v) => `${v} 行`,
        onInput: (v) => { opts.rows = clampCount(v); refresh(); },
      });

      const presetBox = chips(SPLIT_PRESETS.map((p) => [p.key, p.label]), "3x3", (key) => {
        const p = SPLIT_PRESETS.find((x) => x.key === key);
        opts.cols = p.cols;
        opts.rows = p.rows;
        cols.set(p.cols);
        rows.set(p.rows);
        presetBox.set(key);
        refresh();
      });

      const q = slider({ min: 30, max: 95, value: 92, format: (v) => `${v}%`, onInput: (v) => { opts.quality = v / 100; } });
      const qualityField = field("质量", q.input, q.out);
      qualityField.hidden = true;

      const fmtSeg = formatSeg(SLICE_FORMATS, opts.format, (f) => {
        opts.format = f;
        qualityField.hidden = f === "png" || f === "gif";
      });

      function paintLines() {
        if (!ws.doc) return;
        const { width, height } = size();
        overlay.paint(splitLines(opts.cols, opts.rows, width, height));
      }
      function refresh() {
        const { width: w, height: h } = size();
        const grid = sliceGrid(w, h, opts);
        cols.input.max = String(Math.min(12, w));
        rows.input.max = String(Math.min(12, h));
        cols.set(grid.cols);
        rows.set(grid.rows);
        presetBox.set(grid.cols + "x" + grid.rows);
        if (!ws.doc) { info.replaceChildren(statRow("提示", "先选一张图片")); overlay.clear(); return; }
        paintLines();
        const slices = computeSlices(w, h, grid);
        const first = slices[0];
        const uniform = slices.every(s => s.w === first.w && s.h === first.h);
        const box = first.w + " × " + first.h + (uniform ? "" : " 附近");
        info.replaceChildren(
          statRow("块数", slices.length + " 块（" + grid.cols + " × " + grid.rows + "）"),
          statRow("每块尺寸", box),
          statRow("切分尺寸", w + " × " + h),
        );
        if (grid.cols !== opts.cols || grid.rows !== opts.rows) info.append(statRow("提示", "已按像素数减少行列，避免空切片"));
      }

      const job = exportJob(ws, {
        title: "切开并下载 ZIP",
        async execute({ signal, update }) {
          const doc = ws.doc;
          const { width, height } = size();
          const grid = sliceGrid(width, height, opts);
          const slices = computeSlices(width, height, grid);
          const base = stripExt(baseName(doc.file.name)) || "image";
          const { format, quality, edited } = opts;
          const entries = [];
          if (!(await supportsFormat(format))) throw new Error("当前浏览器不支持这个格式，请换一种格式");
          signal.throwIfAborted();
          // 先渲染整张成品，避免水印重复、跨切线的遮挡错位以及滤镜在边界处断开。
          // 未编辑的文档直接按源图裁切，省去一张全尺寸画布。
          let finished;
          try {
            if (edited && (doc.edited || ws.regions.length)) {
              if (width * height > HARD_MAX_PIXELS) throw new Error("成品像素过多，请先缩小图片尺寸");
              update("正在生成切分用的成品…");
              finished = renderToCanvas(doc.source, ws.state, effectOptsOf(ws, {})).canvas;
            }
            for (const [i, s] of slices.entries()) {
              signal.throwIfAborted();
              update("正在切分第 " + (i + 1) + " / " + slices.length + " 块…");
              const res = await exportImage(finished ?? doc.source, {
                crop: { x: s.x, y: s.y, w: s.w, h: s.h }, rotate: 0, flipH: false, flipV: false, resize: null,
              }, { format, quality, signal });
              entries.push({ name: sliceName(base, s, grid.cols, grid.rows) + "." + res.ext, blob: res.blob });
            }
          } finally {
            if (finished) finished.width = finished.height = 0;
          }
          signal.throwIfAborted();
          update("正在打包…");
          const blob = await createZip(entries, { signal });
          return {
            blob, name: base + "-" + grid.cols + "x" + grid.rows + ".zip",
            note: "已打包 " + entries.length + " 块，共 " + formatBytes(blob.size),
          };
        },
      });

      const onLoad = () => {
        ws.warnIfOriginal(!opts.edited && !!ws.regions.length, "原始图片会导出打码前的内容。需要保留遮挡时请选择「当前成品」。");
        note.textContent = opts.edited ? "保留裁剪、旋转、打码和调色等单图编辑。" : "仅切分原始图片，忽略画布编辑。";
        ws.setPreviewMode(opts.edited ? "output" : "original");
        ws.showOverlay("split");
        ws.render();
        refresh();
      };
      const offLoad = ws.on("load", onLoad);
      const offSelect = ws.on("select", onLoad);
      const offPreview = ws.on("preview", paintLines);

      onLoad();

      return {
        nodes: [
          group("图片来源", source, note),
          group("预设", presetBox),
          group("行列", field("列数", cols.input, cols.out), field("行数", rows.input, rows.out)),
          group("输出格式", fmtSeg, qualityField),
          group("尺寸", info, job.progress, job.button),
        ],
        dispose() {
          job.dispose();
          offLoad();
          offSelect();
          offPreview();
          ws.hideOverlays();
          ws.setPreviewMode("output");
        },
      };
    },
  };
}

/* ---------------- 拼接 ---------------- */

export function stitchPanel(ws) {
  return {
    title: "拼接",
    desc: "把列表中所有图按顺序拼成一张：竖着连、横着排，或者摆成网格。",
    build() {
      const opts = { ...STITCH_DEFAULT, format: "png", quality: 0.92, bg: "#ffffff" };
      const info = el("div.stats");
      const orderHost = el("div.batch-list");
      let items = [];
      let inputError = "";
      const source = sourcePicker(ws, opts, () => { job.cancel(); onDocs(); });

      const modeSeg = seg(MODES.map((m) => [m.key, m.label]), opts.mode, (m) => {
        opts.mode = m;
        // 换方向要重置尺寸基准，否则竖排设的 1080 会带到横排去
        opts.cellW = 0;
        opts.cellH = 0;
        sizeChips.set(0);
        syncFields();
        draw();
        refresh();
      });

      const colsInput = el("input", {
        type: "number", min: "1", max: "12", required: true, value: String(opts.cols),
        oninput: () => { opts.cols = Math.max(1, Math.min(12, Number(colsInput.value) || 2)); draw(); refresh(); },
      });
      const colsField = field("每行几张", colsInput);

      const fitSeg = seg(FITS.map((f) => [f.key, f.label]), opts.fit, (f) => { opts.fit = f; draw(); });
      const fitField = field("填充", fitSeg);

      const gap = slider({
        min: 0, max: 80, value: opts.gap, format: (v) => `${v} px`,
        onInput: (v) => { opts.gap = v; draw(); refresh(); },
      });
      const pad = slider({
        min: 0, max: 80, value: opts.padding, format: (v) => `${v} px`,
        onInput: (v) => { opts.padding = v; draw(); refresh(); },
      });

      const EDGES = [[0, "原始"], [1080, "1080"], [1280, "1280"], [1920, "1920"]];
      const sizeChips = chips(EDGES, 0, (edge) => {
        if (opts.mode === "horizontal") { opts.cellH = edge; opts.cellW = 0; }
        else { opts.cellW = edge; opts.cellH = 0; }
        draw();
        refresh();
      });

      const alignSeg = seg(ALIGNS.map((a) => [a.key, a.label]), opts.align, (a) => { opts.align = a; draw(); });
      const alignField = field("对齐", alignSeg);

      const q = slider({ min: 30, max: 95, value: 92, format: (v) => `${v}%`, onInput: (v) => { opts.quality = v / 100; } });
      const qualityField = field("质量", q.input, q.out);
      qualityField.hidden = true;

      const maxEdge = el("input", {
        type: "number", min: 1, step: 1, placeholder: "留空保持拼接尺寸",
        oninput: () => { draw(); refresh(); },
      });
      const overBudget = `成品超过 ${HARD_MAX_PIXELS / 1e6} MP，请缩小成品最大边长后再导出。`;
      function output(layout) {
        return stitchSize(layout,
          maxEdge.value && maxEdge.validity.valid ? maxEdge.valueAsNumber : Infinity);
      }
      function background() {
        return opts.bg === "transparent" && opts.format === "jpeg" ? "#ffffff" : opts.bg;
      }
      const fmtSeg = formatSeg(IMG_FORMATS, opts.format, (f) => {
        opts.format = f;
        qualityField.hidden = f === "png" || f === "gif";
        draw();
        refresh();
      });

      const bgBox = el("div.chips");
      for (const c of ["#ffffff", "#000000", "#0a0c11", "transparent"]) {
        const b = c === "transparent"
          ? el("button.chip", { type: "button", text: "透明", "aria-pressed": "false" })
          : el("button.chip.chip-color", {
            type: "button", "aria-label": "背景 " + c, "aria-pressed": String(opts.bg === c), style: { background: c },
          });
        b.addEventListener("click", () => {
          opts.bg = c;
          for (const n of bgBox.children) n.setAttribute("aria-pressed", String(n === b));
          draw();
          refresh();
        });
        bgBox.append(b);
      }

      function syncFields() {
        colsField.hidden = opts.mode !== "grid";
        fitField.hidden = opts.mode !== "grid";
        alignField.hidden = opts.mode === "grid";
        alignSeg.firstChild.textContent = opts.mode === "horizontal" ? "靠上" : "靠左";
        alignSeg.lastChild.textContent = opts.mode === "horizontal" ? "靠下" : "靠右";
      }

      function draw() {
        const layout = computeLayout(items, opts);
        const size = output(layout);
        ws.drawCustom = () => {
          if (!items.length || !layout.cells.length) {
            ws.canvas.width = ws.canvas.height = 0;
            return;
          }
          const boxW = Math.max(80, ws.stage.clientWidth - 40);
          const boxH = Math.max(80, ws.stage.clientHeight - 40);
          const k = Math.min(1, boxW / size.width, boxH / size.height);
          const c = ws.canvas;
          c.width = Math.max(1, Math.round(size.width * k));
          c.height = Math.max(1, Math.round(size.height * k));
          c.style.width = c.width + "px";
          c.style.height = c.height + "px";
          const ctx = c.getContext("2d");
          c.classList.toggle("preview-grid", background() === "transparent");
          paintStitch(ctx, items, layout, c.width, c.height, background(), true);
          ws.preview = { width: c.width, height: c.height, out: { width: size.width, height: size.height }, scale: k };
        };
        ws.render();
      }

      function renderOrder() {
        orderHost.replaceChildren();
        if (!ws.docs.length) {
          orderHost.append(el("div.doc-empty", { text: "还没有图片 —— 先拖几张图到画布上" }));
          return;
        }
        ws.docs.forEach((d, i) => {
          const size = items[i] ?? d;
          const up = el("button.doc-del", { type: "button", text: "↑", title: "往前挪", "aria-label": `把 ${d.file.name} 往前挪` });
          const down = el("button.doc-del", { type: "button", text: "↓", title: "往后挪", "aria-label": `把 ${d.file.name} 往后挪` });
          up.disabled = i === 0;
          down.disabled = i === ws.docs.length - 1;
          up.addEventListener("click", (e) => { e.stopPropagation(); move(i, i - 1); });
          down.addEventListener("click", (e) => { e.stopPropagation(); move(i, i + 1); });
          orderHost.append(el("div.batch-row", {},
            el("span.batch-name", { text: `${i + 1}. ${d.file.name}` }),
            el("span.batch-size", { text: `${size.width} × ${size.height}` }),
            up, down,
          ));
        });
      }

      function move(from, to) {
        if (to < 0 || to >= ws.docs.length) return;
        const order = ws.docs.map((_, i) => i);
        order.splice(to, 0, order.splice(from, 1)[0]);
        ws.reorderDocs(order);
      }

      function refresh() {
        if (inputError) {
          info.replaceChildren(hint(inputError));
          return;
        }
        const layout = computeLayout(items, opts);
        if (!ws.docs.length) {
          info.replaceChildren(statRow("提示", "先拖几张图片进来"));
          return;
        }
        const size = output(layout);
        const mp = size.width * size.height / 1e6;
        info.replaceChildren(
          statRow("输出尺寸", size.width + " × " + size.height),
          statRow("拼入", ws.docs.length + " 张"),
          statRow("总像素", mp.toFixed(1) + " MP"),
        );
        if (size.scale < 1) info.append(statRow("缩放前", layout.width + " × " + layout.height));
        if (size.suggested) {
          const { width, height } = size.suggested;
          info.append(
            statRow("单张画布约占", formatBytes(size.width * size.height * 4)),
            hint(size.blocked ? overBudget : "尺寸较大，部分浏览器可能无法导出。"),
            el("button.btn.btn-ghost", {
              type: "button", text: `缩小到 ${width} × ${height}`,
              onclick() {
                maxEdge.value = String(Math.max(width, height));
                draw();
                refresh();
                maxEdge.focus();
              },
            }),
          );
        }
        if (opts.bg === "transparent" && opts.format === "jpeg") info.append(statRow("背景", "JPG 不支持透明，将使用白底"));
      }

      const job = exportJob(ws, {
        title: "拼接并下载",
        valid() {
          if (inputError) { ws.toast(inputError, { type: "error" }); return false; }
          if (output(computeLayout(items, opts)).blocked) {
            ws.toast(overBudget, { type: "error" });
            maxEdge.focus();
            return false;
          }
          return maxEdge.reportValidity() && (opts.mode !== "grid" || colsInput.reportValidity());
        },
        async execute({ docs, signal, update }) {
          const inputs = stitchInputs(ws, docs, opts.edited);
          const layout = computeLayout(inputs, opts);
          const { width, height } = output(layout);
          const { format, quality } = opts;
          const bg = background();
          const base = stripExt(baseName(docs[0].file.name)) || "image";
          update("正在拼接…");
          if (!(await supportsFormat(format))) throw new Error("当前浏览器不支持这个格式，请换一种格式");
          signal.throwIfAborted();
          // 直接在成品尺寸的画布上拼接，省去原尺寸中间图以及再走单图管线的一份画布。
          const canvas = makeCanvas(width, height);
          try {
            paintStitch(ctx2d(canvas), inputs, layout, width, height, bg);
            const blob = await encodeCanvas(canvas, { format, quality });
            return { blob, name: base + "-stitch." + EXT[format], note: "已导出 " + formatBytes(blob.size) };
          } finally {
            canvas.width = canvas.height = 1;
          }
        },
      });

      function onDocs() {
        source.sync();
        releaseStitchInputs(items);
        inputError = "";
        try {
          items = stitchInputs(ws, ws.docs, opts.edited);
        } catch (error) {
          items = [];
          inputError = error.message;
        }
        renderOrder();
        draw();
        refresh();
      }
      const offDocs = ws.on("docs", onDocs);
      const offLoad = ws.on("load", onDocs);

      const offSelect = ws.on("select", onDocs);
      syncFields();
      onDocs();

      return {
        keepOnDocChange: true,
        nodes: [
          source.node,
          group("顺序", hint("按这个顺序拼。↑ ↓ 调整位置。"), orderHost),
          group("拼接方式", modeSeg, colsField, fitField, field("间距", gap.input, gap.out), field("留白", pad.input, pad.out)),
          group("统一尺寸", sizeChips, alignField),
          group("输出", fmtSeg, qualityField, field("背景", bgBox), field("成品最大边长（像素）", maxEdge)),
          group("尺寸", info, job.progress, job.button),
        ],
        dispose() {
          job.dispose();
          offDocs();
          offLoad();
          offSelect();
          releaseStitchInputs(items);
          ws.drawCustom = null;
          ws.render();
        },
      };
    },
  };
}

/** 只有显式选择原图才可在有遮挡时覆盖自动选择。 */
function sourcePicker(ws, opts, cancel) {
  let chosen = false;
  const note = hint("");
  const control = seg([[false, "列表原图"], [true, "各自编辑"]], false, edited => {
    chosen = true;
    if (opts.edited === edited) return;
    opts.edited = edited;
    sync();
    cancel();
  });
  control.setAttribute("aria-label", "图片来源");

  function sync() {
    const masked = maskCount(ws);
    if (!ws.docs.length) chosen = false;
    if (!chosen) opts.edited = masked > 0;
    control.set(opts.edited);
    ws.warnIfOriginal(!opts.edited, "「列表原图」会导出打码前的图片。需要保留遮挡时，请选择「各自编辑」。");
    note.textContent = opts.edited
      ? "保留每张图各自的裁剪、打码、调色等单图编辑。未编辑的图按原图处理。"
      : "忽略画布编辑，包括裁剪和打码。仅使用原文件。";
    return masked;
  }
  return { node: group("图片来源", control, note), sync };
}

/* ---------------- 转 PDF ---------------- */

export function topdfPanel(ws) {
  return {
    title: "转 PDF",
    desc: "每张图排成一页。可按列表顺序导出，也可指定页码和顺序。",
    build() {
      const opts = { size: "auto", orientation: "portrait", margin: 0, quality: 0.9 };
      const info = el("div.stats");

      const source = sourcePicker(ws, opts, () => job.cancel());
      const range = el("input", {
        type: "text", maxlength: 256, placeholder: "留空导出全部，例如 1,3-5",
        "aria-describedby": "pdf-page-note",
        oninput() { job.cancel(); refresh(); },
      });
      const pageNote = el("div.hint#pdf-page-note", { role: "status" });
      let order = [];
      const sizeChips = chips(SIZES.map((s) => [s.key, s.label]), "auto", (key) => {
        opts.size = key;
        marginField.hidden = directionField.hidden = key === "auto";
        refresh();
      });

      const directions = [["portrait", "纵向"], ["landscape", "横向"], ["auto", "逐页自动"]];
      const directionField = field("纸张方向", seg(directions, opts.orientation, key => {
        opts.orientation = key;
        refresh();
      }));
      directionField.hidden = true;

      const margin = slider({
        min: 0, max: 30, value: 0, format: (v) => `${v} mm`,
        onInput: (v) => { opts.margin = (v * 72) / 25.4; refresh(); },
      });
      const marginField = field("页边距", margin.input, margin.out);
      marginField.hidden = true;

      const q = slider({ min: 40, max: 95, value: 90, format: (v) => `${v}%`, onInput: (v) => { opts.quality = v / 100; } });

      function refresh() {
        source.sync();
        const count = ws.docs.length;
        let error = "";
        try {
          order = pageRange(range.value, count);
        } catch (err) {
          order = [];
          error = err.message;
        }
        range.setCustomValidity(error);
        range.setAttribute("aria-invalid", String(Boolean(error)));
        pageNote.classList.toggle("is-bad", Boolean(error));
        pageNote.textContent = error || (range.value.trim()
          ? "导出顺序 " + order.slice(0, 10).map(i => i + 1).join(" → ") + (order.length > 10 ? " …" : "")
          : "按列表从 1 开始计数。可倒序，如 5-3,1。重复页只取第一次。");
        info.replaceChildren(
          statRow("页数", `${order.length} 页 / 共 ${count} 张`),
          statRow("纸张", SIZES.find(s => s.key === opts.size)?.label ?? "跟随图片"),
          ...(opts.size === "auto" ? [] : [statRow("方向", directions.find(([key]) => key === opts.orientation)[1])]),
        );
      }

      const job = exportJob(ws, {
        title: "合成 PDF 并下载",
        valid: () => range.reportValidity() && order.length > 0,
        async execute({ docs, signal, update }) {
          const { size, margin, orientation, quality, edited } = opts;
          const selected = order.map(index => docs[index]);
          const base = stripExt(baseName(selected[0].file.name)) || "images";
          const pages = [];
          for (const [i, d] of selected.entries()) {
            signal.throwIfAborted();
            update("正在处理第 " + (i + 1) + " / " + selected.length + " 页…");
            const { blob, width, height } = await exportDocument(ws, d, edited, { format: "jpeg", quality, signal });
            pages.push({ jpeg: blob, width, height });
          }
          signal.throwIfAborted();
          const blob = createPdfBlob(pages, { size, margin, orientation, title: base });
          return { blob, name: base + ".pdf", note: "已生成 " + pages.length + " 页，共 " + formatBytes(blob.size) };
        },
      });

      const offDocs = ws.on("docs", refresh);
      const offLoad = ws.on("load", refresh);
      const offSelect = ws.on("select", refresh);
      refresh();

      return {
        keepOnDocChange: true,
        nodes: [
          source.node,
          group("页面", field("导出页码", range), pageNote),
          group("纸张", sizeChips, directionField, marginField),
          group("质量", field("JPEG 质量", q.input, q.out)),
          group("页数", info, hint("选中的图片按指定质量转为 JPEG，透明处铺白底。PDF 直接嵌入这些 JPEG。"),
            job.progress, job.button),
        ],
        dispose() { job.dispose(); offDocs(); offLoad(); offSelect(); },
      };
    },
  };
}

/* ---------------- 批量 ---------------- */

export function batchPanel(ws) {
  return {
    title: "批量",
    desc: "按列表顺序导出 ZIP，可统一设置图片格式、体积上限和最大边长。",
    build() {
      const opts = { format: "webp", quality: 0.8, target: null };
      const source = sourcePicker(ws, opts, () => batch.cancel());
      const info = el("div.stats");
      const fmtSeg = formatSeg(IMG_FORMATS, opts.format, (f) => {
        opts.format = f;
        qualityField.hidden = f === "png" || f === "gif";
        target.sync();
        batch.previewName();
      });

      const q = slider({ min: 30, max: 95, value: 80, format: (v) => `${v}%`, onInput: (v) => { opts.quality = v / 100; } });
      const qualityField = field("质量", q.input, q.out);

      const target = targetSizeControl(opts, q.input);

      function refresh() {
        const total = ws.docs.reduce((s, d) => s + d.file.size, 0);
        const masked = source.sync();
        info.replaceChildren(
          statRow("张数", `${ws.docs.length} 张`),
          statRow("原始总体积", formatBytes(total)),
          ...(masked ? [statRow("含打码框", masked + " 张")] : []),
        );
      }

      const batch = batchExport(ws, { opts, target });
      const offDocs = ws.on("docs", refresh);
      const offLoad = ws.on("load", refresh);
      const offSelect = ws.on("select", refresh);
      refresh();

      return {
        keepOnDocChange: true,
        nodes: [
          source.node,
          group("输出格式", fmtSeg, qualityField),
          group("目标体积", field("每张上限", target.input), target.note),
          batch.settings,
          group("待处理", info, batch.progress, batch.button),
        ],
        dispose() { batch.dispose(); offDocs(); offLoad(); offSelect(); },
      };
    },
  };
}
