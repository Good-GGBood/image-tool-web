// 开始 / 压缩 / 转换 三个面板。
// 面板契约（app.js 依赖）：() => { title, desc, build() => { nodes, dispose? } }

import { el } from "../../ui/dom.js";
import { createOutputPreview } from "../output-preview.js";
import { formatBytes, formatPct, stripExt, baseName } from "../../core/format.js";
import { effectOptsOf } from "../workspace.js";
import { outputSize } from "../../core/transform.js";
import { supportsFormat } from "../../core/encode.js";
import { createExifPanel } from "../../ui/exif-panel.js";
import {
  field, group, chips, slider, formatSeg, primaryBtn, ghostBtn, statRow, targetSizeControl,
} from "../controls.js";

const ALL = ["webp", "jpeg", "png", "avif", "gif"];
const SCALES = [[0, "原尺寸"], [2560, "2560"], [1920, "1920"], [1280, "1280"], [800, "800"]];
const TARGETS = [[100 * 1024, "100 KB"], [500 * 1024, "500 KB"], [1024 * 1024, "1 MB"], [2 * 1024 * 1024, "2 MB"]];

/** 浏览器不支持导出就禁掉那个按钮，别让人点了才报错 */
async function disableUnsupported(seg) {
  for (const f of ALL) {
    if (await supportsFormat(f)) continue;
    const b = [...seg.children][ALL.indexOf(f)];
    if (b) { b.disabled = true; b.title = "当前浏览器不支持导出该格式"; }
  }
}

function createEstimator(ws, opts, stats, target) {
  const preview = createOutputPreview(async signal => {
    const doc = ws.doc;
    const output = { format: opts.format, quality: opts.quality, targetBytes: opts.target };
    try {
      const res = await ws.editor.exportImage(doc.source, ws.state, { ...effectOptsOf(ws, output), signal });
      signal.throwIfAborted();
      const change = statRow("体积变化", formatPct(res.blob.size / doc.file.size - 1));
      change.querySelector("b").className = res.blob.size <= doc.file.size ? "is-good" : "is-bad";
      const nodes = [
        statRow("输出尺寸", `${res.width} × ${res.height}`),
        statRow("输出体积", formatBytes(res.blob.size)),
        statRow("原始体积", formatBytes(doc.file.size)),
        change,
      ];
      if (output.targetBytes) {
        const row = statRow("目标", res.reached ? "已达标" : "未达标");
        row.querySelector("b").className = res.reached ? "is-good" : "is-bad";
        nodes.push(row);
      }
      stats.replaceChildren(...nodes);
      return res;
    } catch (err) {
      if (!signal.aborted) stats.replaceChildren(statRow("估算失败", String(err.message || err)));
      throw err;
    }
  });

  const hint = message => stats.replaceChildren(statRow("提示", message));
  function schedule() {
    if (!ws.doc || target && !target.input.validity.valid) {
      preview.invalidate();
      hint(ws.doc ? "请修正体积上限" : "先选一张图片");
      return;
    }
    stats.replaceChildren(
      statRow("输出尺寸", "计算中"),
      statRow("输出体积", opts.format === "avif" ? "AVIF 编码较慢…" : "估算中"),
    );
    preview.schedule();
  }
  async function download(signal) {
    const cancelled = () => hint("已取消，可重新下载");
    signal.addEventListener("abort", cancelled, { once: true });
    try {
      return await preview.read(signal);
    } finally {
      signal.removeEventListener("abort", cancelled);
    }
  }
  return { schedule, download, dispose: preview.dispose };
}

/* ---------------- 开始 ---------------- */

export function startPanel(ws) {
  return {
    title: "图片概览",
    desc: "",
    build() {
      if (!ws.doc) return { nodes: [] };
      const { file, width, height } = ws.doc;
      const out = outputSize(ws.state);
      const open = (cmd) => () => ws.emit("tool", cmd);
      return {
        nodes: [
          el("strong.file-title", { text: file.name }),
          el("div.stats", {},
            statRow("原图尺寸", width + " × " + height),
            statRow("原图大小", formatBytes(file.size)),
            statRow("输出尺寸", out.width + " × " + out.height)),
          group("快速编辑",
            el("div.btn-row", {}, ghostBtn("裁剪旋转", open("crop")), ghostBtn("调整尺寸", open("resize"))),
            el("div.btn-row", {}, ghostBtn("图片压缩", open("compress")), ghostBtn("色彩调整", open("adjust")))),
          group("导出当前图片",
            primaryBtn("下载 PNG", () => ws.export({ format: "png", suffix: "edited" })),
            ghostBtn("其他格式", open("convert"))),
        ],
      };
    },
  };
}

/* ---------------- 压缩 ---------------- */

