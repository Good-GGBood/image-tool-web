// 证件照排版：把当前这张照片按标准尺寸裁好，重复排满一整张相纸。
// 预览走 drawCustom —— 输出不再是原图，而是另一种尺寸的相纸，通用预览表达不了。

import { el } from "../../ui/dom.js";
import { makeCanvas, ctx2d, encodeCanvas, EXT } from "../../core/encode.js";
import { formatBytes, stripExt, baseName } from "../../core/format.js";
import { outputSize } from "../../core/transform.js";
import {
  SIZES,
  PAPERS,
  MIN_DPI,
  MAX_DPI,
  MAX_GAP,
  MAX_MARGIN,
  DEFAULT,
  sizeOf,
  paperOf,
  photoPixels,
  sheetLayout,
  coverRect,
} from "../../core/idphoto.js";
import { field, group, chips, seg, slider, formatSeg, ghostBtn, statRow, hint } from "../controls.js";
import { currentCanvas } from "../workspace.js";
import { exportJob } from "../export-job.js";
import { withPrintDpi } from "../../core/print-dpi.js";
import { createPdfBlob } from "../../core/pdf.js";

const FORMATS = ["jpeg", "png", "pdf"];
const PREVIEW_EDGE = 1400;
const GUIDES = [
  ["on", "画参考线"],
  ["off", "不画"],
];

/**
 * 面板。
 * 所有尺寸都在 core 里按毫米算，这里只管把算出来的格子画到画布上 ——
 * 预览与导出走同一份 layout，所以「预览里几排几张」就是「印出来几排几张」。
 */
