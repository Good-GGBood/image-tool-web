// 二维码：把一段文字/链接编成二维码，贴在画面的四角或正中，也能只存二维码本身。
// 预览走 drawCustom —— 二维码要按整数模块对齐，走不了通用缩放预览。

import { outputSize } from "../../core/transform.js";
import { DEFAULT as QR_DEFAULT, ECCS, capacityOf, encodeQr, paintQr } from "../../core/qr.js";
import { makeCanvas, encodeCanvas } from "../../core/encode.js";
import { formatBytes, stripExt, baseName } from "../../core/format.js";
import { el } from "../../ui/dom.js";
import { field, group, seg, slider, formatSeg, primaryBtn, ghostBtn, hint, statRow } from "../controls.js";
import { download, currentCanvas } from "../workspace.js";

const PREVIEW_EDGE = 900;
const SPOTS = [
  ["br", "右下"],
  ["bl", "左下"],
  ["tr", "右上"],
  ["tl", "左上"],
  ["center", "正中"],
  ["none", "只出二维码"],
];
const EXT = { png: "png", jpeg: "jpg", webp: "webp" };

export function qrPanel(ws) {
  return {
    title: "二维码",
    desc: "把链接或一段文字编成二维码，贴在画面角上，或者单独存一张。编码全在本地算，不联网。",
    build() {
      const opts = { ...QR_DEFAULT, text: "", spot: ws.doc ? "br" : "none", scale: 22, pad: 2, dark: "#000000", light: "#ffffff", round: 0, format: "png", quality: 0.92 };
      const stats = el("div.stats");
      let exporting = false;
      const moduleSize = slider({
        min: 2, max: 16, value: 8,
        format: value => value + " px", onInput: () => refresh(),
      });
      const moduleField = field("每格宽度", moduleSize.input, moduleSize.out);

      const textInput = el("textarea.qr-text", {
        rows: 3,
        placeholder: "https://example.com 或任何一段文字",
        oninput: () => {
          opts.text = textInput.value;
          refresh();
        },
      });

      const eccSeg = seg(ECCS, opts.ecc, (key) => {
        opts.ecc = key;
        refresh();
      });

      const spotSeg = seg(SPOTS, opts.spot, (key) => {
        opts.spot = key;
        refresh();
      });

      const scale = slider({
        min: 8,
        max: 60,
        value: opts.scale,
        format: (v) => `${v}% 短边`,
        onInput: (v) => {
          opts.scale = v;
          refresh();
        },
      });

      const pad = slider({
        min: 0,
        max: 6,
        value: opts.pad,
        format: (v) => (v === 0 ? "紧贴" : `${v} 格静区`),
        onInput: (v) => {
          opts.pad = v;
          refresh();
        },
      });

      const round = slider({
        min: 0,
        max: 30,
        value: opts.round,
        format: (v) => (v === 0 ? "直角" : `${v}%`),
        onInput: (v) => {
          opts.round = v;
          refresh();
        },
      });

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
      const fmtSeg = formatSeg(["png", "jpeg", "webp"], opts.format, (f) => {
        opts.format = f;
        qualityField.hidden = f === "png";
      });
      qualityField.hidden = true;

      /** 现在这段内容能不能编出来 */
      function current() {
        const text = opts.text.trim();
        if (!text) return { error: "先填一段内容" };
        try {
          return { qr: encodeQr(text, { ecc: opts.ecc }) };
        } catch (err) {
          return { error: err.message };
        }
      }

      const noRoom = "底图容不下完整二维码，请换大图或选择「只出二维码」。";
      function fits(qr, w, h) {
        if (opts.spot === "none") return true;
        const module = moduleFor(qr, w, h);
        const side = (qr.size + opts.pad * 2) * module;
        const {x, y} = spotAt(qr, w, h, module);
        return x >= 0 && y >= 0 && x + side <= w && y + side <= h;
      }

      const relativeField = field("大小", scale.input, scale.out);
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
        const qr = box.qr;
        if (!fits(box.qr, src.width, src.height)) {
          saveBtn.disabled = true;
          stats.replaceChildren(statRow("尺寸不足", noRoom));
          ws.render();
          return;
        }
        const module = moduleFor(qr, src.width, src.height);
        const side = (qr.size + opts.pad * 2) * module;
        stats.replaceChildren(
          ...(standalone ? [] : [statRow("原尺寸", `${src.width} × ${src.height}`)]),
          statRow("二维码", `${qr.size} × ${qr.size} 格 · 第 ${qr.version} 版 ${qr.ecc} 级`),
          statRow(standalone ? "输出尺寸" : "贴上去多大", `${side} × ${side}px`),
          statRow("内容长度", `${qr.bytes} 字节`),
          statRow("余量", `还能放 ${capacityOf(qr.version, qr.ecc) - qr.bytes} 字节`),
        );
        ws.render();
      }

      /** 二维码每格多少像素：贴图按短边比例算，独立出码按每格像素数 */
      function moduleFor(qr, w, h) {
        if (opts.spot === "none") return moduleSize.input.valueAsNumber;
        const short = Math.min(w, h);
        const want = (short * opts.scale) / 100;
        return Math.max(1, Math.floor(want / (qr.size + opts.pad * 2)));
      }

      /** 贴到哪：静区已经含在边长里，所以四角要再让开一点才不顶边 */
      function spotAt(qr, w, h, module) {
        const side = (qr.size + opts.pad * 2) * module;
        const inset = Math.round(Math.min(w, h) * 0.02);
        if (opts.spot === "center") {
          return { x: Math.round((w - side) / 2), y: Math.round((h - side) / 2) };
        }
        if (opts.spot === "none") return { x: 0, y: 0 };
        const right = opts.spot === "br" || opts.spot === "tr";
        const bottom = opts.spot === "br" || opts.spot === "bl";
        return {
          x: right ? w - side - inset : inset,
          y: bottom ? h - side - inset : inset,
        };
      }

      ws.drawCustom = () => {
        if (!ws.doc) return;
        const box = current();
        const src = currentCanvas(ws, PREVIEW_EDGE);
        const c = ws.canvas;

        const target = outputSize(ws.state);
        if (box.error || !fits(box.qr, target.width, target.height)) {
          // 内容编不出来时只画原图，别把预览整块留空
          const k = Math.min(1, (ws.stage.clientWidth - 40) / src.width, (ws.stage.clientHeight - 40) / src.height);
          c.width = Math.max(1, Math.round(src.width * k));
          c.height = Math.max(1, Math.round(src.height * k));
          c.style.width = `${c.width}px`;
          c.style.height = `${c.height}px`;
          const ctx = c.getContext("2d");
          ctx.clearRect(0, 0, c.width, c.height);
          ctx.drawImage(src, 0, 0, c.width, c.height);
          ws.preview = { width: c.width, height: c.height, out: { width: src.width, height: src.height }, scale: k };
          return;
        }

        const qr = box.qr;
        // 屏幕预览按预览图的尺寸算模块，导出时按全分辨率再算一遍，
        // 两边都是整数格，所以不会出现半格糊边
        const src2 = src;
        const module = Math.max(1, moduleFor(qr, src2.width, src2.height));
        const side = (qr.size + opts.pad * 2) * module;
        const outW = opts.spot === "none" ? side : src2.width;
        const outH = opts.spot === "none" ? side : src2.height;

        const k = Math.min(1, (ws.stage.clientWidth - 40) / outW, (ws.stage.clientHeight - 40) / outH);
        c.width = Math.max(1, Math.round(outW * k));
        c.height = Math.max(1, Math.round(outH * k));
        c.style.width = `${c.width}px`;
        c.style.height = `${c.height}px`;

        const ctx = c.getContext("2d");
        ctx.clearRect(0, 0, c.width, c.height);
        if (opts.spot !== "none") {
          ctx.drawImage(src2, 0, 0, c.width, c.height);
        } else {
          ctx.fillStyle = opts.light;
          ctx.fillRect(0, 0, c.width, c.height);
        }
        const at = spotAt(qr, src2.width, src2.height, module);
        paintQr(ctx, qr, {
          x: Math.round(at.x * k),
          y: Math.round(at.y * k),
          module: Math.max(0.5, module * k),
          quiet: opts.pad,
          dark: opts.dark,
          light: opts.spot === "none" ? null : opts.light,
          round: Math.round((opts.round / 100) * side * k),
        });
        ws.preview = { width: c.width, height: c.height, out: { width: outW, height: outH }, scale: k };
      };

      const saveBtn = primaryBtn("导出", async () => {
        if (exporting || (!ws.doc && opts.spot !== "none")) return;
        const box = current();
        if (box.error) {
          ws.toast(box.error, { type: "error", ttl: 4000 });
          return;
        }
        exporting = true;
        saveBtn.disabled = true;
        ws.status.show("正在编二维码…");
        try {
          const qr = box.qr;
          const src = opts.spot === "none" ? null : currentCanvas(ws);
          const w = src ? src.width : 0;
          const h = src ? src.height : 0;
          if (!fits(qr, w, h)) throw new Error(noRoom);
          const module = moduleFor(qr, w, h);
          const side = (qr.size + opts.pad * 2) * module;
          const outW = src ? w : side;
          const outH = src ? h : side;
          const canvas = makeCanvas(outW, outH);
          const ctx = canvas.getContext("2d");
          if (src) {
            ctx.drawImage(src, 0, 0, outW, outH);
          } else {
            ctx.fillStyle = opts.light;
            ctx.fillRect(0, 0, outW, outH);
          }
          const at = spotAt(qr, w, h, module);
          paintQr(ctx, qr, {
            x: at.x,
            y: at.y,
            module,
            quiet: opts.pad,
            dark: opts.dark,
            light: src ? opts.light : null,
            round: Math.round((opts.round / 100) * side),
          });
          const { format, quality } = opts;
          const base = stripExt(baseName(ws.doc?.file?.name || "image")) || "image";
          const blob = await encodeCanvas(canvas, { format, quality });
          download(blob, `${base}-qr.${EXT[format]}`);
          ws.status.done(`已导出 ${outW} × ${outH} · ${formatBytes(blob.size)}`);
        } catch (err) {
          ws.toast(`导出失败：${err.message}`, { type: "error" });
          ws.status.error("二维码导出失败");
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
          group("内容", textInput, hint("链接、微信号、纯文本都行。字越多码越密，越难扫；码太大就换短链。")),
          group(
            "容错",
            eccSeg,
            hint("容错高，码被挡住一角也扫得出，但同样内容要更大的码。印在花底图上选「高」更稳。"),
          ),
          group("位置", spotSeg, relativeField, moduleField),
          group(
            "样子",
            field("静区", pad.input, pad.out),
            field("圆角", round.input, round.out),
            field("码色", darkInput),
            field("底色", lightInput),
            hint("码色和底色反差要够大：深码浅底最稳，反过来的「浅码深底」很多扫码器读不出。"),
          ),
          group("输出", fmtSeg, qualityField),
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
