// 「套用到全部」：把当前调好的效果，一次套到列表中的所有图片上，打包成一个 ZIP。
//
// 跟「批量」（panel-multi.js 的 batchPanel）不是一回事，这是这个面板存在的理由：
//   批量       —— 按指定顺序导出原图或各自编辑，统一控制格式、体积和最大边长。
//   套用到全部 —— 把当前工作区里调好的那套东西（调色、曲线、锐化、各种效果、水印）
//                 原样套到每一张上。参数就是你此刻看到的那张图的样子。

import { POSITION_BOUND, POSITION_LABELS, describeActive } from "../../core/applyall.js";
import { field, formatSeg, group, hint, slider, statRow, targetSizeControl } from "../controls.js";
import { batchExport } from "../batch-export.js";
import { el } from "../../ui/dom.js";
import { effectDefaults } from "../editor.js";

export function applyAllPanel(ws) {
  return {
    title: "套用到全部",
    desc: "把当前这张图调好的效果，一次套到列表中的所有图片上，打包成一个 ZIP。",
    build() {
      const opts = { format: "webp", quality: 0.85, target: null };
      const info = el("div.stats");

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
          target.sync();
          batch.previewName();
        }),
      );

      const target = targetSizeControl(opts, q.input);

      function refresh() {
        batch.previewName();
        const { labels } = describeActive(ws, effectDefaults());
        info.replaceChildren(
          statRow("张数", `${ws.docs.length} 张`),
          statRow("当前图片", ws.doc ? `${ws.doc.width} × ${ws.doc.height}` : "—"),
          statRow("会套用", labels.length ? labels.join("、") : "当前没有可套用的效果"),
        );
      }

      const batch = batchExport(ws, {
        opts, target, canApply: () => describeActive(ws, effectDefaults()).labels.length > 0,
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
          group("目标体积", field("每张上限", target.input), target.note),
          group(
            "不套的部分",
            hint(
              `裁剪框、${POSITION_LABELS.join("、")}以及万花筒、贴纸描边、镜头畸变和出血裁切不会套用。导出使用每张图的完整原图，请先单独处理敏感区域。`,
            ),
          ),
          batch.settings,
          group("开始", batch.progress, batch.button),
        ],
        dispose() {
          batch.dispose();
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
