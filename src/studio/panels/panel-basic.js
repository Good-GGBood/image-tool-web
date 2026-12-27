// 开始 / 压缩 / 转换 三个面板。
// 面板契约（app.js 依赖）：() => { title, desc, build() => { nodes, dispose? } }

import { el, debounce } from "../../ui/dom.js";
import { formatBytes, parseBytes, formatPct, stripExt, baseName } from "../../core/format.js";
import { effectOptsOf } from "../workspace.js";
import { outputSize } from "../../core/transform.js";
import { exportImage } from "../../core/pipeline.js";
import { supportsFormat } from "../../core/encode.js";
import { createExifPanel } from "../../ui/exif-panel.js";
import {
  field, group, chips, slider, formatSeg, primaryBtn, ghostBtn, statRow, hint, FORMAT_LABEL,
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

/** 估算用的串行锁：AVIF 一次要一两秒，拖动滑杆会打出一串请求，只认最后一个 */
function createEstimator(render) {
  let seq = 0;
  let busy = false;
  let dirty = false;
  let dead = false;
  const schedule = debounce(run, 230);

  async function run() {
    if (dead) return;
    if (busy) { dirty = true; return; }
    busy = true;
    const token = ++seq;
    try {
      const res = await render(token);
      if (token !== seq || res === undefined) return;
    } finally {
      busy = false;
      if (dirty) { dirty = false; schedule(); }
    }
  }

  return {
    schedule,
    /** 任何 await 之后调它，为真说明这次结果已经过期，直接丢掉 */
    stale: (token) => token !== seq || dead,
    kill() {
      dead = true;
      seq++;
      schedule.cancel();
    },
  };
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
    desc: "填个目标体积，自动二分质量，压在目标以内。",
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

      const targetInput = el("input", {
        type: "text",
        placeholder: "例如 500kb、1.5mb",
        oninput: () => {
          opts.target = parseBytes(targetInput.value);
          syncTarget();
          est.schedule();
        },
      });
      const targetHint = hint("填了目标体积就忽略上面的质量 —— 自动找刚好达标的那一档。");
      const presetBox = chips(TARGETS, null, (bytes) => {
        targetInput.value = formatBytes(bytes);
        opts.target = bytes;
        syncTarget();
        est.schedule();
      });

      function syncTarget() {
        const on = !!opts.target;
        q.input.disabled = on;
        qualityField.style.opacity = on ? ".45" : "";
        targetHint.hidden = !on;
        presetBox.set(opts.target);
      }

      const fmtSeg = formatSeg(ALL, opts.format, (f) => {
        opts.format = f;
        // PNG 与 GIF 都没有质量参数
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

      const est = createEstimator(async (token) => {
        const doc = ws.doc;
        if (!doc) return;
        const slow = opts.format === "avif";
        stats.replaceChildren(
          statRow("输出尺寸", "计算中"),
          statRow("输出体积", slow ? "AVIF 编码较慢…" : "估算中"),
        );
        try {
          const res = await exportImage(doc.source, ws.state, effectOptsOf(ws, {
            format: opts.format, quality: opts.quality, targetBytes: opts.target,
          }));
          if (est.stale(token)) return;
          const pct = formatPct(res.blob.size / doc.file.size - 1);
          const change = statRow("体积变化", pct);
          change.querySelector("b").className = res.blob.size <= doc.file.size ? "is-good" : "is-bad";
          const nodes = [
            statRow("输出尺寸", `${res.width} × ${res.height}`),
            statRow("输出体积", formatBytes(res.blob.size)),
            statRow("原始体积", formatBytes(doc.file.size)),
            change,
          ];
          if (opts.target) {
            const t = statRow("目标", res.reached ? "已达标" : "未达标");
            t.querySelector("b").className = res.reached ? "is-good" : "is-bad";
            nodes.push(t);
          }
          stats.replaceChildren(...nodes);
        } catch (err) {
          if (est.stale(token)) return;
          stats.replaceChildren(statRow("估算失败", String(err.message || err)));
        }
      });

      const exportBtn = primaryBtn("压缩并下载", async () => {
        const res = await ws.export({
          format: opts.format,
          quality: opts.quality,
          targetBytes: opts.target,
          suffix: opts.target ? "min" : "compressed",
        });
        if (res && opts.target && !res.reached) {
          ws.toast("已压到最低质量仍超过目标，再配一下尺寸", { type: "error", ttl: 5000 });
        }
      });

      const onLoad = () => {
        exif.show(ws.doc.file);
        const size = ws.state.resize && outputSize(ws.state);
        scaleChips.set(ws.state.resize?.maxEdge ?? (size ? Math.max(size.width, size.height) : 0));
        syncTarget();
        est.schedule();
      };
      targetHint.hidden = true;
      const offLoad = ws.on("load", onLoad);
      const offSelect = ws.on("select", onLoad);

      if (ws.doc) onLoad();
      else stats.replaceChildren(statRow("提示", "先选一张图片"));
      disableUnsupported(fmtSeg);

      return {
        nodes: [
          group("文件", exif.node),
          group("输出格式", fmtSeg, qualityField),
          group("目标体积", field("上限", targetInput), presetBox, targetHint),
          group("最大边长（像素）", scaleChips),
          group("预计", stats, exportBtn),
        ],
        dispose() {
          offLoad();
          offSelect();
          est.kill();
        },
      };
    },
  };
}

/* ---------------- 转换 ---------------- */

export function convertPanel(ws) {
  return {
    title: "转换",
    desc: "换格式。透明通道由浏览器自己处理。",
    build() {
      const opts = { format: "webp", quality: 0.9 };
      const stats = el("div.stats");
      const exif = createExifPanel();

      const q = slider({
        min: 30, max: 95, value: 90,
        format: (v) => `${v}%`,
        onInput: (v) => { opts.quality = v / 100; est.schedule(); },
      });
      const qualityField = field("质量", q.input, q.out);

      const nameInput = el("input", { type: "text", placeholder: "留空则沿用原文件名" });

      const fmtSeg = formatSeg(ALL, opts.format, (f) => {
        opts.format = f;
        qualityField.hidden = f === "png" || f === "gif";
        est.schedule();
      });

      const est = createEstimator(async (token) => {
        const doc = ws.doc;
        if (!doc) return;
        const slow = opts.format === "avif";
        stats.replaceChildren(
          statRow("输出尺寸", "计算中"),
          statRow("输出体积", slow ? "AVIF 编码较慢…" : "估算中"),
        );
        try {
          const res = await exportImage(doc.source, ws.state, effectOptsOf(ws, opts));
          if (est.stale(token)) return;
          stats.replaceChildren(
            statRow("输出尺寸", `${res.width} × ${res.height}`),
            statRow("输出体积", formatBytes(res.blob.size)),
            statRow("原始体积", formatBytes(doc.file.size)),
            statRow("体积变化", formatPct(res.blob.size / doc.file.size - 1)),
          );
        } catch (err) {
          if (est.stale(token)) return;
          stats.replaceChildren(statRow("估算失败", String(err.message || err)));
        }
      });

      const exportBtn = primaryBtn("转换并下载", () => {
        const custom = (nameInput.value || "").trim().replace(/[\\/:*?"<>|]/g, "_");
        const base = custom || stripExt(baseName(ws.doc?.file?.name || "image"));
        ws.export({
          format: opts.format,
          quality: opts.quality,
          filename: `${base}.${opts.format === "jpeg" ? "jpg" : opts.format}`,
        });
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
          est.kill();
        },
      };
    },
  };
}
