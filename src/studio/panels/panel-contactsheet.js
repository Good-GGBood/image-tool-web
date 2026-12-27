// 联系表：把列表中所有图缩成小格排在一张纸上，每格下面标编号和文件名。
//
// 跟已有几个多图工具的分工（这是它存在的理由）：
//   stitch      无缝拼成一张大图，没有格位、没有文字
//   imposition  排成可对折装订的印张，为的是打印成册
//   idphoto     同一张证件照排满相纸，为的是省相纸
//   socialsize  一张图按各平台尺寸各出一份
//   contactsheet 把一批**不同的图**缩成小格标上名字，为的是挑片和归档
//
// 它比别的多图工具多一件事：**写字**。所以它有字号、有编号、有多页。

import { createPdf } from "../../core/pdf.js";
import { encodeCanvas, makeCanvas, ctx2d } from "../../core/encode.js";
import {
  DEFAULT,
  LABELS,
  MAX_COLS,
  MAX_DPI,
  MIN_COLS,
  MIN_DPI,
  ORDERS,
  PAPERS,
  autoCols,
  cellPlan,
  mmToPx,
  normalize,
  pageCount,
  paintSheet,
  planSheets,
} from "../../core/contactsheet.js";
import { formatBytes, stripExt, baseName } from "../../core/format.js";
import { field, formatSeg, group, hint, primaryBtn, slider, chips, statRow } from "../controls.js";
import { el } from "../../ui/dom.js";
import { download } from "../workspace.js";

const CHIP_PAPERS = PAPERS.map(([k, label]) => [k, label]);
const CHIP_ORDERS = ORDERS.map(([k, label]) => [k, label]);
const CHIP_LABELS = LABELS.map(([k, label]) => [k, label]);

