// 「套用到全部」：把当前调好的效果，一次套到列表中的所有图片上，打包成一个 ZIP。
//
// 跟「批量」（panel-multi.js 的 batchPanel）不是一回事，这是这个面板存在的理由：
//   批量       —— 按指定顺序导出原图或各自编辑，统一控制格式、体积和最大边长。
//   套用到全部 —— 把当前工作区里调好的那套东西（调色、曲线、锐化、各种效果、水印）
//                 原样套到每一张上。参数就是你此刻看到的那张图的样子。

import { POSITION_BOUND, POSITION_LABELS, describeActive } from "../../core/applyall.js";
import { field, formatSeg, group, hint, slider, statRow, targetSizeControl } from "../controls.js";
import { batchExport } from "../batch-export.js";
import { maskCount } from "../batch-source.js";
import { pagePicker } from "../page-picker.js";
import { el } from "../../ui/dom.js";
import { effectDefaults } from "../editor.js";

export function applyAllPanel(ws) {
  return {
    title: "套用到全部",
    desc: "把当前图片的效果统一应用到全部或指定图片，按所选顺序打包 ZIP。各图可保留自己的裁剪和打码。",
    build() {
      const opts = { format: "webp", quality: 0.85, target: null, keepRegions: true, keepCrop: false };
      const info = el("div.stats");
      const range = pagePicker("按列表从 1 开始计数。", changed, "图片序号", ws);
      const keepRegions = el("input", { type: "checkbox", checked: true, onchange: changed });
      const keepCrop = el("input", { type: "checkbox", onchange: changed });
      const protection = hint("");

      function changed() {
        batch.cancel();
        opts.keepRegions = keepRegions.checked;
        opts.keepCrop = keepCrop.checked;
        refresh();
      }

      const fmtHolder = el("div");
      const q = slider({
        min: 30,
        max: 95,
        value: 85,
        format: (v) => `${v}%`,
        onInput: (v) => {
          opts.quality = v / 100;
          batch.cancel();
        },
      });
      const qualityField = field("质量", q.input, q.out);
      fmtHolder.append(
        formatSeg(["png", "jpeg", "webp", "avif"], opts.format, (f) => {
          if (opts.format === f) return;
          opts.format = f;
          qualityField.hidden = f === "png";
          target.sync();
          batch.optionsChanged();
        }),
      );

      const target = targetSizeControl(opts, q.input, () => batch.optionsChanged());

      function refresh() {
        const docs = batch.refreshSelection();
        const masked = maskCount(ws, docs);
        const unprotected = !opts.keepRegions && masked > 0;
        ws.warnIfOriginal(unprotected, "将移除所选图片已有的打码。需要保留遮挡时，请勾选「保留各图打码」。");
        protection.textContent = (opts.keepCrop ? "使用各图自己的裁剪范围。" : "使用每张图的完整画幅。") +
          (opts.keepRegions ? "每张图只保留自己的打码框。" : "忽略已有打码。") + "旋转、翻转和缩放取自当前图。";
        const { labels } = describeActive(ws, effectDefaults());
        info.replaceChildren(
          statRow("张数", `${docs.length} 张 / 共 ${ws.docs.length} 张`),
          ...(masked ? [statRow("含打码框", `${masked} 张`)] : []),
          statRow("当前图片", ws.doc ? `${ws.doc.width} × ${ws.doc.height}` : "—"),
          statRow("会套用", labels.length ? labels.join("、") : "当前没有可套用的效果"),
        );
      }

      const batch = batchExport(ws, {
        opts, target, range, canApply: () => describeActive(ws, effectDefaults()).labels.length > 0,
      });

      const offDocs = ws.on("docs", refresh);
      const offHistory = ws.on("history", change => {
        if (change.switchedDoc) opts.keepRegions = keepRegions.checked = true;
        refresh();
      });
      refresh();

      return {
        keepOnDocChange: true,
        nodes: [
          group(
            "会套用什么",
            info,
            hint("这里显示「你现在调了什么」。什么都没调就没必要用它 —— 那种情况用「批量」面板转格式更快。"),
          ),
          group("输出格式", fmtHolder, qualityField),
          group("目标体积", field("每张上限", target.input), batch.sizes, target.note),
          group("导出范围", range.node,
            el("label.ce-check", {}, keepRegions, el("span", { text: "保留各图打码" })),
            el("label.ce-check", {}, keepCrop, el("span", { text: "保留各图裁剪" })), protection),
          group(
            "不套的部分",
            hint(
              `不会把当前图的裁剪框、${POSITION_LABELS.join("、")}复制到别的图片。万花筒、贴纸描边、镜头畸变和出血裁切也不会套用。`,
            ),
          ),
          batch.settings,
          batch.summary, batch.progress, batch.button,
        ],
        dispose() {
          batch.dispose();
          offDocs();
          offHistory();
        },
      };
    },
  };
}

export { POSITION_BOUND };
