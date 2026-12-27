import { chips, field, formatSeg, ghostBtn, group, hint, primaryBtn, seg, slider, statRow } from "../controls.js";
import { el } from "../../ui/dom.js";
import { stripExt, baseName } from "../../core/format.js";
import {
  BINDINGS,
  DEFAULT,
  FLIPS,
  MODES,
  PAPERS,
  blankCount,
  fitInto,
  mmToPx,
  normalize,
  paperOf,
  planPrint,
  sheetCount,
  sheetSize,
  sideCount,
} from "../../core/imposition.js";
import { createPdf } from "../../core/pdf.js";
import { makeCanvas, ctx2d, encodeCanvas } from "../../core/encode.js";
import { download } from "../workspace.js";

/**
 * 把一面印张画到 ctx 上。纯绘制，页序和几何全来自 planPrint。
 * @param ctx 目标画布
 * @param side planPrint 的一面
 * @param images 每页的图（index = page - 1），可能缺页
 * @param opts 归一化后的参数
 * @param pxPerMm 缩放
 */
function drawSide(ctx, side, images, opts, pxPerMm, sheet, showGuides) {
  const { w: SW, h: SH } = sheet;
  const W = SW * pxPerMm;
  const H = SH * pxPerMm;

  ctx.save();
  ctx.fillStyle = opts.back;
  ctx.fillRect(0, 0, W, H);

  for (const slot of side.slots) {
    const box = { x: slot.x * pxPerMm, y: slot.y * pxPerMm, w: slot.w * pxPerMm, h: slot.h * pxPerMm };
    // 补白页只留底，不画任何东西
    if (slot.page === null) {
      if (showGuides) {
        ctx.save();
        ctx.strokeStyle = "rgba(120,140,160,0.5)";
        ctx.setLineDash([6, 6]);
        ctx.lineWidth = 1;
        ctx.strokeRect(box.x, box.y, box.w, box.h);
        ctx.restore();
      }
      continue;
    }
    const img = images[slot.page - 1];
    if (!img) continue;

    const fit = fitInto(img.width, img.height, box, opts.rotate);
    if (!fit) continue;

    ctx.save();
    // 槽位裁剪：图不会画到隔壁页上去
    ctx.beginPath();
    ctx.rect(box.x, box.y, box.w, box.h);
    ctx.clip();

    ctx.translate(box.x + fit.x + fit.w / 2, box.y + fit.y + fit.h / 2);
    // 短边翻转：背面整体转 180°，纸翻过来内容才正
    if (slot.rotation) ctx.rotate((slot.rotation * Math.PI) / 180);
    // rotate 参数是「把竖图转 90° 塞进横槽」，跟翻转是两件事，叠加
    if (fit.rotated) ctx.rotate(-Math.PI / 2);
    const dw = (fit.rotated ? fit.h : fit.w);
    const dh = (fit.rotated ? fit.w : fit.h);
    ctx.drawImage(img, -dw / 2, -dh / 2, dw, dh);
    ctx.restore();

    if (showGuides) {
      ctx.save();
      ctx.strokeStyle = "rgba(120,140,160,0.55)";
      ctx.setLineDash([4, 4]);
      ctx.lineWidth = 1;
      ctx.strokeRect(box.x, box.y, box.w, box.h);
      ctx.restore();
    }
  }

  // 对折线：小册子模式标在中缝上，方便确认哪边折
  if (showGuides && opts.mode === "booklet" && side.slots.length === 2) {
    const a = side.slots[0];
    const foldX = (a.x + a.w + side.slots[1].x) / 2 * pxPerMm;
    ctx.save();
    ctx.strokeStyle = "rgba(220,120,90,0.7)";
    ctx.setLineDash([8, 5]);
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(foldX, 0);
    ctx.lineTo(foldX, H);
    ctx.stroke();
    ctx.restore();
  }

  ctx.restore();
}

const NOTE =
  "小册子是「对折装订」：一张纸的正反面各印两页，第 1 页跟最后一页印在同一面。印完按叠对折、沿中缝订上，就是一本能翻的本子。";