export function contactSheetPanel(ws) {
  return {
    title: "联系表",
    desc: "把列表中所有图缩成小格排在一张纸上，每格下面标编号和文件名 —— 拍完一批先出一张，拿笔在上面圈。",
    build() {
      const opts = { ...DEFAULT };
      const out = { format: "png", quality: 0.9 };
      const info = el("div.stats");
      const preview = el("div.hint");
      const sheets = el("div.stats");

      const paperBox = chips(CHIP_PAPERS, opts.paper, (k) => {
        opts.paper = k;
        draw();
      });
      const orderBox = chips(CHIP_ORDERS, opts.order, (k) => {
        opts.order = k;
        draw();
      });
      const labelBox = chips(CHIP_LABELS, opts.label, (k) => {
        opts.label = k;
        draw();
      });

      const cols = slider({
        min: MIN_COLS,
        max: MAX_COLS,
        value: opts.cols,
        format: (v) => `${v} 栏`,
        onInput: (v) => {
          opts.cols = v;
          opts.rows = 0; // 改栏数就回到自动算行数
          draw();
        },
      });
      const margin = slider({
        min: 0,
        max: 40,
        value: opts.margin,
        format: (v) => `${v} mm`,
        onInput: (v) => {
          opts.margin = v;
          draw();
        },
      });
      const gutter = slider({
        min: 0,
        max: 20,
        value: opts.gutter,
        format: (v) => `${v} mm`,
        onInput: (v) => {
          opts.gutter = v;
          draw();
        },
      });
      const caption = slider({
        min: 0,
        max: 12,
        value: opts.caption,
        format: (v) => (v ? `${v} mm` : "不留"),
        onInput: (v) => {
          opts.caption = v;
          draw();
        },
      });
      const fontSize = slider({
        min: 0,
        max: 16,
        value: opts.fontSize,
        format: (v) => (v ? `${v} pt` : "自动"),
        onInput: (v) => {
          opts.fontSize = v;
          draw();
        },
      });
      const dpi = slider({
        min: MIN_DPI,
        max: MAX_DPI,
        value: opts.dpi,
        step: 6,
        format: (v) => `${v} dpi`,
        onInput: (v) => {
          opts.dpi = v;
          draw();
        },
      });

      const frameBtn = primaryBtn(opts.frame ? "细边框：开" : "细边框：关", () => {
        opts.frame = !opts.frame;
        frameBtn.textContent = opts.frame ? "细边框：开" : "细边框：关";
        draw();
      });

      const autoBtn = primaryBtn("按图比例自动挑栏数", () => {
        if (!ws.docs.length) {
          ws.toast("先拖几张图片进来");
          return;
        }
        opts.cols = autoCols(ws.docs, opts);
        opts.rows = 0;
        cols.set(opts.cols);
        draw();
      });

      const fmtHolder = el("div");
      const q = slider({
        min: 40,
        max: 95,
        value: 90,
        format: (v) => `${v}%`,
        onInput: (v) => {
          out.quality = v / 100;
        },
      });
      const qualityField = field("质量", q.input, q.out);
      fmtHolder.append(
        formatSeg(["png", "jpeg", "pdf"], out.format, (f) => {
          out.format = f;
          qualityField.hidden = f !== "jpeg";
        }),
      );
      qualityField.hidden = true;

      /** 当前版面。所有绘制/统计都读它，避免各处各算一遍。 */
      function layout() {
        const imgs = ws.docs.map((d) => ({ width: d.width, height: d.height }));
        const names = ws.docs.map((d) => d.file.name);
        return planSheets(imgs, opts, names);
      }

      function draw() {
        const plan = layout();
        const per = plan.perPage;
        if (!ws.docs.length) {
          info.replaceChildren(statRow("提示", "先拖几张图片进来"));
          sheets.replaceChildren();
          preview.textContent = "";
          ws.drawCustom = null;
          ws.render();
          return;
        }
        const cell = cellPlan(opts, plan.count);
        info.replaceChildren(
          statRow("张数", `${plan.count} 张`),
          statRow("版面", `${cell.cols} 栏 × ${cell.rows} 行`),
          statRow("每页", `${per} 张`),
          statRow("页数", `${plan.pageCount} 页`),
        );
        sheets.replaceChildren(
          statRow("纸张", `${plan.sheet.w} × ${plan.sheet.h} mm`),
          statRow(
            "像素",
            `${mmToPx(plan.sheet.w, opts.dpi)} × ${mmToPx(plan.sheet.h, opts.dpi)}`,
          ),
          statRow("字号", opts.label !== "none" && cell.fontSize > 0 ? `${cell.fontSize.toFixed(1)} mm` : "不写字"),
        );
        preview.textContent =
          plan.pageCount > 1
            ? `要 ${plan.pageCount} 页。导出 PNG 只出第 1 页，选 PDF 才能拿到全部。`
            : "";

        // 预览画第 1 页
        ws.drawCustom = () => {
          const first = plan.pages[0];
          if (!first) return;
          const fullW = mmToPx(plan.sheet.w, opts.dpi);
          const fullH = mmToPx(plan.sheet.h, opts.dpi);
          const boxW = Math.max(80, ws.stage.clientWidth - 40);
          const boxH = Math.max(80, ws.stage.clientHeight - 40);
          const k = Math.min(1, boxW / fullW, boxH / fullH);
          const c = ws.canvas;
          c.width = Math.max(1, Math.round(fullW * k));
          c.height = Math.max(1, Math.round(fullH * k));
          c.style.width = `${c.width}px`;
          c.style.height = `${c.height}px`;
          const ctx = c.getContext("2d");
          ctx.clearRect(0, 0, c.width, c.height);
          // 用低 dpi 画预览：高 dpi 下每帧要画几十张大图，拖动滑杆会卡
          const previewDpi = Math.min(opts.dpi, Math.round(96 / Math.max(k, 1e-6)));
          paintSheet(ctx, first, plan, { ...opts, dpi: previewDpi }, {
            images: ws.docs.map((d) => d.source),
            drawImage: (cx, src, x, y, w, h) => {
              cx.drawImage(src, x, y, w, h);
            },
          });
          ws.preview = { width: c.width, height: c.height, out: { width: fullW, height: fullH }, scale: k };
        };
        ws.render();
      }

      /** 真正按导出尺寸画一页（预览是缩过的，导出必须原尺寸）。 */
      function renderPage(plan, index) {
        const w = mmToPx(plan.sheet.w, opts.dpi);
        const h = mmToPx(plan.sheet.h, opts.dpi);
        const canvas = makeCanvas(w, h);
        paintSheet(ctx2d(canvas), plan.pages[index] ?? [], plan, opts, {
          images: ws.docs.map((d) => d.source),
          drawImage: (cx, src, x, y, ww, hh) => {
            cx.drawImage(src, x, y, ww, hh);
          },
        });
        return canvas;
      }

      const exportBtn = primaryBtn("导出联系表", async () => {
        if (!ws.docs.length) {
          ws.toast("先拖几张图片进来");
          return;
        }
        const plan = layout();
        if (!plan.pageCount) {
          ws.toast("这张表是空的");
          return;
        }
        const base = stripExt(baseName(ws.docs[0].file.name)) || "sheet";
        ws.status.show(`正在出 ${plan.pageCount} 页…`);
        try {
          if (out.format === "pdf") {
            // createPdf 收的是「每页一段 JPEG 字节 + 像素尺寸」，不是 canvas ——
            // 所以每页先编码成 JPEG 再塞进去。quality 用 0.92：纸上文字要够清楚。
            const pages = [];
            for (let i = 0; i < plan.pageCount; i++) {
              const canvas = renderPage(plan, i);
              const blob = await encodeCanvas(canvas, { format: "jpeg", quality: 0.92, background: opts.bg });
              pages.push({
                jpeg: new Uint8Array(await blob.arrayBuffer()),
                width: canvas.width,
                height: canvas.height,
              });
            }
            const bytes = createPdf(pages, { size: "auto", margin: 0, title: `${base}-sheet` });
            const blob = new Blob([bytes], { type: "application/pdf" });
            download(blob, `${base}-sheet.pdf`);
            ws.status.done(`已导出 ${plan.pageCount} 页，${formatBytes(blob.size)}`);
          } else {
            // PNG/JPEG 只出第 1 页 —— 多页时明确说出来，别让人以为拿到全部
            const canvas = renderPage(plan, 0);
            const blob = await encodeCanvas(canvas, { format: out.format, quality: out.quality });
            download(blob, `${base}-sheet.${out.format === "jpeg" ? "jpg" : "png"}`);
            ws.status.done(
              plan.pageCount > 1
                ? `已导出第 1 页（共 ${plan.pageCount} 页，要全部请选 PDF），${formatBytes(blob.size)}`
                : `已导出 ${formatBytes(blob.size)}`,
            );
          }
        } catch (err) {
          ws.status.error(String(err.message || err));
        }
      });

      const onDocs = () => {
        // 图变了，栏数自动值也跟着失效，但用户手动选的不动
        draw();
      };
      const offDocs = ws.on("docs", onDocs);
      const offLoad = ws.on("load", onDocs);
      draw();

      return {
        nodes: [
          group("版面", paperBox, field("栏数", cols.input, cols.out), field("页边距", margin.input, margin.out), field("格间距", gutter.input, gutter.out), orderBox, autoBtn),
          group(
            "格子下面的字",
            field("字高预留", caption.input, caption.out),
            field("字号", fontSize.input, fontSize.out),
            labelBox,
            hint("编号补到三位，100 张时第 7 张是 007 —— 不补的话按名字排序会跑到 10 后面。"),
          ),
          group("外观", field("分辨率", dpi.input, dpi.out), frameBtn, sheets),
          group("概况", info, preview),
          group("导出", fmtHolder, qualityField, exportBtn),
        ],
        dispose() {
          offDocs();
          offLoad();
          ws.drawCustom = null;
        },
      };
    },
  };
}

export { DEFAULT, LABELS, ORDERS, PAPERS, pageCount, planSheets };
