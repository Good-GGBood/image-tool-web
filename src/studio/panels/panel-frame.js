// 圆角卡片：给截图补圆角、内边距、阴影和渐变底，出来是一张能直接发出去的图。
// 预览走 drawCustom —— 输出尺寸比原图大（多了一圈边距），走不了通用预览。

import { outputSize } from "../../core/transform.js";
import { BACKS, DEFAULT, framedSize, paintFrame } from "../../core/frame.js";
import { makeCanvas, encodeCanvas } from "../../core/encode.js";
import { formatBytes, stripExt, baseName } from "../../core/format.js";
import { el } from "../../ui/dom.js";
import { field, group, seg, slider, formatSeg, primaryBtn, hint, statRow } from "../controls.js";
import { download, currentCanvas } from "../workspace.js";

/** 预览只用这么大的源图 —— 120MP 按原尺寸铺一遍要几百兆内存 */
const PREVIEW_EDGE = 1000;

export function framePanel(ws) {
  return {
    title: "圆角卡片",
    desc: "给截图补圆角、边距和渐变底。发朋友圈、写文档配图，直接能用。",
    build() {
      const opts = { ...DEFAULT, format: "png", quality: 0.92 };
      const stats = el("div.stats");
      const EXT = { png: "png", jpeg: "jpg", webp: "webp" };

      const backSeg = seg(BACKS, opts.back, (key) => {
        opts.back = key;
        syncBack();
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

      const fromInput = el("input.color-input", {
        type: "color",
        value: opts.from,
        oninput: () => {
          opts.from = fromInput.value;
          refresh();
        },
      });

      const toInput = el("input.color-input", {
        type: "color",
        value: opts.to,
        oninput: () => {
          opts.to = toInput.value;
          refresh();
        },
      });

      const strokeColor = el("input.color-input", {
        type: "color",
        value: opts.strokeColor,
        oninput: () => {
          opts.strokeColor = strokeColor.value;
          refresh();
        },
      });

      const radius = slider({
        min: 0,
        max: 50,
        value: opts.radius,
        format: (v) => (v === 0 ? "直角" : `${v}%`),
        onInput: (v) => {
          opts.radius = v;
          refresh();
        },
      });

      const pad = slider({
        min: 0,
        max: 20,
        value: opts.pad,
        format: (v) => (v === 0 ? "不留边" : `${v}%`),
        onInput: (v) => {
          opts.pad = v;
          refresh();
        },
      });

      const shadow = slider({
        min: 0,
        max: 80,
        value: opts.shadow,
        format: (v) => (v === 0 ? "不要" : v >= 50 ? "很重" : v >= 25 ? "中等" : "轻微"),
        onInput: (v) => {
          opts.shadow = v;
          refresh();
        },
      });

      const stroke = slider({
        min: 0,
        max: 12,
        value: opts.stroke,
        format: (v) => (v === 0 ? "不要" : `${v}px`),
        onInput: (v) => {
          opts.stroke = v;
          syncStroke();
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
      const fromField = field("起点色", fromInput);
      const toField = field("终点色", toInput);
      const strokeColorField = field("描边色", strokeColor);
      const qualityField = field("质量", quality.input, quality.out);

      const fmtSeg = formatSeg(["png", "jpeg", "webp"], opts.format, (f) => {
        opts.format = f;
        qualityField.hidden = f === "png";
      });

      // 初始格式就是 PNG 时不显示质量滑杆 —— 漏掉这一步，面板一打开就有个无效的滑杆
      qualityField.hidden = opts.format === "png";

      function syncBack() {
        colorField.hidden = opts.back !== "color";
        fromField.hidden = opts.back !== "gradient";
        toField.hidden = opts.back !== "gradient";
      }

      function syncStroke() {
        strokeColorField.hidden = opts.stroke === 0;
      }

      function refresh() {
        if (!ws.doc) {
          stats.replaceChildren(statRow("提示", "先选一张图片"));
          ws.render();
          return;
        }
        const src = outputSize(ws.state);
        const out = framedSize(src.width, src.height, opts);
        stats.replaceChildren(
          statRow("原尺寸", `${src.width} × ${src.height}`),
          statRow("输出尺寸", `${out.width} × ${out.height}`),
          statRow("边距", out.pad > 0 ? `四周 ${out.pad}px` : "没有"),
        );
        ws.render();
      }

      // 预览：源图先缩到 1000px，几何量按输出宽度的比例缩放，观感与导出一致。
      ws.drawCustom = () => {
        if (!ws.doc) return;
        const src = currentCanvas(ws, PREVIEW_EDGE);
        const out = framedSize(src.width, src.height, opts);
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
        paintFrame(ctx, src, src.width, src.height, c.width, c.height, opts);
        ws.preview = {
          width: c.width,
          height: c.height,
          out: { width: out.width, height: out.height },
          scale: k,
        };
      };

      const saveBtn = primaryBtn("加边并下载", async () => {
        if (!ws.doc) return;
        saveBtn.disabled = true;
        ws.status.show("正在加边…");
        try {
          const src = currentCanvas(ws);
          const out = framedSize(src.width, src.height, opts);
          const canvas = makeCanvas(out.width, out.height);
          // 透明底 + JPEG 会变黑，所以 JPEG 强制铺白底
          paintFrame(canvas.getContext("2d"), src, src.width, src.height, out.width, out.height, {
            ...opts,
            back: opts.back === "none" && opts.format === "jpeg" ? "color" : opts.back,
            color: opts.back === "none" && opts.format === "jpeg" ? "#ffffff" : opts.color,
          });
          const blob = await encodeCanvas(canvas, { format: opts.format, quality: opts.quality });
          const base = stripExt(baseName(ws.doc.file?.name || "image")) || "image";
          download(blob, `${base}-card.${EXT[opts.format]}`);
          ws.status.done(`已导出 ${out.width} × ${out.height} · ${formatBytes(blob.size)}`);
        } catch (err) {
          ws.toast(`加边失败：${err.message}`, { type: "error" });
          ws.status.error("加边失败");
        } finally {
          saveBtn.disabled = false;
        }
      });

      const onImage = () => refresh();
      const off1 = ws.on("load", onImage);
      const off2 = ws.on("select", onImage);

      syncBack();
      syncStroke();
      refresh();

      return {
        nodes: [
          group("外形", field("圆角", radius.input, radius.out), field("边距", pad.input, pad.out)),
          group(
            "背景",
            backSeg,
            colorField,
            fromField,
            toField,
            hint("透明底存 PNG 才有意义：存 JPEG 会变黑，所以选 JPEG 时会自动铺白底。"),
          ),
          group(
            "细节",
            field("阴影", shadow.input, shadow.out),
            field("描边", stroke.input, stroke.out),
            strokeColorField,
          ),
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
