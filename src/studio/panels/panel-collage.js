// 撕纸拼贴：把一张图撕成几条、歪着贴上牛皮纸，再压两道胶带。
// 预览走 drawCustom —— 输出比原图大（多了一圈纸边），走不了通用预览。

import { outputSize } from "../../core/transform.js";
import { PAPERS, DEFAULT, collageSize, paintCollage } from "../../core/collage.js";
import { makeCanvas, encodeCanvas } from "../../core/encode.js";
import { formatBytes, stripExt, baseName } from "../../core/format.js";
import { el } from "../../ui/dom.js";
import { field, group, seg, slider, formatSeg, primaryBtn, ghostBtn, hint, statRow } from "../controls.js";
import { download, currentCanvas } from "../workspace.js";

/** 预览只用这么大的源图 —— 拼贴要连画布带阴影算一遍，原尺寸会卡 */
const PREVIEW_EDGE = 900;

export function collagePanel(ws) {
  return {
    title: "撕纸拼贴",
    desc: "把图撕成几条歪着贴上纸，压两道胶带。做手账、剪贴簿、随手记那种不平整的观感。",
    build() {
      const opts = { ...DEFAULT, format: "png", quality: 0.92 };
      const stats = el("div.stats");
      const EXT = { png: "png", jpeg: "jpg", webp: "webp" };

      const paperSeg = seg(
        PAPERS.map(([key, label]) => [key, label]),
        opts.paper,
        (key) => {
          opts.paper = key;
          refresh();
        },
      );

      const pieces = slider({
        min: 1,
        max: 8,
        value: opts.pieces,
        format: (v) => (v === 1 ? "整张不撕" : `撕成 ${v} 条`),
        onInput: (v) => {
          opts.pieces = v;
          refresh();
        },
      });

      const margin = slider({
        min: 0,
        max: 14,
        value: opts.margin,
        format: (v) => (v === 0 ? "不留边" : `${v}%`),
        onInput: (v) => {
          opts.margin = v;
          refresh();
        },
      });

      const tear = slider({
        min: 0,
        max: 8,
        step: 0.2,
        value: opts.tear,
        format: (v) => (v === 0 ? "切边齐整" : v >= 5 ? "撕得很碎" : "手撕边"),
        onInput: (v) => {
          opts.tear = v;
          refresh();
        },
      });

      const spread = slider({
        min: 0,
        max: 100,
        value: opts.spread,
        format: (v) => (v === 0 ? "摆得正" : `${v}%`),
        onInput: (v) => {
          opts.spread = v;
          refresh();
        },
      });

      const tilt = slider({
        min: 0,
        max: 12,
        step: 0.2,
        value: opts.tilt,
        format: (v) => (v === 0 ? "不歪" : `${v}°`),
        onInput: (v) => {
          opts.tilt = v;
          refresh();
        },
      });

      const shadow = slider({
        min: 0,
        max: 60,
        value: opts.shadow,
        format: (v) => (v === 0 ? "不要" : v >= 40 ? "很重" : v >= 18 ? "中等" : "轻微"),
        onInput: (v) => {
          opts.shadow = v;
          refresh();
        },
      });

      const tapeSeg = seg(
        [
          ["yes", "贴胶带"],
          ["no", "不贴"],
        ],
        opts.tape ? "yes" : "no",
        (key) => {
          opts.tape = key === "yes";
          refresh();
        },
      );

      const tapeColor = el("input.color-input", {
        type: "color",
        value: opts.tapeColor,
        oninput: () => {
          opts.tapeColor = tapeColor.value;
          refresh();
        },
      });

      const tapeAlpha = slider({
        min: 20,
        max: 100,
        value: Math.round(opts.tapeAlpha * 100),
        format: (v) => (v >= 95 ? "实心" : `${v}%`),
        onInput: (v) => {
          opts.tapeAlpha = v / 100;
          refresh();
        },
      });

      const seedSlider = slider({
        min: 1,
        max: 60,
        value: opts.seed,
        format: (v) => `第 ${v} 种撕法`,
        onInput: (v) => {
          opts.seed = v;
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

      const tapeColorField = field("胶带色", tapeColor);
      const tapeAlphaField = field("胶带浓度", tapeAlpha.input, tapeAlpha.out);
      const qualityField = field("质量", quality.input, quality.out);

      const fmtSeg = formatSeg(["png", "jpeg", "webp"], opts.format, (f) => {
        opts.format = f;
        qualityField.hidden = f === "png";
      });
      qualityField.hidden = opts.format === "png";

      function syncTape() {
        tapeColorField.hidden = !opts.tape;
        tapeAlphaField.hidden = !opts.tape;
      }

      function refresh() {
        if (!ws.doc) {
          stats.replaceChildren(statRow("提示", "先选一张图片"));
          ws.render();
          return;
        }
        const src = outputSize(ws.state);
        const out = collageSize(src.width, src.height, opts);
        stats.replaceChildren(
          statRow("原尺寸", `${src.width} × ${src.height}`),
          statRow("输出尺寸", `${out.width} × ${out.height}`),
          statRow("纸边", out.margin > 0 ? `四周 ${out.margin}px` : "没有"),
          statRow("撕法", opts.pieces === 1 ? "整张不撕" : `撕成 ${opts.pieces} 条`),
        );
        ws.render();
      }

      ws.drawCustom = () => {
        if (!ws.doc) return;
        const src = currentCanvas(ws, PREVIEW_EDGE);
        const out = collageSize(src.width, src.height, opts);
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
        paintCollage(ctx, src, src.width, src.height, c.width, c.height, opts);
        ws.preview = {
          width: c.width,
          height: c.height,
          out: { width: out.width, height: out.height },
          scale: k,
        };
      };

      const saveBtn = primaryBtn("拼贴并下载", async () => {
        if (!ws.doc) return;
        saveBtn.disabled = true;
        ws.status.show("正在拼贴…");
        try {
          const src = currentCanvas(ws);
          const out = collageSize(src.width, src.height, opts);
          const canvas = makeCanvas(out.width, out.height);
          // 纸底本身就是不透明的，JPEG 不会变黑；贴图带透明时纸色会透出来，这正是想要的效果
          paintCollage(canvas.getContext("2d"), src, src.width, src.height, out.width, out.height, opts);
          const base = stripExt(baseName(ws.doc.file?.name || "image")) || "image";
          const filename = `${base}-collage.${EXT[opts.format]}`;
          const blob = await encodeCanvas(canvas, { format: opts.format, quality: opts.quality });
          download(blob, filename);
          ws.status.done(`已导出 ${out.width} × ${out.height} · ${formatBytes(blob.size)}`);
        } catch (err) {
          ws.toast(`拼贴失败：${err.message}`, { type: "error" });
          ws.status.error("拼贴失败");
        } finally {
          saveBtn.disabled = false;
        }
      });

      const resetBtn = ghostBtn("回到默认", () => {
        Object.assign(opts, DEFAULT, { format: "png", quality: 0.92 });
        pieces.set(opts.pieces);
        margin.set(opts.margin);
        tear.set(opts.tear);
        spread.set(opts.spread);
        tilt.set(opts.tilt);
        shadow.set(opts.shadow);
        seedSlider.set(opts.seed);
        tapeAlpha.set(Math.round(opts.tapeAlpha * 100));
        paperSeg.set(opts.paper);
        tapeSeg.set(opts.tape ? "yes" : "no");
        tapeColor.value = opts.tapeColor;
        fmtSeg.set(opts.format);
        qualityField.hidden = opts.format === "png";
        syncTape();
        refresh();
      });

      const onImage = () => refresh();
      const off1 = ws.on("load", onImage);
      const off2 = ws.on("select", onImage);

      syncTape();
      refresh();

      return {
        nodes: [
          group("纸", paperSeg, field("纸边", margin.input, margin.out)),
          group(
            "撕",
            field("条数", pieces.input, pieces.out),
            field("撕口", tear.input, tear.out),
            field("撕法", seedSlider.input, seedSlider.out),
            hint("同一种撕法每次都长一样，换「撕法」就是换一张纸重撕一遍。"),
          ),
          group(
            "贴",
            field("错开", spread.input, spread.out),
            field("歪斜", tilt.input, tilt.out),
            field("阴影", shadow.input, shadow.out),
          ),
          group("胶带", tapeSeg, tapeColorField, tapeAlphaField),
          group("输出", fmtSeg, qualityField),
          group("尺寸", stats),
          group("带走", saveBtn, resetBtn),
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
