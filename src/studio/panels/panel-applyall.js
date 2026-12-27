// 「套用到全部」：把当前调好的效果，一次套到列表中的所有图片上，打包成一个 ZIP。
//
// 跟「批量」（panel-multi.js 的 batchPanel）不是一回事，这是这个面板存在的理由：
//   批量       —— 只转格式、压体积，像素一个都不动。参数只有格式/质量/目标体积。
//   套用到全部 —— 把当前工作区里调好的那套东西（调色、曲线、锐化、各种效果、水印）
//                 原样套到每一张上。参数就是你此刻看到的那张图的样子。

import { createZip } from "../../core/zip.js";
import { exportImage } from "../../core/pipeline.js";
import { POSITION_BOUND, POSITION_LABELS, describeActive, overridesForAll, stateFor } from "../../core/applyall.js";
import { formatBytes, parseBytes, stripExt, baseName } from "../../core/format.js";
import { field, formatSeg, group, hint, primaryBtn, slider, statRow } from "../controls.js";
import { el } from "../../ui/dom.js";
import { download, effectDefaults, effectOptsOf } from "../workspace.js";

export function applyAllPanel(ws) {
  return {
    title: "套用到全部",
    desc: "把当前这张图调好的效果，一次套到列表中的所有图片上，打包成一个 ZIP。",
    build() {
      const opts = { format: "webp", quality: 0.85, target: null };
      const info = el("div.stats");
      const progress = el("div.hint", { hidden: true });

      const fmtHolder = el("div");
      const q = slider({
        min: 30,
        max: 95,
        value: 85,
        format: (v) => `${v}%`,
        onInput: (v) => {
          opts.quality = v / 100;
        },
      });
      const qualityField = field("质量", q.input, q.out);
      fmtHolder.append(
        formatSeg(["png", "jpeg", "webp", "avif"], opts.format, (f) => {
          opts.format = f;
          qualityField.hidden = f === "png";
        }),
      );

      const targetNote = el("div.hint");
      const targetInput = el("input", {
        type: "text",
        placeholder: "例如 500kb，留空则不限制",
        oninput: () => {
          const raw = targetInput.value.trim();
          opts.target = raw ? parseBytes(raw) : null;
          targetNote.textContent = !raw
            ? ""
            : opts.target
              ? `每张不超过 ${formatBytes(opts.target)}`
              : "看不懂这个写法，试试 500kb 或 1.5mb";
        },
      });

      function refresh() {
        const { labels } = describeActive(ws, effectDefaults());
        info.replaceChildren(
          statRow("张数", `${ws.docs.length} 张`),
          statRow("当前图片", ws.doc ? `${ws.doc.width} × ${ws.doc.height}` : "—"),
          statRow("会套用", labels.length ? labels.join("、") : "什么都没调，跟「批量」转格式一样"),
        );
      }

      const exportBtn = primaryBtn("套用到全部并下载 ZIP", async () => {
        if (!ws.docs.length) {
          ws.toast("先拖几张图片进来");
          return;
        }
        if (!describeActive(ws, effectDefaults()).labels.length) {
          ws.toast("现在什么都没调，直接去「批量」面板转格式就行");
          return;
        }
        progress.hidden = false;
        ws.status.show(`正在套用 ${ws.docs.length} 张…`);
        try {
          // 效果参数只算一次：它们跟具体哪张图无关。位置类的一律 null。
          const effectParams = effectOptsOf(ws, opts, overridesForAll());

          const entries = [];
          const base = stripExt(baseName(ws.docs[0].file.name)) || "images";
          const used = new Set();
          let i = 0;
          let missed = 0;
          for (const d of ws.docs) {
            i += 1;
            progress.textContent = `第 ${i} / ${ws.docs.length} 张：${d.file.name}`;
            const state = stateFor(d, ws.state);
            const res = await exportImage(d.source, state, {
              ...effectParams,
              format: opts.format,
              quality: opts.quality,
              targetBytes: opts.target ?? null,
            });
            let name = `${stripExt(baseName(d.file.name)) || "image"}.${res.ext}`;
            if (used.has(name)) name = `${stripExt(name)}-${i}.${res.ext}`;
            used.add(name);
            if (opts.target && !res.reached) missed += 1;
            entries.push({ name, blob: res.blob });
          }
          const zip = await createZip(entries);
          download(zip, `${base}-applied.zip`);
          ws.status.done(
            missed ? `已套用并打包 ${entries.length} 张，${missed} 张没压到目标体积` : `已套用并打包 ${entries.length} 张`,
          );
          progress.hidden = true;
        } catch (err) {
          ws.status.error(String(err.message || err));
          progress.hidden = true;
        }
      });

      const offDocs = ws.on("docs", refresh);
      const offLoad = ws.on("load", refresh);
      const offSelect = ws.on("select", refresh);
      const offHistory = ws.on("history", refresh);
      refresh();

      return {
        nodes: [
          group(
            "会套用什么",
            info,
            hint("这里显示「你现在调了什么」。什么都没调就没必要用它 —— 那种情况用「批量」面板转格式更快。"),
          ),
          group("输出格式", fmtHolder, qualityField),
          group(
            "目标体积",
            field("每张上限", targetInput),
            targetNote,
            hint("留空就统一用上面的质量。填了就对每张单独二分，没压到也照样导出。"),
          ),
          group(
            "不套的部分",
            hint(
              `${POSITION_LABELS.join("、")} —— 这些存的是「这一张图上的位置」，换一张尺寸不同的图就落到别处了，所以不套。要的话单独处理那几张。`,
            ),
          ),
          group("开始", progress, exportBtn),
        ],
        dispose() {
          offDocs();
          offLoad();
          offSelect();
          offHistory();
        },
      };
    },
  };
}

export { POSITION_BOUND };
