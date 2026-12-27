// 留白填充：竖图塞进方图/横图，空出来的地方用"自己放大模糊"或纯色补上。
// 预览走 drawCustom —— 输出画布的长宽比和原图不同，走不了通用预览。

import { outputSize } from "../../core/transform.js";
import { RATIOS, BGS, DEFAULT, fillSize, paintFill } from "../../core/fill.js";
import { makeCanvas, encodeCanvas } from "../../core/encode.js";
import { formatBytes, stripExt, baseName } from "../../core/format.js";
import { el } from "../../ui/dom.js";
import { field, group, chips, seg, slider, formatSeg, primaryBtn, hint, statRow } from "../controls.js";
import { download, currentCanvas } from "../workspace.js";

/** 预览只用这么大的源图 —— 120MP 按原尺寸铺一遍要几百兆内存 */
const PREVIEW_EDGE = 1000;

export function fillPanel(ws) {
  return {
    title: "留白填充",
    desc: "换个长宽比，空出来的地方用背景补上。竖图做成方图、长图做成封面都用它。",
    build() {
      const opts = { ...DEFAULT, format: "png", quality: 0.92 };
      const stats = el("div.stats");
      const EXT = { png: "png", jpeg: "jpg", webp: "webp" };

      const ratioChips = chips(RATIOS.map((r) => [r.key, r.label]), opts.ratio, (key) => {
        opts.ratio = key;
        refresh();
      });

      const bgSeg = seg(BGS, opts.bg, (key) => {
        opts.bg = key;
        syncBg();
        refresh();
      });

      const colorInput = el("input.color-input", {
        type: "color",
        value: opts.color,
        oninput: () => {
          opts.color = colorInput.value;
          refresh();
        },
      });

      const blur = slider({
        min: 4,
        max: 80,
        value: opts.blur,
        format: (v) => (v >= 60 ? "很糊" : v >= 30 ? "中等" : "轻微"),
        onInput: (v) => {
          opts.blur = v;
          refresh();
        },
      });

      const pad = slider({
        min: 0,
        max: 20,
        value: Math.round(opts.pad * 100),
        format: (v) => `${v}%`,
        onInput: (v) => {
          opts.pad = v / 100;
          refresh();
        },
      });

      const quality = slider({
        min: 60,
        max: 95,
        value: Math.round(opts.quality * 100),
        format: (v) => `${v}%`,
        onInput: (v) => {
          opts.quality = v / 100;
        },
      });

      const colorField = field("背景色", colorInput);
      const blurField = field("模糊程度", blur.input, blur.out);
      const qualityField = field("质量", quality.input, quality.out);
      const fmtSeg = formatSeg(["png", "jpeg", "webp"], opts.format, (f) => {
        opts.format = f;
        qualityField.hidden = f === "png";
      });

      // 初始格式就是 PNG 时不显示质量滑杆 —— 漏掉这一步，面板一打开就有个无效的滑杆
      qualityField.hidden = opts.format === "png";

      function syncBg() {
        colorField.hidden = opts.bg !== "color";
        blurField.hidden = opts.bg !== "blur";
      }

      function refresh() {
        if (!ws.doc) {
          stats.replaceChildren(statRow("提示", "先选一张图片"));
          ws.render();
          return;
        }
        const src = outputSize(ws.state);
        const out = fillSize(src.width, src.height, opts.ratio);
        const delta = (out.width * out.height) / (src.width * src.height);
        stats.replaceChildren(
          statRow("原尺寸", `${src.width} × ${src.height}`),
          statRow("输出尺寸", `${out.width} × ${out.height}`),
          statRow("像素变化", Math.abs(delta - 1) < 0.005 ? "基本不变" : `${delta > 1 ? "+" : ""}${((delta - 1) * 100).toFixed(0)}%`),
        );
        ws.render();
      }

      // 预览：源图先缩到 1000px，比例与导出完全一致。
      // 模糊强度是相对边长算的（small = edge / amount），画布缩了观感不变，不用跟着 k 改。
      ws.drawCustom = () => {
        if (!ws.doc) return;
        const src = currentCanvas(ws, PREVIEW_EDGE);
        const out = fillSize(src.width, src.height, opts.ratio);
        const boxW = Math.max(80, ws.stage.clientWidth - 40);
        const boxH = Math.max(80, ws.stage.clientHeight - 40);
        const k = Math.min(1, boxW / out.width, boxH / out.height);

        const c = ws.canvas;
        c.width = Math.max(1, Math.round(out.width * k));
        c.height = Math.max(1, Math.round(out.height * k));
        c.style.width = `${c.width}px`;
        c.style.height = `${c.height}px`;

        const ctx = c.getContext("2d");
        ctx.clearRect(0, 0, c.width, c.height);
        paintFill(ctx, src, src.width, src.height, c.width, c.height, opts);
        ws.preview = {
          width: c.width,
          height: c.height,
          out: { width: out.width, height: out.height },
          scale: k,
        };
      };

      const saveBtn = primaryBtn("填充并下载", async () => {
        if (!ws.doc) return;
        saveBtn.disabled = true;
        ws.status.show("正在填充…");
        try {
          const src = currentCanvas(ws);
          const out = fillSize(src.width, src.height, opts.ratio);
          const canvas = makeCanvas(out.width, out.height);
          paintFill(canvas.getContext("2d"), src, src.width, src.height, out.width, out.height, opts);
          const blob = await encodeCanvas(canvas, { format: opts.format, quality: opts.quality });
          const base = stripExt(baseName(ws.doc.file?.name || "image")) || "image";
          download(blob, `${base}-${opts.ratio.replace(":", "x")}.${EXT[opts.format]}`);
          ws.status.done(`已导出 ${out.width} × ${out.height} · ${formatBytes(blob.size)}`);
        } catch (err) {
          ws.toast(`填充失败：${err.message}`, { type: "error" });
          ws.status.error("填充失败");
        } finally {
          saveBtn.disabled = false;
        }
      });

      const onImage = () => refresh();
      const off1 = ws.on("load", onImage);
      const off2 = ws.on("select", onImage);

      syncBg();
      refresh();

      return {
        nodes: [
          group("比例", ratioChips, hint("面积保持不变，只换长宽比 —— 换比例不会丢分辨率。")),
          group("背景", bgSeg, colorField, blurField, field("边距", pad.input, pad.out)),
          group("输出", fmtSeg, qualityField),
          group("尺寸", stats),
          group("带走", saveBtn),
        ],
        dispose() {
          off1();
          off2();
          ws.drawCustom = null;
          ws.render();
        },
      };
    },
  };
}
