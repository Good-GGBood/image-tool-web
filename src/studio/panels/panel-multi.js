// 多图与版式类工具：切图 / 拼接 / 转 PDF / 批量。
// 它们都吃左边那份图片列表 —— 单图工具改的是"当前这张"，这里吃的是"全部"。

import { el } from "../../ui/dom.js";
import { formatBytes, parseBytes, stripExt, baseName } from "../../core/format.js";
import { createZip } from "../../core/zip.js";
import { exportImage } from "../../core/pipeline.js";
import { createPdf, SIZES } from "../../core/pdf.js";
import { DEFAULT as SPLIT_DEFAULT, PRESETS as SPLIT_PRESETS, clampCount, computeSlices, splitLines, sliceName } from "../../core/split.js";
import { MODES, ALIGNS, FITS, DEFAULT as STITCH_DEFAULT, computeLayout, drawStitch } from "../../core/stitch.js";
import { makeCanvas, ctx2d } from "../../core/encode.js";
import { download } from "../workspace.js";
import {
  field, group, chips, seg, slider, formatSeg, primaryBtn, ghostBtn, statRow, hint, FORMAT_LABEL,
} from "../controls.js";

const IMG_FORMATS = ["png", "jpeg", "webp", "gif"];
const SLICE_FORMATS = ["png", "jpeg", "webp", "avif", "gif"];

/* ---------------- 切图 ---------------- */

