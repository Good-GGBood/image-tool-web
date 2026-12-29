// 雪碧图：把底部列表里的图排进一张画布，顺手生成 CSS 与坐标清单。
//
// 跟其它多图工具的分工：
//   stitch       拼成一张大图，给人看
//   contactsheet 缩成小格标名字，为了挑片
//   socialsize   一张图按各平台尺寸各出一份
//   sprite       排出**给代码用**的图集：类名、background-position、1x/2x 换算都在输出里
//
// 预览直接画在中间画布上（ws.drawCustom），跟着列表变；导出是一个 ZIP：png + css + json。

import { el } from "../../ui/dom.js";
import { createZip } from "../../core/zip.js";
import { HARD_MAX_PIXELS } from "../../core/decode.js";
import { exportJob } from "../export-job.js";
import { layoutSources } from "../layout-source.js";
import { encodeCanvas, makeCanvas, ctx2d, EXT } from "../../core/encode.js";
import { formatBytes } from "../../core/format.js";
import { DEFAULT, DPRS, MAX_GAP, MAX_HEIGHT, MIN_HEIGHT, cssText, fitSizes, manifest, normalize, pack, uniqueKeys } from "../../core/sprite.js";
import { chips, field, formatSeg, ghostBtn, group, hint, slider, statRow } from "../controls.js";
import { download } from "../workspace.js";

const COLUMN_CHOICES = [
  [0, "自动"],
  [2, "2 列"],
  [4, "4 列"],
  [6, "6 列"],
  [8, "8 列"],
];

