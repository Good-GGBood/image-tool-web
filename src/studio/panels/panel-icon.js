// 版式：favicon。一张图出多档尺寸的 .ico，顺带给出各档 PNG 预览。
//
// 为什么要自己拼 ICO：.ico 只是一张目录表加若干张图，Vista 之后目录项里能直接放 PNG，
// 所以不用写 BMP + AND 掩码。拼装逻辑在 src/core/ico.js，这里只负责把图缩到各档尺寸。

import { el } from "../../ui/dom.js";
import { makeCanvas, ctx2d, encodeCanvas } from "../../core/encode.js";
import { buildIco } from "../../core/ico.js";
import { baseName, formatBytes, stripExt } from "../../core/format.js";
import { field, group, chips, slider, primaryBtn, statRow, hint } from "../controls.js";
import { download, currentCanvas } from "../workspace.js";

const ALL_SIZES = [16, 24, 32, 48, 64, 128, 256];
const BG = [["transparent", "透明"], ["#ffffff", "白底"], ["#000000", "黑底"]];

/** 把任意比例的图放进正方形：等比缩放居中，留白由 bg 填 */
function iconCanvas(src, size, opts) {
  const canvas = makeCanvas(size, size);
  const ctx = ctx2d(canvas);
  ctx.clearRect(0, 0, size, size);

  if (opts.bg !== "transparent") {
    ctx.fillStyle = opts.bg;
    ctx.fillRect(0, 0, size, size);
  }

  const inner = Math.max(1, Math.round(size * (1 - opts.pad * 2)));
  const k = Math.min(inner / src.width, inner / src.height);
  const dw = Math.max(1, Math.round(src.width * k));
  const dh = Math.max(1, Math.round(src.height * k));
  const dx = Math.round((size - dw) / 2);
  const dy = Math.round((size - dh) / 2);

  // 小尺寸上圆角会吃掉大量像素，16px 不裁
  const radius = size >= 32 ? Math.round(size * opts.radius) : 0;
  if (radius > 0) {
    ctx.save();
    ctx.beginPath();
    if (typeof ctx.roundRect === "function") ctx.roundRect(0, 0, size, size, radius);
    else ctx.rect(0, 0, size, size);
    ctx.clip();
  }
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(src, 0, 0, src.width, src.height, dx, dy, dw, dh);
  if (radius > 0) ctx.restore();

  return canvas;
}

export function iconPanel(ws) {
  return {
    title: "favicon",
    desc: "一张图出多档尺寸的 .ico。勾选要哪几档，生成后直接给网站用。",
    build() {
      const opts = { sizes: [16, 32, 48, 256], pad: 0.06, radius: 0.2, bg: "transparent" };

      const preview = el("div.icon-preview");
      const stats = el("div.stats");
      let full = null;

      const sizeBox = el("div.chips");
      const sizeBtns = ALL_SIZES.map((size) => {
        const on = opts.sizes.includes(size);
        const b = el("button.chip", { type: "button", text: `${size}`, "aria-pressed": String(on) });
        b.addEventListener("click", () => {
          const has = opts.sizes.includes(size);
          opts.sizes = has ? opts.sizes.filter((s) => s !== size) : [...opts.sizes, size].sort((a, b2) => a - b2);
          b.setAttribute("aria-pressed", String(!has));
          refresh();
        });
        return b;
      });
      sizeBox.append(...sizeBtns);

      const padInput = slider({
        min: 0, max: 20, step: 1, value: Math.round(opts.pad * 100),
        format: (v) => `${v}%`,
        onInput: (v) => { opts.pad = v / 100; refresh(); },
      });
      const radiusInput = slider({
        min: 0, max: 50, step: 1, value: Math.round(opts.radius * 100),
        format: (v) => `${v}%`,
        onInput: (v) => { opts.radius = v / 100; refresh(); },
      });
      const bgSeg = chips(BG, opts.bg, (v) => { opts.bg = v; refresh(); });

      function refresh() {
        preview.replaceChildren();
        stats.replaceChildren();

        if (!ws.doc) {
          stats.append(statRow("提示", "先选一张图片"));
          return;
        }

        if (!opts.sizes.length) {
          stats.append(statRow("提示", "至少勾选一档尺寸"));
          preview.append(el("span.hint", { text: "没勾尺寸就没什么可生成的。" }));
          return;
        }

        full ||= currentCanvas(ws);
        // 只预览小档：大档在侧栏里看不出差别，白占地方
        const shown = opts.sizes.filter((s) => s <= 64);
        for (const size of (shown.length ? shown : [opts.sizes])) {
          const src = iconCanvas(full, size, opts);
          const box = el("canvas", { width: String(size), height: String(size), title: `${size} × ${size}` });
          ctx2d(box).drawImage(src, 0, 0);
          preview.append(box);
        }

        stats.append(
          statRow("尺寸档", `${opts.sizes.length} 档：${opts.sizes.join(" / ")}`),
          statRow("原图", `${full.width} × ${full.height}`),
          statRow("留白", `${Math.round(opts.pad * 100)}%`),
        );
      }

      async function run() {
        if (!ws.doc) return;
        if (!opts.sizes.length) { ws.toast("至少勾选一档尺寸", { type: "error" }); return; }
        runBtn.disabled = true;
        try {
          full ||= currentCanvas(ws);
          const entries = [];
          for (const size of opts.sizes) {
            const blob = await encodeCanvas(iconCanvas(full, size, opts), { format: "png" });
            entries.push({ width: size, height: size, png: new Uint8Array(await blob.arrayBuffer()) });
          }
          const bytes = buildIco(entries);
          const name = `${stripExt(baseName(ws.doc.file?.name || "image")) || "image"}.ico`;
          download(new Blob([bytes], { type: "image/x-icon" }), name);
          stats.append(statRow("ICO 体积", formatBytes(bytes.byteLength)));
          ws.status.done(`${name} · ${formatBytes(bytes.byteLength)}`);
        } catch (err) {
          ws.toast(`生成失败：${err.message}`, { type: "error" });
        } finally {
          runBtn.disabled = false;
        }
      }

      const runBtn = primaryBtn("生成并下载 .ico", run);

      const onImage = () => { full = null; refresh(); };
      const offLoad = ws.on("load", onImage);
      const offSelect = ws.on("select", onImage);
      refresh();

      return {
        nodes: [
          group("预览", preview),
          group("尺寸", sizeBox, hint("16/32 给浏览器标签页，48 给桌面快捷方式，256 给应用图标。")),
          group("外观", field("留白", padInput.input, padInput.out), field("圆角", radiusInput.input, radiusInput.out), field("底色", bgSeg)),
          group("结果", stats),
          group("带走", runBtn, hint("ICO 里每档都是一张 PNG —— Vista 之后 Windows 原生认这种写法。")),
        ],
        dispose() { offLoad(); offSelect(); },
      };
    },
  };
}
