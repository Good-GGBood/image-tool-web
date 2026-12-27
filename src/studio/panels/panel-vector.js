// 转 SVG：把位图描成矢量（imagetracer.js，公有领域）。
// 适合扁平插画、logo、图标、线稿；照片也能描，但会变成一堆色块 —— 面板上直接报路径条数，
// 让人自己看见"代价"。

import { el } from "../../ui/dom.js";
import { traceToSvg, PRESETS, DEFAULT } from "../../core/vector.js";
import { formatBytes, stripExt, baseName } from "../../core/format.js";
import { download, currentCanvas } from "../workspace.js";
import { field, group, chips, slider, primaryBtn, statRow, hint } from "../controls.js";

const EDGE_NOTE = "长边超过 1000px 会先缩小再描 —— 路径条数是按像素来的，越大越慢也越碎。";

export function vectorPanel(ws) {
  return {
    title: "转 SVG",
    desc: "把位图描成矢量线条。logo、图标、线稿效果最好；照片会变成一堆色块。",
    build() {
      const opts = { ...DEFAULT };
      const stats = el("div.stats");
      const presets = chips(PRESETS.map((p) => [p.key, p.label]), "cartoon", (key) => {
        const p = PRESETS.find((x) => x.key === key);
        if (!p) return;
        Object.assign(opts, { colors: p.colors, blur: p.blur, ltres: p.ltres, qtres: p.qtres, pathomit: p.pathomit });
        colors.set(p.colors);
        syncNote();
      });

      const colors = slider({
        min: 2, max: 48, step: 1, value: opts.colors,
        format: (v) => `${v} 色`,
        onInput: (v) => {
          opts.colors = v;
          // 手动改色数就脱离了预设，取消高亮
          presets.set(null);
        },
      });
      const colorsField = field("颜色数", colors.input, colors.out);

      const pathomit = slider({
        min: 0, max: 40, step: 1, value: opts.pathomit,
        format: (v) => (v === 0 ? "不丢" : `丢 ${v}`),
        onInput: (v) => { opts.pathomit = v; presets.set(null); },
      });
      const omitField = field("忽略碎块", pathomit.input, pathomit.out);

      let last = null;
      const syncNote = () => {
        stats.replaceChildren(
          statRow("路径", last ? `${last.paths} 条` : "—"),
          statRow("用色", last ? `${last.colors} 种` : "—"),
          statRow("SVG", last ? formatBytes(last.blob.size) : "—"),
          statRow("原图", ws.doc ? `${ws.doc.width} × ${ws.doc.height}` : "—"),
        );
      };

      const runBtn = primaryBtn("描摹并下载 SVG", async () => {
        if (!ws.doc) return;
        runBtn.disabled = true;
        ws.status.show("正在描摹…");
        try {
          const res = await traceToSvg(currentCanvas(ws), opts);
          last = res;
          syncNote();
          const base = stripExt(baseName(ws.doc.file?.name || "image")) || "image";
          download(res.blob, `${base}.svg`);
          ws.status.done(`${res.paths} 条路径 · ${formatBytes(res.blob.size)}`);
        } catch (err) {
          ws.status.error(String(err.message || err));
        } finally {
          runBtn.disabled = false;
        }
      });

      const sampleBtn = primaryBtn("先看看会描成什么样", async () => {
        if (!ws.doc) return;
        sampleBtn.disabled = true;
        ws.status.show("正在描摹…");
        try {
          last = await traceToSvg(currentCanvas(ws), opts);
          syncNote();
          ws.status.done(`${last.paths} 条路径 · ${formatBytes(last.blob.size)}`);
        } catch (err) {
          ws.status.error(String(err.message || err));
        } finally {
          sampleBtn.disabled = false;
        }
      });

      const offLoad = ws.on("load", () => { last = null; syncNote(); });
      const offSelect = ws.on("select", () => { last = null; syncNote(); });
      syncNote();

      return {
        nodes: [
          group("风格", presets),
          group("细化", colorsField, omitField),
          group("结果", stats),
          group("带走", sampleBtn, runBtn, hint(EDGE_NOTE)),
        ],
        dispose() {
          offLoad();
          offSelect();
        },
      };
    },
  };
}
