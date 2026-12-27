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
  normalize,
  sizeOf,
  paperOf,
  photoPixels,
  sheetLayout,
  coverRect,
} from "../../core/idphoto.js";
import { field, group, chips, seg, slider, formatSeg, primaryBtn, ghostBtn, statRow, hint } from "../controls.js";
import { currentCanvas, download } from "../workspace.js";

const FORMATS = ["jpeg", "png"];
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
    desc: "把这张照片按一寸、二寸这些标准尺寸裁好，重复排满一张 5 寸 / 6 寸相纸：拿出去冲印一次，回来自己剪。",
    build() {
      const opts = { ...DEFAULT, format: "jpeg", quality: 0.92 };
      const stats = el("div.stats");

      const markCustom = () => {
        drawSheet();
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

      const guideSeg = seg(GUIDES, "on", (k) => { opts.guides = k === "on"; drawSheet(); });

      const q = slider({
        min: 60, max: 95, value: 92,
        format: (v) => `${v}%`,
        onInput: (v) => { opts.quality = v / 100; },
      });
      const qualityField = field("质量", q.input, q.out);

      const fmtSeg = formatSeg(FORMATS, opts.format, (f) => {
        opts.format = f;
        qualityField.hidden = f === "png";
      });

      function drawSheet() {
        ws.drawCustom = () => {
          const c = ws.canvas;
          const boxW = Math.max(60, (ws.stage?.clientWidth ?? 320) - 48);
          const boxH = Math.max(60, (ws.stage?.clientHeight ?? 320) - 48);
          const layout = sheetLayout(opts);
          const k = Math.min(1, boxW / layout.width, boxH / layout.height);

          c.width = Math.max(1, Math.round(layout.width * k));
          c.height = Math.max(1, Math.round(layout.height * k));
          c.style.width = `${c.width}px`;
          c.style.height = `${c.height}px`;

          const ctx = c.getContext("2d");
          ctx.clearRect(0, 0, c.width, c.height);

          // 相纸是白的：冲印出来就是白纸，预览也该是白的，别跟深色底混在一起看不出边界
          ctx.fillStyle = "#ffffff";
          ctx.fillRect(0, 0, c.width, c.height);

          if (ws.doc) {
            const out = currentCanvas(ws, PREVIEW_EDGE);
            const src = coverRect(out.width, out.height, layout.photo.width, layout.photo.height, opts.anchor);
            const smooth = ctx.imageSmoothingQuality;
            ctx.imageSmoothingQuality = "high";
            for (const cell of layout.cells) {
              ctx.drawImage(
                out,
                src.sx, src.sy, src.sw, src.sh,
                cell.x * k, cell.y * k, cell.width * k, cell.height * k,
              );
            }
            ctx.imageSmoothingQuality = smooth;
          } else {
            ctx.fillStyle = "#8a93a6";
            ctx.font = "600 13px system-ui, sans-serif";
            ctx.textAlign = "center";
            ctx.textBaseline = "middle";
            ctx.fillText("先选一张图", c.width / 2, c.height / 2);
          }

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
        const layout = sheetLayout(opts);
        const s = sizeOf(opts);
        const p = paperOf(opts);
        const rows = [
          statRow("排布", `${layout.perRow} 列 × ${layout.perCol} 行 = ${layout.count} 张`),
          statRow("单张", `${s.w} × ${s.h} mm · ${layout.photo.width} × ${layout.photo.height} px`),
          statRow("相纸", `${p.label} ${p.w} × ${p.h} mm · ${layout.width} × ${layout.height} px`),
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

      const saveBtn = primaryBtn("按相纸导出", async () => {
        if (!ws.doc) { ws.toast("先选一张图片", { type: "error" }); return; }
        const layout = sheetLayout(opts);
        ws.status.show(`正在排 ${layout.count} 张…`);
        try {
          const out = currentCanvas(ws);
          const src = coverRect(out.width, out.height, layout.photo.width, layout.photo.height, opts.anchor);
          const sheet = makeCanvas(layout.width, layout.height);
          const ctx = ctx2d(sheet);
          ctx.fillStyle = "#ffffff";
          ctx.fillRect(0, 0, layout.width, layout.height);
          ctx.imageSmoothingQuality = "high";
          for (const cell of layout.cells) {
            ctx.drawImage(out, src.sx, src.sy, src.sw, src.sh, cell.x, cell.y, cell.width, cell.height);
          }
          const blob = await encodeCanvas(sheet, { format: opts.format, quality: opts.quality });
          const base = stripExt(baseName(ws.doc.file.name)) || "photo";
          const label = SIZES.find((x) => x.key === opts.size)?.label ?? "id";
          download(blob, `${base}-${label}-${layout.perRow}x${layout.perCol}.${EXT[opts.format] ?? "jpg"}`);
          ws.status.done(`已导出 ${layout.width} × ${layout.height} · ${formatBytes(blob.size)}`);
        } catch (err) {
          ws.status.error(String(err.message || err));
        }
      });

      const resetBtn = ghostBtn("回到默认", () => {
        Object.assign(opts, DEFAULT, { format: opts.format, quality: opts.quality });
        sizeBox.set(DEFAULT.size);
        paperBox.set(DEFAULT.paper);
        dpi.set(DEFAULT.dpi);
        gap.set(DEFAULT.gap);
        margin.set(DEFAULT.margin);
        anchor.set(DEFAULT.anchor);
        guideSeg.set("on");
        markCustom();
      });

      const redraw = () => { drawSheet(); ws.render(); syncInfo(); };
      const offLoad = ws.on("load", redraw);
      const offSelect = ws.on("select", redraw);
      const offHistory = ws.on("history", redraw);

      qualityField.hidden = opts.format === "png";
      drawSheet();
      ws.render();
      syncInfo();

      return {
        nodes: [
          group("证件尺寸", sizeBox, hint("一寸 25×35、二寸 35×49；护照与大一寸同尺寸但用途不同，这里按同一个裁法。")),
          group("相纸", paperBox),
          group("冲印分辨率", field("DPI", dpi.input, dpi.out),
            hint("冲印店一般按 300dpi 收，人像特写要 600dpi。改了 DPI，张数会跟着变。")),
          group("排布", field("间距", gap.input, gap.out), field("页边", margin.input, margin.out)),
          group("取景", field("头顶余地", anchor.input, anchor.out),
            hint("只影响从原图里取哪一块：偏上取头顶多一点，偏下取肩膀多一点。")),
          group("参考线", guideSeg),
          group("输出格式", fmtSeg, qualityField),
          group("结果", stats, saveBtn, resetBtn),
        ],
        dispose() {
          offLoad();
          offSelect();
          offHistory();
          ws.drawCustom = null;
          ws.render();
        },
      };
    },
  };
}
