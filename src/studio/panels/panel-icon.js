// ICO 与网站图标包共用同一组小尺寸 PNG，ICO 内不写入超过 256 像素的图标。
import { el } from "../../ui/dom.js";
import { makeCanvas, ctx2d, encodeCanvas } from "../../core/encode.js";
import { DEFAULT, SIZES, buildIco } from "../../core/ico.js";
import { baseName, formatBytes, stripExt } from "../../core/format.js";
import { field, group, chips, slider, seg, statRow, hint } from "../controls.js";
import { currentCanvas } from "../workspace.js";
import { exportJob } from "../export-job.js";
import { outputSize } from "../../core/transform.js";
import { createZip } from "../../core/zip.js";

const EXTRA = [180, 192, 512];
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
  const sw = opts.cover ? Math.min(src.width, src.height) : src.width;
  const sh = opts.cover ? sw : src.height;
  const k = Math.min(inner / sw, inner / sh);
  const dw = Math.max(1, Math.round(sw * k));
  const dh = Math.max(1, Math.round(sh * k));
  const dx = Math.round((size - dw) / 2);
  const dy = Math.round((size - dh) / 2);

  // 圆角以图片实际落点为准，留白不改变取景。16 和 24 像素保留细节。
  const radius = size >= 32 ? Math.round(Math.min(dw, dh) * opts.radius) : 0;
  if (radius > 0) {
    ctx.save();
    ctx.beginPath();
    if (typeof ctx.roundRect === "function") ctx.roundRect(dx, dy, dw, dh, radius);
    else ctx.rect(0, 0, size, size);
    ctx.clip();
  }
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(src, (src.width - sw) / 2, (src.height - sh) / 2, sw, sh, dx, dy, dw, dh);
  if (radius > 0) ctx.restore();

  return canvas;
}

function sizesFor(opts) {
  return opts.bundle ? [...opts.sizes, ...EXTRA].sort((a, b) => a - b) : opts.sizes;
}

async function packIcons(ico, files, signal) {
  const icons = files.map(({ size }) => ({
    src: "icon-" + size + ".png", sizes: size + "x" + size, type: "image/png",
  }));
  const usage = [
    "请将图标复制到网站目录，并根据页面位置调整下列相对路径。",
    "将需要的标签放到网页 <head> 中。",
    "",
    '<link rel="icon" href="./favicon.ico">',
    ...icons.map(i => `<link rel="icon" type="image/png" sizes="${i.sizes}" href="./${i.src}">`),
    "",
    "icons.json 中的 icons 数组可合并到现有 Web 应用清单中。",
    "图标路径相对于清单文件，请保留自己的应用名称和其他设置。",
  ].join("\n");
  return createZip([
    { name: "favicon.ico", blob: ico },
    ...files.map(({ png }, i) => ({ name: icons[i].src, blob: new Blob([png], { type: "image/png" }) })),
    { name: "icons.json", blob: new Blob([JSON.stringify({ icons }, null, 2)], { type: "application/json" }) },
    { name: "使用说明.txt", blob: new Blob([usage], { type: "text/plain;charset=utf-8" }) },
  ], { signal });
}

export function iconPanel(ws) {
  return {
    title: "favicon",
    desc: "用当前成品制作多尺寸 ICO，或打包下载 ICO、PNG 和网页引用示例。",
    build() {
      const opts = { sizes: [...DEFAULT.sizes], pad: 0.06, radius: 0.2, bg: "transparent", cover: false, bundle: false };

      const preview = el("div.icon-preview");
      const stats = el("div.stats");
      let sample = null;
      const mode = seg([[false, "仅 ICO"], [true, "网站图标包"]], false, bundle => {
        opts.bundle = bundle;
        refresh();
      });
      const fit = seg([[false, "完整显示"], [true, "居中裁方"]], false, cover => {
        opts.cover = cover;
        refresh();
      });

      const sizeBox = el("div.chips");
      const sizeBtns = SIZES.map((size) => {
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
        job.cancel();
        preview.replaceChildren();
        stats.replaceChildren();
        if (!ws.doc || !opts.sizes.length) {
          stats.append(statRow("提示", ws.doc ? "至少勾选一档 ICO 尺寸" : "先选一张图片"));
          return;
        }
        sample ??= currentCanvas(ws, 512);
        for (const size of sizesFor(opts)) {
          const src = iconCanvas(sample, size, opts);
          const box = el("canvas", { width: size, height: size, title: size + " × " + size });
          ctx2d(box).drawImage(src, 0, 0);
          src.width = src.height = 0;
          preview.append(el("span.icon-size", {}, box, el("span", { text: size + " px" })));
        }
        const size = outputSize(ws.state);
        stats.append(
          statRow("ICO 尺寸档", opts.sizes.length + " 档"),
          statRow("编辑后尺寸", size.width + " × " + size.height),
          statRow("留白", Math.round(opts.pad * 100) + "%"),
        );
        if (opts.bundle) stats.append(statRow("独立 PNG", sizesFor(opts).length + " 张"));
      }

      const job = exportJob(ws, {
        title: () => opts.bundle ? "下载网站图标包 ZIP" : "生成并下载 .ico",
        enabled: () => !!opts.sizes.length,
        async execute({ signal, update }) {
          const config = { ...opts, sizes: [...opts.sizes] };
          const sizes = sizesFor(config);
          const base = stripExt(baseName(ws.doc.file.name)) || "image";
          const files = [];
          const full = currentCanvas(ws);
          try {
            for (const size of sizes) {
              signal.throwIfAborted();
              update("正在生成 " + size + " × " + size + " 图标");
              const canvas = iconCanvas(full, size, config);
              try {
                const blob = await encodeCanvas(canvas, { format: "png" });
                signal.throwIfAborted();
                files.push({ size, png: new Uint8Array(await blob.arrayBuffer()) });
              } finally {
                canvas.width = canvas.height = 0;
              }
            }
          } finally {
            full.width = full.height = 0;
          }
          signal.throwIfAborted();
          const entries = files.filter(f => config.sizes.includes(f.size))
            .map(({ size, png }) => ({ width: size, height: size, png }));
          const ico = new Blob([buildIco(entries)], { type: "image/x-icon" });
          const blob = config.bundle ? await packIcons(ico, files, signal) : ico;
          const name = base + (config.bundle ? "-icons.zip" : ".ico");
          return { blob, name, note: name + " · " + formatBytes(blob.size) };
        },
      });

      function release() {
        if (sample) sample.width = sample.height = 0;
        sample = null;
      }
      const off = ws.on("history", change => {
        if (!change.switchedDoc) return;
        release();
        refresh();
      });
      refresh();
      return {
        keepOnDocChange: true,
        nodes: [
          group("输出内容", mode, hint("网站图标包包括 ICO、各档 PNG、icons.json 和引用示例。另附 180、192、512 像素 PNG。")),
          group("ICO 尺寸", sizeBox),
          group("预览", preview, hint("大于 64 像素的预览缩小显示。16 和 24 像素不裁圆角。")),
          group("外观", fit, field("留白", padInput.input, padInput.out), field("圆角", radiusInput.input, radiusInput.out), field("底色", bgSeg)),
          group("下载", stats, job.progress, job.button),
        ],
        dispose() { off(); release(); job.dispose(); },
      };
    },
  };
}
