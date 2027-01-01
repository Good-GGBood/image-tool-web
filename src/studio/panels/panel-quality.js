// 画质体检：只读诊断，不改一个像素。
//
// 跟「直方图」「裁切警告」「隐私体检」同类 —— 面板不往 ws 上挂状态，
// 因为诊断结果不参与渲染管线。用户点开看数，看完就关。

import { el } from "../../ui/dom.js";
import { blockBand, edgeBand, inspect, noiseBand, sharpnessBand, verdict } from "../../core/quality.js";
import { currentCanvas } from "../workspace.js";
import { outputSize } from "../../core/transform.js";
import { ghostBtn, group, hint, statRow } from "../controls.js";

const SAMPLE_EDGE = 1400;

/** 一行「标签 + 数值 + 档位」。statRow 只有两格，档位塞进数值里。 */
const row = (label, value, band) => {
  const line = statRow(label, value);
  if (band) {
    const tail = el("span.band", { text: ` · ${band}` });
    line.append(tail);
  }
  return line;
};

const pct = (v) => `${(v * 100).toFixed(0)}%`;

export function qualityPanel(ws) {
  return {
    title: "画质体检",
    desc: "看这张图糊不糊、脏不脏、有没有压缩痕迹 —— 只读，不改像素。",

    build() {
      const stats = el("div.stat-list");
      const summary = el("div.verdict-box");
      let last = null;

      function render() {
        if (!ws.doc) {
          stats.replaceChildren(statRow("提示", "先选一张图片"));
          summary.replaceChildren(el("p.muted", { text: "选中一张图之后这里会给出读数。" }));
          last = null;
          return;
        }

        const canvas = currentCanvas(ws, SAMPLE_EDGE);
        const data = canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height).data;
        const r = inspect(data, canvas.width, canvas.height);
        last = r;

        const { width, height } = outputSize(ws.state);
        const megapixels = width * height / 1e6;
        const sampled = width !== r.width || height !== r.height;
        const b = r.blockiness;
        const e = r.edgeWidth;

        stats.replaceChildren(
          row("输出尺寸", `${width} × ${height}`),
          row("输出像素", `${megapixels.toFixed(2)} MP`),
          ...(sampled ? [row("分析尺寸", `${r.width} × ${r.height}`)] : []),
          row("锐度", Math.round(r.sharpness).toString(), sharpnessBand(r.sharpness)),
          row("噪点", r.noise.toFixed(2), noiseBand(r.noise)),
          row("块效应", b.ratio.toFixed(2), blockBand(b.ratio, b.unique)),
          row("边缘宽度", e.width > 0 ? `${e.width.toFixed(1)} px` : "—", e.width > 0 ? edgeBand(e.width) : e.note || ""),
        );

        summary.replaceChildren(
          el("p.verdict", { text: verdict({ ...r, megapixels }) }),
          ...(r.notes.length ? [el("p.muted", { text: r.notes.join("；") })] : []),
        );
      }

      const refresh = ghostBtn("重新读一次", () => {
        render();
        ws.status.done("已重新读数");
      });

      const offLoad = ws.on("load", render);
      const offSelect = ws.on("select", render);
      render();

      return {
        nodes: [
          group(
            "读数",
            stats,
            hint(
              "按当前裁剪、打码、调色后的图像取样。锐度、噪点、块效应和边缘宽度采用分析尺寸，输出尺寸和像素总数按实际成品计算。",
            ),
          ),
          group("结论", summary),
          group(
            "怎么用这些数",
            hint(
              "锐度是 Laplacian 响应的方差：整幅图都平（没细节）才会掉下去。它跟画面内容强相关，拍树叶和拍天空差一个数量级 —— 只跟「同一张图的不同版本」比才有意义，比如原图和降噪后。",
            ),
            hint(
              "噪点用 Immerkær 快速估计：卷积核系数和为 0，抵得掉渐变但抵不掉角点。细密的文字、棋盘格会被估得偏高，那就跟锐度一起看。",
            ),
            hint(
              "块效应看 JPEG 的 8×8 网格。按相位统计，只有「8 的倍数」那一档明显高过其余七档才算 —— 画面本身有周期性纹理（条纹、网格）时会显示「读不准」。",
            ),
            hint(
              "边缘宽度是判断「有没有被放大过」最直接的办法：实测边缘从 10% 爬到 90% 走几个像素。超过 3 px 基本就是从更小的图插值来的。",
            ),
            refresh,
          ),
        ],
        dispose() {
          offLoad();
          offSelect();
        },
      };
    },
  };
}
