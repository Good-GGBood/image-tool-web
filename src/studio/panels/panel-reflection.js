// 镜面倒影：原图下面接一段翻转的自身，向上渐隐，像放在玻璃台面上。
// 预览走 drawCustom —— 输出比原图高，通用预览摆不下。

import { outputSize } from "../../core/transform.js";
import { DEFAULT, MAX_BLUR, isIdentity, reflectionSize, drawReflection } from "../../core/reflection.js";
import { makeCanvas, encodeCanvas } from "../../core/encode.js";
import { formatBytes, stripExt, baseName } from "../../core/format.js";
import { el } from "../../ui/dom.js";
import { field, group, slider, formatSeg, primaryBtn, ghostBtn, hint, statRow } from "../controls.js";
import { download, currentCanvas } from "../workspace.js";

const PREVIEW_EDGE = 1200;
const EXT = { png: "png", jpeg: "jpg", webp: "webp" };
const BACKS = [
  [null, "透明"],
  ["#ffffff", "白"],
  ["#0f1117", "深"],
  ["#d9d2c5", "米"],
];

export function reflectionPanel(ws) {
  return {
    title: "镜面倒影",
    desc: "把图放倒在一片玻璃上：下面接一段翻转的自身，越往下越淡。背景色填在倒影底下，导出和预览一致。",
    build() {
      const opts = { ...DEFAULT, ratio: 0.5, back: null, format: "jpeg", quality: 0.92 };
      const stats = el("div.stats");

      const ratio = slider({
        min: 0, max: 100, step: 1, value: Math.round(opts.ratio * 100),
        format: (v) => `${v}%`,
        onInput: (v) => { opts.ratio = v / 100; refresh(); },
      });
      const gap = slider({
        min: 0, max: 20, step: 1, value: Math.round(opts.gap * 100),
        format: (v) => `${v}%`,
        onInput: (v) => { opts.gap = v / 100; refresh(); },
      });
      const fade = slider({
        min: 0, max: 100, step: 5, value: Math.round(opts.fade * 100),
        format: (v) => (v === 0 ? "不渐隐" : `${v}%`),
        onInput: (v) => { opts.fade = v / 100; refresh(); },
      });
      const blur = slider({
        min: 0, max: MAX_BLUR, step: 1, value: opts.blur,
        format: (v) => (v === 0 ? "不糊" : `${v}px`),
        onInput: (v) => { opts.blur = v; refresh(); },
      });

      const backSeg = el("div.seg");
      for (const [value, label] of BACKS) {
        const b = el("button", {
          type: "button", text: label,
          "aria-pressed": String(opts.back === value),
          onclick: () => {
            opts.back = value;
            for (const node of backSeg.children) {
              const on = node.dataset.back === (value ?? "");
              node.setAttribute("aria-pressed", String(on));
            }
            refresh();
          },
        });
        b.dataset.back = value ?? "";
        backSeg.append(b);
      }

      const quality = slider({
        min: 60, max: 95, step: 1, value: Math.round(opts.quality * 100),
        format: (v) => `${v}%`,
        onInput: (v) => { opts.quality = v / 100; },
      });
      const qualityField = field("质量", quality.input, quality.out);

      const fmtSeg = formatSeg(["jpeg", "png", "webp"], opts.format, (f) => {
        opts.format = f;
        qualityField.hidden = f === "png";
        opts.back = f === "png" ? opts.back : (opts.back ?? "#ffffff");
        refresh();
      });

      // 背景垫在透明处：drawReflection 开头就 clearRect，先铺会被抹掉；destination-over 只补空的地方
      function paintBack(ctx, width, height) {
        if (!opts.back) return;
        ctx.globalCompositeOperation = "destination-over";
        ctx.fillStyle = opts.back;
        ctx.fillRect(0, 0, width, height);
        ctx.globalCompositeOperation = "source-over";
      }

      function refresh() {
        qualityField.hidden = opts.format === "png";
        if (!ws.doc) {
          stats.replaceChildren(statRow("提示", "先选一张图片"));
          ws.render();
          return;
        }
        const src = outputSize(ws.state);
        const size = reflectionSize(src.width, src.height, opts);
        stats.replaceChildren(
          statRow("原尺寸", `${src.width} × ${src.height}`),
          statRow("输出尺寸", `${size.width} × ${size.height}`),
          statRow("倒影高度", size.reflH ? `${size.reflH}px（${Math.round(opts.ratio * 100)}%）` : "不生成"),
          statRow("空隙", size.gapPx ? `${size.gapPx}px` : "没有"),
        );
        ws.render();
      }

      ws.drawCustom = () => {
        if (!ws.doc) return;
        const src = currentCanvas(ws, PREVIEW_EDGE);
        const full = reflectionSize(src.width, src.height, opts);
        const boxW = Math.max(80, ws.stage.clientWidth - 40);
        const boxH = Math.max(80, ws.stage.clientHeight - 40);
        const k = Math.min(1, boxW / full.width, boxH / full.height);
        // drawReflection 的 width/height 是"源图占多大"，不是输出总高：给错的会把原图拉长
        const sw = Math.max(1, Math.round(src.width * k));
        const sh = Math.max(1, Math.round(src.height * k));
        const size = reflectionSize(sw, sh, opts);
        const c = ws.canvas;
        c.width = size.width;
        c.height = size.height;
        c.style.width = `${size.width}px`;
        c.style.height = `${size.height}px`;
        const ctx = c.getContext("2d");
        drawReflection(ctx, src, sw, sh, opts);
        paintBack(ctx, c.width, c.height);
        ws.preview = { width: size.width, height: size.height, out: { width: full.width, height: full.height }, scale: k };
      };

      const saveBtn = primaryBtn("加倒影并下载", async () => {
        if (!ws.doc) return;
        if (isIdentity(opts)) {
          ws.toast("倒影高度是 0，跟直接导出没区别", { type: "error", ttl: 4000 });
          return;
        }
        saveBtn.disabled = true;
        ws.status.show("正在合成倒影…");
        try {
          const src = currentCanvas(ws);
          const size = reflectionSize(src.width, src.height, opts);
          const canvas = makeCanvas(size.width, size.height);
          const ctx = canvas.getContext("2d");
          drawReflection(ctx, src, src.width, src.height, opts);
          paintBack(ctx, size.width, size.height);
          const usePng = opts.format === "png" || !opts.back;
          const blob = await encodeCanvas(canvas, {
            format: usePng ? "png" : opts.format,
            quality: opts.quality,
          });
          const base = stripExt(baseName(ws.doc.file?.name || "image")) || "image";
          const ext = usePng ? "png" : EXT[opts.format];
          download(blob, `${base}-reflect.${ext}`);
          ws.status.done(`已导出 ${size.width} × ${size.height} · ${formatBytes(blob.size)}${usePng && opts.format !== "png" ? "（透明背景只能存 PNG）" : ""}`);
        } catch (err) {
          ws.toast(`合成倒影失败：${err.message}`, { type: "error" });
          ws.status.error("合成倒影失败");
        } finally {
          saveBtn.disabled = false;
        }
      });

      const resetBtn = ghostBtn("不要倒影", () => {
        Object.assign(opts, DEFAULT);
        ratio.set(0); gap.set(Math.round(DEFAULT.gap * 100)); fade.set(Math.round(DEFAULT.fade * 100)); blur.set(0);
        refresh();
      });

      const onImage = () => refresh();
      const off1 = ws.on("load", onImage);
      const off2 = ws.on("select", onImage);
      refresh();

      return {
        nodes: [
          group("倒影", field("高度", ratio.input, ratio.out), field("空隙", gap.input, gap.out), hint("倒影是原图翻过来接在下面。高度 0 就是不加，图片还是原来的尺寸。")),
          group("渐隐", field("渐隐", fade.input, fade.out), field("模糊", blur.input, blur.out)),
          group("背景", backSeg, hint("倒影底下要有个底才能透出渐隐。选透明就只能存 PNG —— JPEG 没有透明通道。")),
          group("输出", fmtSeg, qualityField),
          group("尺寸", stats),
          group("带走", saveBtn, resetBtn, hint("倒影不生成新像素，是把原图翻过来再画一遍：原图之后又改了颜色、水印，倒影会跟着变。")),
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
