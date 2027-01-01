// 条形码：把一串编号编成黑白条贴在画面上，或者单独存一张条码。
// 预览走 drawCustom —— 条码要按整数模块对齐，走通用缩放预览会糊边。

import { outputSize } from "../../core/transform.js";
import {
  DEFAULT as BC_DEFAULT,
  FORMATS,
  barcodeSize,
  describe,
  encodeBars,
  paintBarcode,
  quietOf,
} from "../../core/barcode.js";
import { makeCanvas, encodeCanvas } from "../../core/encode.js";
import { formatBytes, stripExt, baseName } from "../../core/format.js";
import { el } from "../../ui/dom.js";
import { field, group, seg, slider, formatSeg, primaryBtn, ghostBtn, hint, statRow } from "../controls.js";
import { download, currentCanvas } from "../workspace.js";

const PREVIEW_EDGE = 900;
const SPOTS = [
  ["bottom", "底部居中"],
  ["br", "右下"],
  ["tl", "左上"],
  ["center", "正中"],
  ["none", "只出条码"],
];
const EXT = { png: "png", jpeg: "jpg", webp: "webp" };

export function barcodePanel(ws) {
  return {
    title: "条形码",
    desc: "把编号编成 Code 128 或商品码 EAN-13，贴在画面下方，或者单独存一张。计算全在本地，不联网。",
    build() {
      const opts = {
        ...BC_DEFAULT,
        text: "",
        // 码制（Code 128 / EAN-13）与导出格式是两件事，各存一个字段
        symbology: BC_DEFAULT.format,
        outFormat: "png",
        spot: ws.doc ? "bottom" : "none",
        width: 62,
        height: 22,
        pad: 10,
        showText: true,
        dark: "#000000",
        light: "#ffffff",
        quality: 0.92,
      };
      const stats = el("div.stats");
      let exporting = false;
      const moduleSize = slider({
        min: 2, max: 16, value: 4,
        format: value => value + " px", onInput: () => refresh(),
      });
      const moduleField = field("每格宽度", moduleSize.input, moduleSize.out);

      const textInput = el("textarea.qr-text", {
        rows: 2,
        placeholder: "ABC-1234 或 590123412345（EAN-13 可只填 12 位，校验位自动补）",
        oninput: () => {
          opts.text = textInput.value;
          refresh();
        },
      });

      const fmtSeg = seg(FORMATS, opts.symbology, (key) => {
        opts.symbology = key;
        refresh();
      });

      const spotSeg = seg(SPOTS, opts.spot, (key) => {
        opts.spot = key;
        refresh();
      });

      const width = slider({
        min: 20,
        max: 100,
        value: opts.width,
        format: (v) => `${v}% 画宽`,
        onInput: (v) => {
          opts.width = v;
          refresh();
        },
      });

      const barHeight = slider({
        min: 6,
        max: 30,
        value: opts.height,
        format: (v) => `${v}% 短边`,
        onInput: (v) => {
          opts.height = v;
          refresh();
        },
      });

      const pad = slider({
        min: 0,
        max: 30,
        value: opts.pad,
        format: (v) => (v === 0 ? "紧贴" : `${v} 格静区`),
        onInput: (v) => {
          opts.pad = v;
          refresh();
        },
      });

      const textSeg = seg(
        [
          ["yes", "带编号"],
          ["no", "不带"],
        ],
        opts.showText ? "yes" : "no",
        (key) => {
          opts.showText = key === "yes";
          refresh();
        },
      );

      const darkInput = el("input.color-input", {
        type: "color",
        value: opts.dark,
        oninput: () => {
          opts.dark = darkInput.value;
          refresh();
        },
      });

      const lightInput = el("input.color-input", {
        type: "color",
        value: opts.light,
        oninput: () => {
          opts.light = lightInput.value;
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

      const qualityField = field("质量", quality.input, quality.out);
      const outSeg = formatSeg(["png", "jpeg", "webp"], opts.outFormat, (f) => {
        opts.outFormat = f;
        qualityField.hidden = f === "png";
      });
      qualityField.hidden = true;

      /** 现在这段内容能不能编出来 */
      function current() {
        const text = opts.text.trim();
        if (!text) return { error: "先填一段内容" };
        try {
          return { code: encodeBars(text, opts.symbology) };
        } catch (err) {
          return { error: err.message };
        }
      }

      /** 条高按短边百分比换算，至少 8px，保证导出时有条可看 */
      function metrics(code, w, h) {
        // 单独出码不依赖底图或预览缩放。三处共用同一基准。
        const short = opts.spot === "none" ? 800 : Math.min(w, h);
        const bar = opts.spot === "none"
          ? Math.max(24, Math.round(short * (opts.height / 100)))
          : Math.max(8, Math.round(short * (opts.height / 100)));
        const quiet = quietOf(code, opts.pad);
        const quietModules = opts.spot === "none" ? Math.max(quiet, 10) : quiet;
        const want = opts.spot === "none" ? 0 : Math.round(w * (opts.width / 100));
        const byWidth = want > 0 ? Math.floor(want / (code.modules + quietModules * 2)) : 0;
        // 独立出码使用用户选择的整数模块宽度。
        const module = opts.spot === "none" ? moduleSize.input.valueAsNumber : Math.max(1, byWidth);
        const size = barcodeSize(code, {
          module,
          quiet: quietModules,
          height: bar,
          showText: opts.showText,
        });
        return { module, quiet: quietModules, bar, size };
      }

      function spotAt(size, w, h, gap) {
        const side = size.width;
        const inset = Math.round(Math.min(w, h) * 0.03);
        if (opts.spot === "center") {
          return { x: Math.round((w - side) / 2), y: Math.round((h - size.height) / 2) };
        }
        if (opts.spot === "none") return { x: 0, y: 0 };
        if (opts.spot === "br") return { x: w - side - inset, y: h - size.height - inset };
        if (opts.spot === "tl") return { x: inset, y: inset };
        return { x: Math.round((w - side) / 2), y: h - size.height - (gap || 0) - inset };
      }

      const noRoom = "底图容不下完整条码，请换大图或选择「只出条码」。";
      function fits(code, w, h) {
        if (opts.spot === "none") return true;
        const {size} = metrics(code, w, h);
        const {x, y} = spotAt(size, w, h, 0);
        return x >= 0 && y >= 0 && x + size.width <= w && y + size.height <= h;
      }

      const relativeField = field("画宽", width.input, width.out);
      function refresh() {
        const standalone = opts.spot === "none";
        moduleField.hidden = !standalone;
        relativeField.hidden = standalone;
        const box = current();
        saveBtn.disabled = exporting || !!box.error || (!standalone && !ws.doc);
        if (!ws.doc && !standalone) {
          stats.replaceChildren(statRow("提示", "先选一张图片，或改用独立出码"));
          ws.render();
          return;
        }
        const src = ws.doc ? outputSize(ws.state) : {width:0, height:0};
        if (box.error) {
          stats.replaceChildren(
            ...(standalone ? [] : [statRow("原尺寸", `${src.width} × ${src.height}`)]),
            statRow("内容", box.error),
          );
          ws.render();
          return;
        }
        if (!fits(box.code, src.width, src.height)) {
          saveBtn.disabled = true;
          stats.replaceChildren(statRow("尺寸不足", noRoom));
          ws.render();
          return;
        }
        const m = metrics(box.code, src.width, src.height);
        const rows = [
          ...(standalone ? [] : [statRow("原尺寸", `${src.width} × ${src.height}`)]),
          statRow("条码", describe(box.code)),
          statRow(opts.spot === "none" ? "输出尺寸" : "贴上去多大", `${m.size.width} × ${m.size.height}px`),
          statRow("一格", `${m.module}px · 静区 ${m.quiet} 格`),
        ];
        if (m.module < 2) {
          rows.push(statRow("提醒", "每格不足 2 像素。请调大画宽，或换更宽的底图。"));
        }
        stats.replaceChildren(...rows);
        ws.render();
      }

      ws.drawCustom = () => {
        if (!ws.doc) return;
        const box = current();
        const src = currentCanvas(ws, PREVIEW_EDGE);
        const c = ws.canvas;
        const target = outputSize(ws.state);
        if (box.error || !fits(box.code, target.width, target.height)) {
          // 内容编不出来时只画原图，别把预览整块留空
          const kk = Math.min(1, (ws.stage.clientWidth - 40) / src.width, (ws.stage.clientHeight - 40) / src.height);
          c.width = Math.max(1, Math.round(src.width * kk));
          c.height = Math.max(1, Math.round(src.height * kk));
          c.style.width = `${c.width}px`;
          c.style.height = `${c.height}px`;
          const ctx = c.getContext("2d");
          ctx.clearRect(0, 0, c.width, c.height);
          ctx.drawImage(src, 0, 0, c.width, c.height);
          ws.preview = { width: c.width, height: c.height, out: { width: src.width, height: src.height }, scale: kk };
          return;
        }

        const m = metrics(box.code, src.width, src.height);
        const outW = opts.spot === "none" ? m.size.width : src.width;
        const outH = opts.spot === "none" ? m.size.height : src.height;
        const kk = Math.min(1, (ws.stage.clientWidth - 40) / outW, (ws.stage.clientHeight - 40) / outH);
        c.width = Math.max(1, Math.round(outW * kk));
        c.height = Math.max(1, Math.round(outH * kk));
        c.style.width = `${c.width}px`;
        c.style.height = `${c.height}px`;

        const ctx = c.getContext("2d");
        ctx.clearRect(0, 0, c.width, c.height);
        if (opts.spot !== "none") {
          ctx.drawImage(src, 0, 0, c.width, c.height);
        } else {
          ctx.fillStyle = opts.light;
          ctx.fillRect(0, 0, c.width, c.height);
        }
        const at = spotAt(m.size, src.width, src.height, 0);
        const scaledModule = Math.max(0.5, m.module * kk);
        paintBarcode(ctx, box.code, {
          x: Math.round(at.x * kk),
          y: Math.round(at.y * kk),
          module: scaledModule,
          quiet: m.quiet,
          height: Math.max(4, m.bar * kk),
          showText: opts.showText,
          dark: opts.dark,
          light: opts.spot === "none" ? null : opts.light,
        });
        ws.preview = { width: c.width, height: c.height, out: { width: outW, height: outH }, scale: kk };
      };

      const saveBtn = primaryBtn("导出", async () => {
        if (exporting || (!ws.doc && opts.spot !== "none")) return;
        const box = current();
        if (box.error) {
          ws.toast(box.error, { type: "error", ttl: 4000 });
          return;
        }
        const fmt = opts.outFormat;
        exporting = true;
        saveBtn.disabled = true;
        ws.status.show("正在画条码…");
        try {
          const code = box.code;
          const src = opts.spot === "none" ? null : currentCanvas(ws);
          const w = src ? src.width : 0;
          const h = src ? src.height : 0;
          if (!fits(code, w, h)) throw new Error(noRoom);
          const m = metrics(code, w, h);
          const outW = src ? w : m.size.width;
          const outH = src ? h : m.size.height;
          const canvas = makeCanvas(outW, outH);
          const ctx = canvas.getContext("2d");
          if (src) {
            ctx.drawImage(src, 0, 0, outW, outH);
          } else {
            ctx.fillStyle = opts.light;
            ctx.fillRect(0, 0, outW, outH);
          }
          const at = spotAt(m.size, w, h, 0);
          paintBarcode(ctx, code, {
            x: at.x,
            y: at.y,
            module: m.module,
            quiet: m.quiet,
            height: m.bar,
            showText: opts.showText,
            dark: opts.dark,
            light: src ? opts.light : null,
          });
          const base = stripExt(baseName(ws.doc?.file?.name || "image")) || "image";
          const filename = `${base}-barcode.${EXT[fmt]}`;
          const blob = await encodeCanvas(canvas, { format: fmt, quality: opts.quality });
          download(blob, filename);
          ws.status.done(`已导出 ${outW} × ${outH} · ${formatBytes(blob.size)}`);
        } catch (err) {
          ws.toast(`导出失败：${err.message}`, { type: "error" });
          ws.status.error("条码导出失败");
        } finally {
          exporting = false;
          refresh();
        }
      });

      const resetBtn = ghostBtn("清空内容", () => {
        opts.text = "";
        textInput.value = "";
        refresh();
      });

      saveBtn.dataset.ownState = "true";
      const onImage = () => refresh();
      const off1 = ws.on("load", onImage);
      const off2 = ws.on("select", onImage);
      const offDocs = ws.on("docs", onImage);

      refresh();

      return {
        keepOnDocChange: true,
        nodes: [
          group("内容", textInput, hint("Code 128 放得下字母、数字和常用符号；EAN-13 只放数字，填 12 位会自动补校验位。")),
          group("码制", fmtSeg),
          group("位置", spotSeg, relativeField, moduleField),
          group(
            "样子",
            field("条高", barHeight.input, barHeight.out),
            field("静区", pad.input, pad.out),
            textSeg,
            field("条色", darkInput),
            field("底色", lightInput),
            hint("条码靠黑白反差读，底色一定要浅。印在深色商品上，先垫一块白底再贴。"),
          ),
          group("输出", outSeg, qualityField),
          group("尺寸", stats),
          group("带走", saveBtn, resetBtn),
        ],
        dispose() {
          off1();
          off2();
          offDocs();
          ws.drawCustom = null;
          ws.render();
        },
      };
    },
  };
}