export function splitPanel(ws) {
  return {
    title: "切图",
    desc: "按行列切成小块，打包成一个 ZIP。九宫格、长图分段都行。",
    build() {
      const opts = { ...SPLIT_DEFAULT, format: "png", quality: 0.92 };
      const info = el("div.stats");
      const overlay = ws.overlay("split");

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

      function refresh() {
        if (!ws.doc) { info.replaceChildren(statRow("提示", "先选一张图片")); overlay.clear(); return; }
        overlay.paint(splitLines(opts.cols, opts.rows));
        const slices = computeSlices(ws.doc.width, ws.doc.height, opts);
        const first = slices[0];
        const uniform = slices.every((s) => s.w === first.w && s.h === first.h);
        const box = first ? (uniform ? `${first.w} × ${first.h}` : `${first.w} × ${first.h} 附近`) : "—";
        info.replaceChildren(
          statRow("块数", `${slices.length} 块（${opts.cols} × ${opts.rows}）`),
          statRow("每块尺寸", box),
          statRow("原图", `${ws.doc.width} × ${ws.doc.height}`),
        );
      }

      const exportBtn = primaryBtn("切开并下载 ZIP", async () => {
        const doc = ws.doc;
        if (!doc) { ws.toast("先选一张图片", { type: "error" }); return; }
        ws.status.show(`正在切 ${opts.cols * opts.rows} 块…`);
        try {
          const slices = computeSlices(doc.width, doc.height, opts);
          const base = stripExt(baseName(doc.file.name)) || "image";
          const entries = [];
          for (const s of slices) {
            const res = await exportImage(doc.source, { crop: { x: s.x, y: s.y, w: s.w, h: s.h }, rotate: 0, flipH: false, flipV: false, resize: null }, {
              format: opts.format, quality: opts.quality,
            });
            entries.push({ name: `${sliceName(base, s, opts.cols)}.${res.ext}`, blob: res.blob });
          }
          const zip = await createZip(entries);
          download(zip, `${base}-${opts.cols}x${opts.rows}.zip`);
          ws.status.done(`已打包 ${entries.length} 块`);
        } catch (err) {
          ws.status.error(String(err.message || err));
        }
      });

      const onLoad = () => { ws.setPreviewMode("full"); ws.showOverlay("split"); ws.render(); refresh(); };
      const offLoad = ws.on("load", onLoad);
      const offSelect = ws.on("select", onLoad);
      const offPreview = ws.on("preview", () => { if (ws.doc) overlay.paint(splitLines(opts.cols, opts.rows)); });

      ws.setPreviewMode("full");
      ws.showOverlay("split");
      if (ws.doc) onLoad();
      else refresh();

      return {
        nodes: [
          group("预设", presetBox),
          group("行列", field("列数", cols.input, cols.out), field("行数", rows.input, rows.out)),
          group("输出格式", fmtSeg, qualityField),
          group("尺寸", info, exportBtn),
        ],
        dispose() {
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
        type: "number", min: "1", max: "12", value: String(opts.cols),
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

      const fmtSeg = formatSeg(IMG_FORMATS, opts.format, (f) => {
        opts.format = f;
        qualityField.hidden = f === "png" || f === "gif";
      });

      const bgBox = el("div.chips");
      for (const c of ["#ffffff", "#000000", "#0a0c11"]) {
        const b = el("button.chip.chip-color", {
          type: "button", "aria-label": `背景 ${c}`, "aria-pressed": String(opts.bg === c), style: { background: c },
        });
        b.addEventListener("click", () => {
          opts.bg = c;
          for (const n of bgBox.children) n.setAttribute("aria-pressed", String(n === b));
          draw();
        });
        bgBox.append(b);
      }

      function syncFields() {
        colsField.hidden = opts.mode !== "grid";
        fitField.hidden = opts.mode !== "grid";
        alignField.hidden = opts.mode === "grid";
      }

      function draw() {
        const layout = computeLayout(ws.docs.map((d) => ({ width: d.width, height: d.height })), opts);
        ws.drawCustom = () => {
          if (!ws.docs.length || !layout.cells.length) return;
          const boxW = Math.max(80, ws.stage.clientWidth - 40);
          const boxH = Math.max(80, ws.stage.clientHeight - 40);
          const k = Math.min(1, boxW / layout.width, boxH / layout.height);
          const c = ws.canvas;
          c.width = Math.max(1, Math.round(layout.width * k));
          c.height = Math.max(1, Math.round(layout.height * k));
          c.style.width = `${c.width}px`;
          c.style.height = `${c.height}px`;
          const ctx = c.getContext("2d");
          ctx.clearRect(0, 0, c.width, c.height);
          drawStitch(ctx, ws.docs.map((d) => ({ image: d.source, ratio: 1 })), layout, k, opts.bg);
          ws.preview = { width: c.width, height: c.height, out: { width: layout.width, height: layout.height }, scale: k };
        };
        ws.render();
        renderOrder();
      }

      function renderOrder() {
        orderHost.replaceChildren();
        if (!ws.docs.length) {
          orderHost.append(el("div.doc-empty", { text: "还没有图片 —— 先拖几张图到画布上" }));
          return;
        }
        ws.docs.forEach((d, i) => {
          const up = el("button.doc-del", { type: "button", text: "↑", title: "往前挪", "aria-label": `把 ${d.file.name} 往前挪` });
          const down = el("button.doc-del", { type: "button", text: "↓", title: "往后挪", "aria-label": `把 ${d.file.name} 往后挪` });
          up.addEventListener("click", (e) => { e.stopPropagation(); move(i, i - 1); });
          down.addEventListener("click", (e) => { e.stopPropagation(); move(i, i + 1); });
          orderHost.append(el("div.batch-row", {},
            el("span.batch-name", { text: `${i + 1}. ${d.file.name}` }),
            el("span.batch-size", { text: `${d.width} × ${d.height}` }),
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
        const layout = computeLayout(ws.docs.map((d) => ({ width: d.width, height: d.height })), opts);
        if (!ws.docs.length) {
          info.replaceChildren(statRow("提示", "先拖几张图片进来"));
          return;
        }
        const mp = (layout.width * layout.height) / 1e6;
        info.replaceChildren(
          statRow("输出尺寸", `${layout.width} × ${layout.height}`),
          statRow("拼入", `${ws.docs.length} 张`),
          statRow("单块尺寸", layout.cells[0] ? `${layout.cells[0].w} × ${layout.cells[0].h}` : "—"),
          statRow("总像素", `${mp.toFixed(1)} MP`),
        );
      }

      const exportBtn = primaryBtn("拼接并下载", async () => {
        if (!ws.docs.length) { ws.toast("先拖几张图片进来", { type: "error" }); return; }
        const layout = computeLayout(ws.docs.map((d) => ({ width: d.width, height: d.height })), opts);
        ws.status.show("正在拼接…");
        try {
          const out = makeCanvas(layout.width, layout.height);
          drawStitch(ctx2d(out), ws.docs.map((d) => ({ image: d.source, ratio: 1 })), layout, 1, opts.bg);
          const res = await exportImage(out, { crop: { x: 0, y: 0, w: layout.width, h: layout.height }, rotate: 0, flipH: false, flipV: false, resize: null }, {
            format: opts.format, quality: opts.quality,
          });
          const base = stripExt(baseName(ws.docs[0].file.name)) || "image";
          download(res.blob, `${base}-stitch.${res.ext}`);
          ws.status.done(`已导出 ${formatBytes(res.blob.size)}`);
        } catch (err) {
          ws.status.error(String(err.message || err));
        }
      });

      const onDocs = () => { draw(); refresh(); };
      const offDocs = ws.on("docs", onDocs);
      const offLoad = ws.on("load", onDocs);

      syncFields();
      draw();
      refresh();

      return {
        nodes: [
          group("顺序", hint("按这个顺序拼。↑ ↓ 调整位置。"), orderHost),
          group("拼接方式", modeSeg, colsField, fitField, field("间距", gap.input, gap.out), field("留白", pad.input, pad.out)),
          group("统一尺寸", sizeChips, alignField),
          group("输出", fmtSeg, qualityField, field("背景", bgBox)),
          group("尺寸", info, exportBtn),
        ],
        dispose() {
          offDocs();
          offLoad();
          ws.drawCustom = null;
          ws.render();
        },
      };
    },
  };
}

/* ---------------- 转 PDF ---------------- */

export function topdfPanel(ws) {
  return {
    title: "转 PDF",
    desc: "列表中每张图排成一页，顺序就是列表顺序。",
    build() {
      const opts = { size: "auto", margin: 0, quality: 0.9 };
      const info = el("div.stats");

      const sizeChips = chips(SIZES.map((s) => [s.key, s.label]), "auto", (key) => {
        opts.size = key;
        marginField.hidden = key === "auto";
        refresh();
      });

      const margin = slider({
        min: 0, max: 30, value: 0, format: (v) => `${v} mm`,
        onInput: (v) => { opts.margin = (v * 72) / 25.4; refresh(); },
      });
      const marginField = field("页边距", margin.input, margin.out);
      marginField.hidden = true;

      const q = slider({ min: 40, max: 95, value: 90, format: (v) => `${v}%`, onInput: (v) => { opts.quality = v / 100; } });

      function refresh() {
        info.replaceChildren(
          statRow("页数", `${ws.docs.length} 页`),
          statRow("纸张", SIZES.find((s) => s.key === opts.size)?.label ?? "跟随图片"),
        );
      }

      const exportBtn = primaryBtn("合成 PDF 并下载", async () => {
        if (!ws.docs.length) { ws.toast("先拖几张图片进来", { type: "error" }); return; }
        ws.status.show(`正在转 ${ws.docs.length} 页…`);
        try {
          const pages = [];
          for (const d of ws.docs) {
            const res = await exportImage(d.source, { crop: { x: 0, y: 0, w: d.width, h: d.height }, rotate: 0, flipH: false, flipV: false, resize: null }, {
              format: "jpeg", quality: opts.quality,
            });
            pages.push({ jpeg: new Uint8Array(await res.blob.arrayBuffer()), width: res.width, height: res.height });
          }
          const bytes = createPdf(pages, {
            size: opts.size,
            margin: opts.margin,
            title: stripExt(baseName(ws.docs[0].file.name)) || "images",
          });
          const base = stripExt(baseName(ws.docs[0].file.name)) || "images";
          download(new Blob([bytes], { type: "application/pdf" }), `${base}.pdf`);
          ws.status.done(`已生成 ${pages.length} 页 PDF`);
        } catch (err) {
          ws.status.error(String(err.message || err));
        }
      });

      const offDocs = ws.on("docs", refresh);
      const offLoad = ws.on("load", refresh);
      refresh();

      return {
        nodes: [
          group("纸张", sizeChips, marginField),
          group("质量", field("JPEG 质量", q.input, q.out)),
          group("页数", info, exportBtn, hint("PDF 里塞的是 JPEG（DCTDecode），所以不会二次压缩原图。")),
        ],
        dispose() { offDocs(); offLoad(); },
      };
    },
  };
}

/* ---------------- 批量 ---------------- */

export function batchPanel(ws) {
  return {
    title: "批量",
    desc: "左边全部图片按同一套参数处理，打完包一个 ZIP。",
    build() {
      const opts = { format: "webp", quality: 0.8, target: null };
      const info = el("div.stats");
      const progress = el("div.hint", { hidden: true });

      const fmtSeg = formatSeg(IMG_FORMATS, opts.format, (f) => {
        opts.format = f;
        qualityField.hidden = f === "png" || f === "gif";
      });

      const q = slider({ min: 30, max: 95, value: 80, format: (v) => `${v}%`, onInput: (v) => { opts.quality = v / 100; } });
      const qualityField = field("质量", q.input, q.out);

      // 存的是字节数：exportImage 只认 targetBytes，存原始字符串等于没设
      const targetNote = el("div.hint");
      const targetInput = el("input", {
        type: "text", placeholder: "例如 500kb，留空则不限制",
        oninput: () => {
          const raw = targetInput.value.trim();
          opts.target = raw ? parseBytes(raw) : null;
          targetNote.textContent = !raw ? "" : opts.target ? `每张不超过 ${formatBytes(opts.target)}` : "看不懂这个写法，试试 500kb 或 1.5mb";
        },
      });

      function refresh() {
        const total = ws.docs.reduce((s, d) => s + d.file.size, 0);
        info.replaceChildren(
          statRow("张数", `${ws.docs.length} 张`),
          statRow("原始总体积", formatBytes(total)),
        );
      }

      const exportBtn = primaryBtn("全部处理并下载 ZIP", async () => {
        if (!ws.docs.length) { ws.toast("先拖几张图片进来", { type: "error" }); return; }
        progress.hidden = false;
        ws.status.show(`正在处理 ${ws.docs.length} 张…`);
        try {
          const entries = [];
          const base = stripExt(baseName(ws.docs[0].file.name)) || "images";
          const used = new Set();
          let i = 0;
          let missed = 0;
          for (const d of ws.docs) {
            i++;
            progress.textContent = `第 ${i} / ${ws.docs.length} 张：${d.file.name}`;
            const res = await exportImage(d.source, { crop: { x: 0, y: 0, w: d.width, h: d.height }, rotate: 0, flipH: false, flipV: false, resize: null }, {
              format: opts.format, quality: opts.quality,
              targetBytes: opts.target ?? null,
            });
            let name = `${stripExt(baseName(d.file.name)) || "image"}.${res.ext}`;
            if (used.has(name)) name = `${stripExt(name)}-${i}.${res.ext}`;
            used.add(name);
            if (opts.target && !res.reached) missed++;
            entries.push({ name, blob: res.blob });
          }
          const zip = await createZip(entries);
          download(zip, `${base}-batch.zip`);
          // 没压到目标也得说出来：不然用户以为 100kb 生效了，拿到的却是 400kb
          ws.status.done(missed ? `已打包 ${entries.length} 张，${missed} 张没压到目标体积` : `已打包 ${entries.length} 张`);
          progress.hidden = true;
        } catch (err) {
          ws.status.error(String(err.message || err));
          progress.hidden = true;
        }
      });

      const offDocs = ws.on("docs", refresh);
      const offLoad = ws.on("load", refresh);
      refresh();

      return {
        nodes: [
          group("输出格式", fmtSeg, qualityField),
          group("目标体积", field("每张上限", targetInput), targetNote, hint("留空就统一用上面的质量。填了就对每张单独二分，没压到也照样导出。")),
          group("待处理", info, progress, exportBtn),
        ],
        dispose() { offDocs(); offLoad(); },
      };
    },
  };
}