export function impositionPanel(ws) {
  return {
    title: "装订排版",
    desc: "把列表中所有图排成可以打印、对折、装订的印张 —— 排好页序，补上空白页。",
    build() {
      let pc = { ...DEFAULT };
      let showGuides = true;
      let which = 0; // 预览第几面
      let fmt = "pdf";
      let quality = 0.9;

      const info = el("div.stats");
      const previewNote = el("div.preview-note");

      const modeSeg = seg(MODES.map(([k, l]) => [k, l]), pc.mode, (k) => {
        pc.mode = k;
        which = 0;
        apply();
      });

      const paperBox = chips(PAPERS.map(([k, l]) => [k, l]), pc.paper, (k) => {
        pc.paper = k;
        apply();
      });

      const sig = slider({
        min: 4,
        max: 64,
        step: 4,
        value: pc.signature,
        format: (v) => `${v} 页一叠`,
        onInput: (v) => {
          pc.signature = v;
          apply();
        },
      });
      const sigField = field("每叠页数", sig.input, sig.out);

      const bindingSeg = seg(BINDINGS.map(([k, l]) => [k, l]), pc.binding, (k) => {
        pc.binding = k;
        apply();
      });
      const bindingField = field("装订边", bindingSeg);

      const flipSeg = seg(FLIPS.map(([k, l]) => [k, l]), pc.flip, (k) => {
        pc.flip = k;
        apply();
      });
      const flipField = field("翻面方式", flipSeg);

      const margin = slider({
        min: 0,
        max: 40,
        step: 1,
        value: pc.margin,
        format: (v) => `${v} mm`,
        onInput: (v) => {
          pc.margin = v;
          apply();
        },
      });

      const gap = slider({
        min: 0,
        max: 30,
        step: 1,
        value: pc.gap,
        format: (v) => (v === 0 ? "不留缝" : `${v} mm`),
        onInput: (v) => {
          pc.gap = v;
          apply();
        },
      });

      const dpi = slider({
        min: 72,
        max: 600,
        step: 6,
        value: pc.dpi,
        format: (v) => `${v} dpi`,
        onInput: (v) => {
          pc.dpi = v;
          apply();
        },
      });

      const rotateBtn = ghostBtn("竖图转 90°", () => {
        pc.rotate = !pc.rotate;
        apply();
      });

      const guideBtn = ghostBtn("隐藏参考线", () => {
        showGuides = !showGuides;
        guideBtn.textContent = showGuides ? "隐藏参考线" : "显示参考线";
        apply();
      });

      const qualitySlider = slider({
        min: 40,
        max: 95,
        step: 1,
        value: quality * 100,
        format: (v) => `${v}%`,
        onInput: (v) => {
          quality = v / 100;
        },
      });
      const qualityField = field("JPEG 质量", qualitySlider.input, qualitySlider.out);

      const fmtSeg = formatSeg(["pdf", "png"], fmt, (f) => {
        fmt = f;
        qualityField.hidden = f === "png";
      });
      qualityField.hidden = false;

      function currentPlan() {
        return planPrint(ws.docs.length, pc);
      }

      // 预览画到主舞台
      function draw() {
        const plan = currentPlan();
        const o = normalize(pc);
        const sheet = sheetSize(o);

        ws.drawCustom = () => {
          if (!plan.length || !ws.docs.length) return;
          const side = plan[Math.min(which, plan.length - 1)];
          if (!side) return;

          // 预览按屏幕大小缩，不按 dpi —— dpi 只决定导出
          const boxW = Math.max(80, ws.stage.clientWidth - 40);
          const boxH = Math.max(80, ws.stage.clientHeight - 40);
          const k = Math.min(boxW / sheet.w, boxH / sheet.h);
          const c = ws.canvas;
          c.width = Math.max(1, Math.round(sheet.w * k));
          c.height = Math.max(1, Math.round(sheet.h * k));
          c.style.width = `${c.width}px`;
          c.style.height = `${c.height}px`;
          const ctx = c.getContext("2d");
          ctx.clearRect(0, 0, c.width, c.height);
          drawSide(ctx, side, ws.docs.map((d) => d.source), o, k, sheet, showGuides);
          ws.preview = {
            width: c.width,
            height: c.height,
            out: { width: mmToPx(sheet.w, o.dpi), height: mmToPx(sheet.h, o.dpi) },
            scale: k,
          };
        };
        ws.render();
      }

      function refresh() {
        const plan = currentPlan();
        const o = normalize(pc);
        const sheet = sheetSize(o);
        const n = ws.docs.length;
        const sides = sideCount(plan);
        const sheets = sheetCount(plan);
        const blanks = blankCount(plan);
        const [, pLabel, pw, ph] = paperOf(o.paper);
        // 每页实际尺寸：留了中缝以后每页会窄一点 —— 这是中缝唯一能看出来的效果，
        // 版心总宽是不变的，所以只看版心会以为中缝没生效。
        const firstSide = plan.find((x) => x.slots.length > 0);
        const pageSize = firstSide ? { w: firstSide.slots[0].w, h: firstSide.slots[0].h } : null;
        const outW = mmToPx(sheet.w, o.dpi);
        const outH = mmToPx(sheet.h, o.dpi);

        // 页码没有 4 的倍数时提示要补白
        const pad = n > 0 && o.mode === "booklet" ? (Math.ceil(n / 4) * 4 - n) : 0;

        previewNote.textContent = plan.length
          ? `第 ${Math.min(which, plan.length - 1) + 1} / ${plan.length} 面`
          : "还没有图";

        const rows = [
          statRow("图片", n ? `${n} 张` : "还没有图"),
          statRow("印张", sheets ? `${sheets} 张纸（${sides} 面）` : "—"),
          statRow("纸张", `${pLabel} ${Math.min(pw, ph)}×${Math.max(pw, ph)} mm，${o.mode === "simplex" ? "竖放" : "横放"}`),
          statRow("每面页数", o.mode === "booklet" ? "2 页（对折）" : o.mode === "duplex" ? "1 页（双面）" : "1 页"),
          statRow("补白页", blanks ? `${blanks} 个空白面` : "不用补"),
          statRow("版心", `${(sheet.w - o.margin * 2).toFixed(1)} × ${(sheet.h - o.margin * 2).toFixed(1)} mm`),
          statRow("每页", pageSize ? `${pageSize.w.toFixed(1)} × ${pageSize.h.toFixed(1)} mm` : "—"),
          statRow("输出尺寸", `${outW} × ${outH} px（${o.dpi} dpi）`),
        ];
        if (pad) rows.push(statRow("提示", `补 ${pad} 页到 4 的倍数`));
        info.replaceChildren(...rows);

        // 小册子才显示分叠与装订；单面时把它们藏掉
        sigField.hidden = o.mode !== "booklet";
        bindingField.hidden = o.mode !== "booklet";
        flipField.hidden = o.mode === "simplex";
      }

      function apply() {
        modeSeg.set(pc.mode);
        paperBox.set(pc.paper);
        bindingSeg.set(pc.binding);
        flipSeg.set(pc.flip);
        draw();
        refresh();
      }

      // 逐面翻页
      const prevBtn = ghostBtn("上一面", () => {
        const plan = currentPlan();
        if (!plan.length) return;
        which = (which - 1 + plan.length) % plan.length;
        draw();
        refresh();
      });
      const nextBtn = ghostBtn("下一面", () => {
        const plan = currentPlan();
        if (!plan.length) return;
        which = (which + 1) % plan.length;
        draw();
        refresh();
      });

      const exportBtn = primaryBtn("导出印张", async () => {
        if (!ws.docs.length) {
          ws.toast("先拖几张图片进来", { type: "error" });
          return;
        }
        const plan = currentPlan();
        if (!plan.length) {
          ws.toast("排不出印张，检查一下纸张和页边距", { type: "error" });
          return;
        }
        const o = normalize(pc);
        const sheet = sheetSize(o);
        const W = mmToPx(sheet.w, o.dpi);
        const H = mmToPx(sheet.h, o.dpi);
        const images = ws.docs.map((d) => d.source);
        const base = stripExt(baseName(ws.docs[0].file.name)) || "booklet";

        ws.status.show(`正在合成 ${plan.length} 面…`);
        try {
          if (fmt === "pdf") {
            const pages = [];
            for (const side of plan) {
              const c = makeCanvas(W, H);
              const ctx = ctx2d(c);
              // 导出不画参考线 —— 那是屏幕上的辅助
              drawSide(ctx, side, images, o, W / sheet.w, sheet, false);
              const blob = await encodeCanvas(c, { format: "jpeg", quality, background: o.back });
              pages.push({ jpeg: new Uint8Array(await blob.arrayBuffer()), width: W, height: H });
            }
            const bytes = createPdf(pages, { size: "auto", margin: 0, title: base });
            download(new Blob([bytes], { type: "application/pdf" }), `${base}-装订.pdf`);
            ws.status.done(`已生成 ${pages.length} 面 PDF`);
          } else {
            // PNG 逐面下载：包成多个文件太吵，直接给第一面并提示
            const side = plan[Math.min(which, plan.length - 1)];
            const c = makeCanvas(W, H);
            const ctx = ctx2d(c);
            drawSide(ctx, side, images, o, W / sheet.w, sheet, false);
            const blob = await encodeCanvas(c, { format: "png", background: o.back });
            const tag = `${side.sheet}${side.side === "front" ? "正" : "背"}`;
            download(blob, `${base}-${tag}.png`);
            ws.status.done(`已导出第 ${side.sheet} 张${side.side === "front" ? "正" : "背"}面`);
          }
        } catch (err) {
          ws.status.error(String(err.message || err));
        }
      });

      function onDocs() {
        which = 0;
        draw();
        refresh();
      }

      const offDocs = ws.on("docs", onDocs);
      const offLoad = ws.on("load", onDocs);

      draw();
      refresh();

      return {
        nodes: [
          group("装订方式", modeSeg, hint(NOTE)),
          group("纸张", paperBox, field("页边距", margin.input, margin.out), field("中缝", gap.input, gap.out)),
          group(
            "分叠与翻面",
            sigField,
            bindingField,
            flipField,
            hint("页数多的本子要分叠：每叠单独对折，再把几叠叠起来订。翻面方式只影响背面要不要转 180°。"),
          ),
          group("图片", rotateBtn, hint("竖图横着放进对折页时打开，省得两边留大片白。")),
          group("预览", previewNote, prevBtn, nextBtn, guideBtn),
          group("输出", fmtSeg, qualityField, field("分辨率", dpi.input, dpi.out)),
          group("结果", info),
          group("带走", exportBtn),
        ],
        dispose() {
          offDocs();
          offLoad();
          ws.drawCustom = null;
          ws.render();
        },
      };
    },
  };
}