export function spritePanel(ws) {
  return {
    title: "雪碧图",
    desc: "把多张图片排进一张图集，生成配套的 CSS 样式表和 JSON 坐标清单。",
    build() {
      const opts = { ...DEFAULT };
      const out = { format: "png", quality: 0.92 };
      const stats = el("div.stats");
      const note = el("div.hint");
      let atlas = { width: 0, height: 0, cells: [], fill: 0, cssWidth: 0, cssHeight: 0, rows: 0, cols: 0 };
      let entries = [];
      const source = layoutSources(ws, onDocs);
      const prefix = el("input", {
        type: "text", maxlength: 48, value: opts.prefix,
        oninput() { opts.prefix = prefix.value; job.cancel(); updateText(); },
      });
      const cssCode = el("pre.sprite-css", { tabindex: "0" });
      const details = el("details", { ontoggle: updateText }, el("summary", { text: "预览 CSS" }), cssCode);

      const height = slider({
        min: MIN_HEIGHT,
        max: MAX_HEIGHT,
        step: 8,
        value: opts.maxHeight,
        format: (v) => `${v} px`,
        onInput: (v) => {
          opts.maxHeight = v;
          draw();
        },
      });

      const gap = slider({
        min: 0,
        max: MAX_GAP,
        value: opts.gap,
        format: (v) => (v ? `${v} px` : "不留缝"),
        onInput: (v) => {
          opts.gap = v;
          draw();
        },
      });

      const cols = chips(COLUMN_CHOICES, 0, (v) => {
        opts.columns = v;
        draw();
      });

      const dprBox = chips(DPRS, opts.dpr, (v) => {
        opts.dpr = v;
        draw();
      });

      const potBox = chips(
        [
          [1, "补到 2 的幂"],
          [0, "紧贴内容"],
        ],
        1,
        (v) => {
          opts.pot = v === 1;
          draw();
        },
      );

      function layout(options) {
        return pack(fitSizes(source.items, options), options);
      }
      function tooLarge(plan) {
        return plan.width * plan.height > HARD_MAX_PIXELS;
      }
      function suggest() {
        for (let h = opts.maxHeight - 8; h >= MIN_HEIGHT; h -= 8) {
          const plan = layout({ ...opts, maxHeight: h });
          if (!tooLarge(plan) && Math.max(plan.width, plan.height) <= 16384) return h;
        }
        return 0;
      }
      function imageName() {
        return "sprite@" + opts.dpr + "x." + EXT[out.format];
      }
      function styleSheet() {
        return cssText(entries, atlas, { ...opts, imageName: imageName() });
      }
      function updateText() {
        note.textContent = entries.length
          ? "第一个类名为 ." + normalize(opts).prefix + "-" + entries[0].key + "。JSON 将包含原始文件名。"
          : source.error || "先导入图片。";
        cssCode.textContent = details.open ? styleSheet() : "";
      }

      function paint(ctx, preview) {
        const layers = source.paint(preview ? 0 : null);
        ctx.imageSmoothingQuality = "high";
        if (out.format === "jpeg") {
          ctx.fillStyle = "#fff";
          ctx.fillRect(0, 0, atlas.width, atlas.height);
        }
        atlas.cells.forEach(({ x, y, w, h }, i) => {
          layers.drawImage(ctx, layers.images[i], x, y, w, h);
        });
      }

      function preview() {
        const c = ws.canvas;
        if (!atlas.cells.length) {
          c.width = c.height = 0;
          return;
        }
        const boxW = Math.max(80, ws.stage.clientWidth - 40);
        const boxH = Math.max(80, ws.stage.clientHeight - 40);
        const k = Math.min(1, boxW / atlas.width, boxH / atlas.height);
        c.width = Math.max(1, Math.round(atlas.width * k));
        c.height = Math.max(1, Math.round(atlas.height * k));
        c.style.width = c.width + "px";
        c.style.height = c.height + "px";
        c.classList.toggle("preview-grid", out.format !== "jpeg");
        const ctx = ctx2d(c);
        ctx.scale(c.width / atlas.width, c.height / atlas.height);
        paint(ctx, true);
        ws.preview = { width: c.width, height: c.height, out: { width: atlas.width, height: atlas.height }, scale: k };
      }

      function onDocs() {
        source.sync();
        const names = source.items.map(item => item.doc.file.name);
        entries = uniqueKeys(names).map((key, i) => ({ key, name: names[i] }));
        draw();
      }

      function draw() {
        atlas = layout(opts);
        job.cancel();
        ws.drawCustom = preview;
        ws.render();
        updateText();
        cssBtn.disabled = !atlas.cells.length;
        if (!atlas.cells.length) {
          stats.replaceChildren();
          return;
        }
        stats.replaceChildren(
          statRow("张数", String(atlas.cells.length)),
          statRow("画布", atlas.width + " × " + atlas.height),
          statRow("排列", "最多 " + atlas.cols + " 列，共 " + atlas.rows + " 行"),
          statRow("填充率", (atlas.fill * 100).toFixed(1) + "%"),
          statRow("CSS 尺寸", atlas.cssWidth + " × " + atlas.cssHeight + "（" + opts.dpr + "x）"),
          statRow("画布像素占用", "约 " + formatBytes(atlas.width * atlas.height * 4)),
        );
        if (out.format === "jpeg") stats.append(hint("JPG 使用白色背景。需要透明区域时可选择 PNG 或 WebP。"));
        if (tooLarge(atlas) || Math.max(atlas.width, atlas.height) > 16384) {
          const h = suggest();
          stats.append(hint(tooLarge(atlas)
            ? "画布超过 " + HARD_MAX_PIXELS / 1e6 + " MP，请缩小单图高度、切到 1x 或减少图片。"
            : "画布边长较大，部分浏览器可能无法导出。"));
          if (h) stats.append(ghostBtn("单图高度改为 " + h + " px", () => {
            height.set(h);
            opts.maxHeight = h;
            draw();
          }));
        }
      }

      const job = exportJob(ws, {
        title: "导出 ZIP（图 + CSS + JSON）",
        enabled: () => atlas.cells.length > 0 && !tooLarge(atlas),
        valid: source.valid,
        async execute({ signal, update }) {
          const { width, height } = atlas;
          const image = imageName();
          const css = styleSheet();
          const json = JSON.stringify(manifest(entries, atlas, opts), null, 2);
          const count = atlas.cells.length;
          const c = makeCanvas(width, height);
          let blob;
          try {
            paint(ctx2d(c), false);
            blob = await encodeCanvas(c, out);
          } finally {
            c.width = c.height = 0;
          }
          signal.throwIfAborted();
          update("正在打包…");
          const zip = await createZip([
            { name: image, blob },
            { name: "sprite.css", blob: new Blob([css], { type: "text/css;charset=utf-8" }) },
            { name: "sprite.json", blob: new Blob([json], { type: "application/json;charset=utf-8" }) },
          ], { signal });
          return { blob: zip, name: "sprite.zip", note: "已打包 " + count + " 张，共 " + formatBytes(zip.size) };
        },
      });

      const cssBtn = ghostBtn("单独下载 CSS", () => {
        download(new Blob([styleSheet()], { type: "text/css;charset=utf-8" }), "sprite.css");
      });

      const q = slider({ min: 50, max: 100, step: 1, value: 92, format: (v) => `${v}`, onInput: (v) => { out.quality = v / 100; job.cancel(); } });
      const qualityField = field("质量", q.input, q.out);
      qualityField.hidden = true;
      const fmtSeg = formatSeg(["png", "webp", "jpeg"], out.format, (f) => {
        out.format = f;
        qualityField.hidden = f === "png";
        draw();
      });

      const off = ["docs", "load", "select"].map(event => ws.on(event, onDocs));
      onDocs();
      return {
        keepOnDocChange: true,
        nodes: [
          source.node,
          group("单图尺寸", field("每张多高", height.input, height.out), hint("按 CSS 像素等比缩放。")),
          group("间距", field("图标间距", gap.input, gap.out), hint("以图集实际像素计，2x 时 CSS 间距折半。")),
          group("排列", cols, hint("自动排列时，一行超过 4096 像素会提前换行。")),
          group("倍图", dprBox, hint("2x 会输出两倍尺寸的图片。")),
          group("画布尺寸", potBox),
          group("统计", stats),
          group("样式", field("类名前缀", prefix), note, details, cssBtn),
          group("导出", fmtSeg, qualityField, hint("ZIP 内含图集、sprite.css 和 sprite.json。"), job.progress, job.button),
        ],
        dispose() {
          job.dispose();
          off.forEach(fn => fn());
          source.dispose();
          ws.drawCustom = null;
          ws.render();
        },
      };
    },
  };
}