export function compressPanel(ws) {
  return {
    title: "压缩",
    desc: "可设置体积上限和最大边长，下载前先看预计大小。",
    build() {
      const opts = { format: "webp", quality: 0.8, target: null, maxEdge: 0 };
      const stats = el("div.stats");
      const exif = createExifPanel();

      const q = slider({
        min: 30, max: 95, value: 80,
        format: (v) => `${v}%`,
        onInput: (v) => { opts.quality = v / 100; est.schedule(); },
      });
      const qualityField = field("质量", q.input, q.out);

      const target = targetSizeControl(opts, q.input, bytes => {
        presetBox.set(bytes);
        est.schedule();
      });
      const presetBox = chips(TARGETS, null, bytes => target.set(bytes));

      const fmtSeg = formatSeg(ALL, opts.format, (f) => {
        opts.format = f;
        target.sync();
        qualityField.hidden = f === "png" || f === "gif";
        est.schedule();
      });

      const scaleChips = chips(SCALES, 0, (edge) => {
        opts.maxEdge = edge;
        applyResize();
        est.schedule();
      });

      function applyResize() {
        if (!ws.doc) return;
        ws.state.resize = opts.maxEdge ? { maxEdge: opts.maxEdge } : null;
        ws.render();
      }

      const est = createEstimator(ws, opts, stats, target);

      const exportBtn = primaryBtn("压缩并下载", async () => {
        if (!target.input.reportValidity()) return;
        const { format, quality, target: targetBytes } = opts;
        const res = await ws.export({ format, quality, targetBytes, suffix: targetBytes ? "min" : "compressed" }, est.download);
        if (res && targetBytes && !res.reached) {
          ws.toast("文件仍超过上限，请缩小尺寸或换用其他格式。", { type: "error", ttl: 5000 });
        }
      });

      const onLoad = () => {
        exif.show(ws.doc.file);
        const size = ws.state.resize && outputSize(ws.state);
        scaleChips.set(ws.state.resize?.maxEdge ?? (size ? Math.max(size.width, size.height) : 0));
        est.schedule();
      };
      const offLoad = ws.on("load", onLoad);
      const offSelect = ws.on("select", onLoad);

      if (ws.doc) onLoad();
      else stats.replaceChildren(statRow("提示", "先选一张图片"));
      disableUnsupported(fmtSeg);

      return {
        nodes: [
          group("文件", exif.node),
          group("输出格式", fmtSeg, qualityField),
          group("目标体积", field("上限", target.input), presetBox, target.note),
          group("最大边长（像素）", scaleChips),
          group("预计", stats, exportBtn),
        ],
        dispose() {
          offLoad();
          offSelect();
          exif.clear();
          est.dispose();
        },
      };
    },
  };
}

/* ---------------- 转换 ---------------- */

// 临时参数按图片隔离，移出列表后无需另外清理，也不进入撤销栈或本机存档。
const conversionDrafts = new WeakMap();

export function convertPanel(ws) {
  return {
    title: "转换",
    desc: "换格式。透明通道由浏览器自己处理。",
    build() {
      const opts = conversionDrafts.get(ws.doc) ?? { format: "webp", quality: 0.9, name: "" };
      if (ws.doc) conversionDrafts.set(ws.doc, opts);
      const stats = el("div.stats");
      const exif = createExifPanel();

      const q = slider({
        min: 30, max: 95, value: Math.round(opts.quality * 100),
        format: (v) => `${v}%`,
        onInput: (v) => { opts.quality = v / 100; est.schedule(); },
      });
      const qualityField = field("质量", q.input, q.out);

      qualityField.hidden = opts.format === "png" || opts.format === "gif";
      const nameInput = el("input", {
        type: "text", placeholder: "留空则沿用原文件名", value: opts.name,
        oninput: () => { opts.name = nameInput.value; },
      });

      const fmtSeg = formatSeg(ALL, opts.format, (f) => {
        opts.format = f;
        qualityField.hidden = f === "png" || f === "gif";
        est.schedule();
      });

      const est = createEstimator(ws, opts, stats);

      const exportBtn = primaryBtn("转换并下载", () => {
        const custom = (nameInput.value || "").trim().replace(/[\\/:*?"<>|]/g, "_");
        // 只换图片后缀，保留「旅行.2026.12」这样的主文件名。
        const stem = custom.replace(/(?:\.(?:jpe?g|png|webp|avif|gif|bmp|tiff?|heic|heif|svg|ico|apng))+$/i, "");
        const base = stem || stripExt(baseName(ws.doc?.file?.name || "image")) || "image";
        ws.export({
          format: opts.format,
          quality: opts.quality,
          filename: `${base}.${opts.format === "jpeg" ? "jpg" : opts.format}`,
        }, est.download);
      });

      const onLoad = () => { exif.show(ws.doc.file); est.schedule(); };
      const offLoad = ws.on("load", onLoad);
      const offSelect = ws.on("select", onLoad);

      if (ws.doc) onLoad();
      else stats.replaceChildren(statRow("提示", "先选一张图片"));
      disableUnsupported(fmtSeg);

      return {
        nodes: [
          group("文件", exif.node),
          group("输出格式", fmtSeg, qualityField),
          group("文件名", field("另存为", nameInput)),
          group("预计", stats, exportBtn),
        ],
        dispose() {
          offLoad();
          offSelect();
          exif.clear();
          est.dispose();
        },
      };
    },
  };
}
