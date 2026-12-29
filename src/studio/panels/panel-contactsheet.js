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

import { withPrintDpi } from "../../core/print-dpi.js";
import { createPdfBlob } from "../../core/pdf.js";
import { createZip } from "../../core/zip.js";
import { pagePicker } from "../page-picker.js";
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
  mmToPx,
  normalize,
  pageCount,
  paintSheet,
  planSheets,
} from "../../core/contactsheet.js";
import { formatBytes, stripExt, baseName } from "../../core/format.js";
import { field, formatSeg, group, hint, primaryBtn, ghostBtn, slider, chips, statRow } from "../controls.js";
import { el } from "../../ui/dom.js";
import { exportJob } from "../export-job.js";
import { layoutSources } from "../layout-source.js";

const CHIP_PAPERS = PAPERS.map(([k, label]) => [k, label]);
const CHIP_ORDERS = ORDERS.map(([k, label]) => [k, label]);
const CHIP_LABELS = LABELS.map(([k, label]) => [k, label]);

export function contactSheetPanel(ws) {
  return {
    title: "联系表",
    desc: "把列表中所有图缩成小格排在一张纸上，每格下面标编号和文件名 —— 拍完一批先出一张，拿笔在上面圈。",
    build() {
      const opts = { ...DEFAULT };
      const out = { format: "png", quality: 0.9, zip: false };
      const info = el("div.stats");
      const preview = el("div.hint");
      const sheets = el("div.stats");
      const source = layoutSources(ws, () => { job.cancel(); onDocs(); });
      let page = 0;
      const prev = ghostBtn("上一页", () => { page--; draw(); });
      const next = ghostBtn("下一页", () => { page++; draw(); });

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
          opts.fontSize = v * 25.4 / 72;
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
        opts.cols = autoCols(source.items, opts);
        opts.rows = 0;
        cols.set(opts.cols);
        draw();
      });

      const fmtHolder = el("div");
      let pageCountNow = 0;
      let order = [];
      const range = pagePicker("按联系表的纸张页码计数。", () => { job.cancel(); syncPages(); });
      const scope = chips([[false, "仅当前页"], [true, "按页打包 ZIP"]], false, zip => {
        job.cancel();
        out.zip = zip;
        syncPages();
      });
      scope.setAttribute("aria-label", "图片导出范围");
      function syncPages() {
        const pdf = out.format === "pdf";
        scope.hidden = pdf || pageCountNow < 2;
        const pick = pageCountNow > 1 && (pdf || out.zip);
        range.node.hidden = !pick;
        order = pick ? range.read(pageCountNow) : [page];
        preview.textContent = pageCountNow > 1
          ? `当前预览第 ${page + 1} / ${pageCountNow} 页。` + (pick ? `已选 ${order.length} 页。` : "仅导出当前页。")
          : "";
      }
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
          job.cancel();
          out.format = f;
          qualityField.hidden = f === "png";
          syncPages();
        }),
      );
      qualityField.hidden = true;

      /** 当前版面。所有绘制/统计都读它，避免各处各算一遍。 */
      function layout() {
        const names = ws.docs.map((d) => d.file.name);
        return planSheets(source.items, opts, names);
      }

      function draw() {
        const plan = layout();
        const per = plan.perPage;
        page = Math.max(0, Math.min(page, plan.pageCount - 1));
        pageCountNow = plan.pageCount;
        syncPages();
        prev.hidden = next.hidden = plan.pageCount < 2;
        prev.disabled = page === 0;
        next.disabled = page >= plan.pageCount - 1;
        if (!source.items.length) {
          info.replaceChildren(statRow("提示", source.error || "先拖几张图片进来"));
          sheets.replaceChildren();
          preview.textContent = "";
          ws.drawCustom = () => { ws.canvas.width = ws.canvas.height = 0; };
          ws.render();
          return;
        }
        const cell = plan.cell;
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
          statRow("实际字号", cell.printFontSize > 0 ? `${(cell.printFontSize * 72 / 25.4).toFixed(1)} pt` : "不写字"),
        );
        if (cell.gutter < opts.gutter) {
          sheets.append(hint(`已将格间距缩小到 ${cell.gutter.toFixed(2)} mm，避免图片超出纸张。`));
        }
        if (cell.printFontSize && cell.printFontSize < opts.fontSize) {
          sheets.append(hint("已按文字区域缩小字号。可调高「字高预留」。"));
        }

        ws.drawCustom = () => {
          const cells = plan.pages[page];
          if (!cells) return;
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
          // 以实际导出的页面坐标绘制，缩放到预览范围，避免高 DPI 时纸张右侧和底部被裁掉。
          ctx.save();
          try {
            ctx.scale(c.width / fullW, c.height / fullH);
            paintSheet(ctx, cells, plan, opts, source.paint(page));
          } finally {
            ctx.restore();
          }
          ws.preview = { width: c.width, height: c.height, out: { width: fullW, height: fullH }, scale: k };
        };
        ws.render();
      }

      /** 真正按导出尺寸画一页（预览是缩过的，导出必须原尺寸）。 */
      const job = exportJob(ws, {
        title: "导出联系表",
        valid: () => source.valid() && (range.node.hidden || (range.valid() && order.length > 0)),
        async execute({ docs, signal, update }) {
          const plan = layout();
          if (!plan.pageCount) throw new Error("这张表是空的");
          const settings = { ...opts };
          const { format, quality, zip } = out;
          const selected = order.slice();
          const base = (stripExt(baseName(docs[0].file.name)) || "sheet") + "-sheet";
          const w = mmToPx(plan.sheet.w, settings.dpi);
          const h = mmToPx(plan.sheet.h, settings.dpi);
          const canvas = makeCanvas(w, h);
          const ctx = ctx2d(canvas);
          const paint = source.paint();
          try {
            if (format === "pdf" || (zip && plan.pageCount > 1)) {
              const pdf = format === "pdf";
              const pages = [];
              const digits = Math.max(3, String(plan.pageCount).length);
              const serial = n => String(n + 1).padStart(digits, "0");
              for (const [i, index] of selected.entries()) {
                signal.throwIfAborted();
                update(`正在生成 ${i + 1} / ${selected.length}，原第 ${index + 1} 页…`);
                paintSheet(ctx, plan.pages[index], plan, settings, paint);
                const blob = await encodeCanvas(canvas, { format: pdf ? "jpeg" : format, quality, background: settings.bg });
                signal.throwIfAborted();
                if (pdf) pages.push({ jpeg: blob, width: w, height: h });
                else {
                  const ext = format === "jpeg" ? "jpg" : "png";
                  pages.push({ name: `${base}-${serial(i)}-p${serial(index)}.${ext}`, blob: await withPrintDpi(blob, settings.dpi) });
                }
              }
              if (!pdf) update("正在打包…", "取消打包");
              const blob = pdf ? createPdfBlob(pages, { sheet: plan.sheet, title: base }) : await createZip(pages, { signal });
              const note = "已导出 " + selected.length + " 页，共 " + formatBytes(blob.size);
              return { blob, name: base + (pdf ? ".pdf" : ".zip"), note };
            }
            const index = page;
            paintSheet(ctx, plan.pages[index], plan, settings, paint);
            const blob = await withPrintDpi(await encodeCanvas(canvas, { format, quality }), settings.dpi);
            const suffix = plan.pageCount > 1 ? "-" + (index + 1) : "";
            return {
              blob, name: base + suffix + (format === "jpeg" ? ".jpg" : ".png"),
              note: "已导出第 " + (index + 1) + " 页，共 " + formatBytes(blob.size),
            };
          } finally {
            canvas.width = canvas.height = 1;
          }
        },
      });

      const onDocs = () => {
        source.sync();
        draw();
      };
      const offDocs = ws.on("docs", onDocs);
      const offLoad = ws.on("load", onDocs);
      const offSelect = ws.on("select", onDocs);
      onDocs();

      return {
        keepOnDocChange: true,
        nodes: [
          source.node,
          group("版面", paperBox, field("栏数", cols.input, cols.out), field("页边距", margin.input, margin.out), field("格间距", gutter.input, gutter.out), orderBox, autoBtn),
          group(
            "格子下面的字",
            field("字高预留", caption.input, caption.out),
            field("字号", fontSize.input, fontSize.out),
            labelBox,
            hint("编号补到三位，100 张时第 7 张是 007 —— 不补的话按名字排序会跑到 10 后面。"),
          ),
          group("外观", field("分辨率", dpi.input, dpi.out), frameBtn, sheets),
          group("概况", info, preview, prev, next),
          group("导出", fmtHolder, scope, range.node, qualityField, job.progress, job.button),
        ],
        dispose() {
          job.dispose();
          offDocs();
          offLoad();
          offSelect();
          source.dispose();
          ws.drawCustom = null;
          ws.render();
        },
      };
    },
  };
}

export { DEFAULT, LABELS, ORDERS, PAPERS, pageCount, planSheets };
