// 像素放大：像素画、图标、像素风截图按整数倍放大。
// 与「缩放」分开：那个是重采样（插值），这个是把每一格画成更干净的格子。

import { outputSize } from "../../core/transform.js";
import { FACTORS, DEFAULT, upscalePixel, clampFactor } from "../../core/hqx.js";
import { encodeCanvas } from "../../core/encode.js";
import { formatBytes, stripExt, baseName } from "../../core/format.js";
import { el } from "../../ui/dom.js";
import { field, group, chips, formatSeg, slider, primaryBtn, statRow, hint } from "../controls.js";
import { download, currentCanvas } from "../workspace.js";

const NOTE =
  "HQX 只补斜边，不造新颜色：2 倍把每个像素变四格，3 倍九格。放大的还是同一张图，不是重采样出来的细节。";

export function pixelScalePanel(ws) {
  return {
    title: "像素放大",
    desc: "整数倍放大像素画与图标，斜边自动补圆。要缩图或非整数倍请用「缩放」。",
    build() {
      const opts = { factor: DEFAULT.factor, format: "png", quality: 0.92 };
      let busy = false;
      let last = null;

      const info = el("div.stats");

      const factorChips = chips(
        FACTORS.map((f) => [String(f), `${f}×`]),
        String(opts.factor),
        (v) => { opts.factor = clampFactor(v); refresh(); },
      );

      const q = slider({ min: 30, max: 95, value: 92, format: (v) => `${v}%`, onInput: (v) => { opts.quality = v / 100; } });
      const qualityField = field("质量", q.input, q.out);
      const fmtSeg = formatSeg(["png", "jpeg", "webp"], opts.format, (f) => {
        opts.format = f;
        qualityField.hidden = f === "png";
      });
      qualityField.hidden = opts.format === "png";

      function preview() {
        if (!ws.doc) return null;
        const out = outputSize(ws.state);
        const f = opts.factor;
        return { width: out.width * f, height: out.height * f, factor: f };
      }

      function refresh() {
        const t = preview();
        if (!t) {
          info.replaceChildren(statRow("提示", "先选一张图片"));
          goBtn.disabled = true;
          return;
        }
        const out = outputSize(ws.state);
        info.replaceChildren(
          statRow("原尺寸", `${out.width} × ${out.height}`),
          statRow("放大后", `${t.width} × ${t.height}`),
          statRow("倍数", `${t.factor}×`),
          ...(last ? [statRow("上次", `${last.width} × ${last.height} · ${formatBytes(last.size)}`)] : []),
        );
        goBtn.disabled = busy;
      }

      async function run() {
        if (busy || !ws.doc) return;
        busy = true;
        refresh();
        ws.status.show("正在放大…");
        try {
          const res = await upscalePixel(currentCanvas(ws), opts.factor);
          const blob = await encodeCanvas(res.canvas, { format: opts.format, quality: opts.quality });
          const base = stripExt(baseName(ws.doc.file?.name || "image")) || "image";
          const ext = opts.format === "jpeg" ? "jpg" : opts.format;
          download(blob, `${base}-${res.factor}x.${ext}`);
          last = { width: res.width, height: res.height, size: blob.size };
          ws.status.done(`已导出 ${formatBytes(blob.size)}`);
        } catch (err) {
          ws.status.error(String(err.message || err));
          ws.toast(String(err.message || err));
        } finally {
          busy = false;
          refresh();
        }
      }

      const goBtn = primaryBtn("放大并下载", () => run());

      const reset = () => { last = null; refresh(); };
      const offLoad = ws.on("load", reset);
      const offSelect = ws.on("select", reset);
      const offDocs = ws.on("docs", reset);

      refresh();

      return {
        nodes: [
          group("倍数", factorChips, hint(NOTE)),
          group("输出格式", fmtSeg, qualityField),
          group("结果", info, goBtn),
        ],
        dispose() {
          offLoad();
          offSelect();
          offDocs();
        },
      };
    },
  };
}