export function idphotoPanel(ws) {
  return {
    title: "证件照排版",
    desc: "按毫米尺寸裁好照片，下载单张或排满一张相纸。可保存 JPG、PNG 或按纸张大小生成 PDF。",
    build() {
      const opts = { ...DEFAULT, format: "jpeg", quality: 0.92 };
      const stats = el("div.stats");

      let single = false;
      let preview = null;
      function plan() {
        const layout = sheetLayout(opts);
        if (!single) return layout;
        const { width, height } = layout.photo;
        return { width, height, photo: layout.photo, cells: [{ x: 0, y: 0, width, height }], count: 1 };
      }

      const markCustom = () => {
        job.cancel();
        paperGroup.hidden = layoutGroup.hidden = single;
        ws.render();
        syncInfo();
      };

      const sizeBox = chips(SIZES.map((s) => [s.key, s.label]), opts.size, (key) => {
        opts.size = key;
        sizeBox.set(key);
        markCustom();
      });

      const paperBox = chips(PAPERS.map((p) => [p.key, p.label]), opts.paper, (key) => {
        opts.paper = key;
        paperBox.set(key);
        markCustom();
      });

      const dpi = slider({
        min: MIN_DPI, max: MAX_DPI, step: 10, value: opts.dpi,
        format: (v) => `${v} dpi`,
        onInput: (v) => { opts.dpi = v; markCustom(); },
      });

      const gap = slider({
        min: 0, max: MAX_GAP, step: 0.5, value: opts.gap,
        format: (v) => (v === 0 ? "紧挨着" : `${v} mm`),
        onInput: (v) => { opts.gap = v; markCustom(); },
      });

      const margin = slider({
        min: 0, max: MAX_MARGIN, step: 0.5, value: opts.margin,
        format: (v) => (v === 0 ? "不留边" : `${v} mm`),
        onInput: (v) => { opts.margin = v; markCustom(); },
      });

      // 取景：证件照的头顶要留一点、脸占大头，所以默认偏上 42%
      const anchor = slider({
        min: 0, max: 100, step: 1, value: opts.anchor,
        format: (v) => (v <= 8 ? "贴着头顶裁" : v >= 92 ? "贴着下巴裁" : `取景偏上 ${100 - v}%`),
        onInput: (v) => { opts.anchor = v; markCustom(); },
      });

      const anchorX = slider({
        min: 0, max: 100, step: 1, value: opts.anchorX,
        format: v => v === 0 ? "靠左" : v === 100 ? "靠右" : v === 50 ? "居中" : v + "%",
        onInput: v => { opts.anchorX = v; markCustom(); },
      });
      const scope = seg([[false, "整张相纸"], [true, "单张照片"]], false, value => {
        single = value;
        markCustom();
      });
      const guideSeg = seg(GUIDES, "on", k => { opts.guides = k === "on"; ws.render(); });

      const q = slider({
        min: 60, max: 95, value: 92,
        format: (v) => `${v}%`,
        onInput: (v) => { opts.quality = v / 100; job.cancel(); },
      });
      const qualityField = field("质量", q.input, q.out);

      const fmtSeg = formatSeg(FORMATS, opts.format, (f) => {
        opts.format = f;
        job.cancel();
        qualityField.hidden = f === "png";
      });

      // 取景基于成片尺寸，缩略图取整不会改变下载时的裁切位置。
      function drawPhotos(ctx, image, layout) {
        const size = outputSize(ws.state);
        const src = coverRect(size.width, size.height, layout.photo.width, layout.photo.height, opts.anchor, opts.anchorX);
        const x = image.width / size.width, y = image.height / size.height;
        ctx.fillStyle = "#fff";
        ctx.fillRect(0, 0, layout.width, layout.height);
        ctx.imageSmoothingQuality = "high";
        for (const cell of layout.cells) {
          ctx.drawImage(image, src.sx * x, src.sy * y, src.sw * x, src.sh * y,
            cell.x, cell.y, cell.width, cell.height);
        }
      }

      function drawSheet() {
        ws.drawCustom = () => {
          const c = ws.canvas;
          const boxW = Math.max(60, (ws.stage?.clientWidth ?? 320) - 48);
          const boxH = Math.max(60, (ws.stage?.clientHeight ?? 320) - 48);
          const layout = plan();
          const k = Math.min(1, boxW / layout.width, boxH / layout.height);

          c.width = Math.max(1, Math.round(layout.width * k));
          c.height = Math.max(1, Math.round(layout.height * k));
          c.style.width = `${c.width}px`;
          c.style.height = `${c.height}px`;

          const ctx = c.getContext("2d");
          preview ??= currentCanvas(ws, PREVIEW_EDGE);
          ctx.save();
          ctx.scale(c.width / layout.width, c.height / layout.height);
          drawPhotos(ctx, preview, layout);
          ctx.restore();

          // 参考线：剪的时候对着线走，不然手一抖就歪
          if (opts.guides) {
            ctx.save();
            ctx.strokeStyle = "rgba(20, 24, 32, 0.22)";
            ctx.lineWidth = 1;
            ctx.setLineDash([3, 3]);
            for (const cell of layout.cells) {
              ctx.strokeRect(
                Math.round(cell.x * k) + 0.5, Math.round(cell.y * k) + 0.5,
                Math.round(cell.width * k), Math.round(cell.height * k),
              );
            }
            ctx.restore();
          }

          // 纸边：虚的，压在最上面一格不遮
          ctx.strokeStyle = "rgba(120, 130, 150, 0.55)";
          ctx.lineWidth = 1;
          ctx.strokeRect(0.5, 0.5, c.width - 1, c.height - 1);

          ws.preview = {
            width: c.width,
            height: c.height,
            out: { width: layout.width, height: layout.height },
            scale: k,
          };
        };
      }

      function syncInfo() {
        const layout = plan();
        const s = sizeOf(opts);
        const p = paperOf(opts);
        const rows = [
          statRow("排布", single ? "单张照片" : `${layout.perRow} 列 × ${layout.perCol} 行 = ${layout.count} 张`),
          statRow("单张", `${s.w} × ${s.h} mm · ${layout.photo.width} × ${layout.photo.height} px`),
          ...(single ? [] : [statRow("相纸", `${p.label} ${p.w} × ${p.h} mm · ${layout.width} × ${layout.height} px`)]),
        ];
        if (ws.doc) {
          const need = photoPixels(opts);
          const have = outputSize(ws.state);
          const scale = Math.min(have.width / need.width, have.height / need.height);
          rows.push(statRow(
            "清晰度",
            scale >= 1
              ? `够用（当前成片 ${have.width} × ${have.height}，单张要 ${need.width} × ${need.height}）`
              : `偏小：成片 ${have.width} × ${have.height}，这个尺寸要 ${need.width} × ${need.height}`,
          ));
          if (layout.width * layout.height > 40e6) rows.push(statRow("注意", "整张纸超过 4000 万像素，导出会慢几秒"));
          if (layout.overflow) rows.push(statRow("注意", "纸放不下一张，换大纸或调低 DPI"));
        } else {
          rows.push(statRow("提示", "先选一张图片"));
        }
        stats.replaceChildren(...rows);
      }

      const job = exportJob(ws, {
        title: () => single ? "导出单张照片" : "按相纸导出",
        async execute({ signal, update }) {
          const layout = plan();
          const { width, height } = layout;
          const base = stripExt(baseName(ws.doc.file.name)) || "photo";
          const label = sizeOf(opts).label;
          const sheet = single ? sizeOf(opts) : paperOf(opts);
          const { format, quality, dpi } = opts;
          const pdf = format === "pdf";
          const tag = single ? "单张" : layout.perRow + "x" + layout.perCol;
          const name = base + "-" + label + "-" + tag + "." + (pdf ? "pdf" : EXT[format]);
          update("正在排版 " + layout.count + " 张…");
          const canvas = makeCanvas(width, height);
          let encoded;
          try {
            const full = currentCanvas(ws);
            try {
              drawPhotos(ctx2d(canvas), full, layout);
            } finally {
              full.width = full.height = 0;
            }
            encoded = await encodeCanvas(canvas, { format: pdf ? "jpeg" : format, quality });
          } finally {
            canvas.width = canvas.height = 0;
          }
          signal.throwIfAborted();
          const blob = pdf
            ? createPdfBlob([{ jpeg: encoded, width, height }], { sheet, title: base })
            : await withPrintDpi(encoded, dpi);
          const note = `已导出 ${sheet.w} × ${sheet.h} mm · ${dpi} DPI · ${formatBytes(blob.size)}`;
          return { blob, name, note };
        },
      });

      const resetBtn = ghostBtn("回到默认", () => {
        Object.assign(opts, DEFAULT, { format: "jpeg", quality: 0.92 });
        single = false;
        scope.set(false);
        fmtSeg.set(opts.format);
        qualityField.hidden = false;
        q.set(92);
        anchorX.set(DEFAULT.anchorX);
        sizeBox.set(DEFAULT.size);
        paperBox.set(DEFAULT.paper);
        dpi.set(DEFAULT.dpi);
        gap.set(DEFAULT.gap);
        margin.set(DEFAULT.margin);
        anchor.set(DEFAULT.anchor);
        guideSeg.set("on");
        markCustom();
      });

      const paperGroup = group("相纸", paperBox);
      const layoutGroup = group("排布", field("间距", gap.input, gap.out), field("页边", margin.input, margin.out));
      function releasePreview() {
        if (preview) preview.width = preview.height = 0;
        preview = null;
      }
      const offHistory = ws.on("history", change => {
        if (!change.switchedDoc) return;
        releasePreview();
        markCustom();
      });
      drawSheet();
      markCustom();

      return {
        keepOnDocChange: true,
        nodes: [
          group("导出范围", scope),
          group("证件尺寸", sizeBox, hint("按下方毫米数核对需要的规格，预设仅供排版。")),
          paperGroup,
          group("冲印分辨率", field("DPI", dpi.input, dpi.out),
            hint("图片写入打印分辨率，PDF 使用实际页面尺寸。打印时请选择实际大小。")),
          layoutGroup,
          group("取景", field("左右取景", anchorX.input, anchorX.out), field("头顶余地", anchor.input, anchor.out),
            hint("横图可调整左右位置，较高的竖图可调整上下位置。")),
          group("参考线", guideSeg, hint("只用于预览，不会写入文件。")),
          group("输出格式", fmtSeg, qualityField),
          group("结果", stats, resetBtn, job.progress, job.button),
        ],
        dispose() {
          job.dispose();
          releasePreview();
          offHistory();
          ws.drawCustom = null;
          ws.render();
        },
      };
    },
  };
}
