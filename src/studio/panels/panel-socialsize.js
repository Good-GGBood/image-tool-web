// 平台尺寸包：一张图按各平台要的尺寸各出一份，打包成 ZIP。
//
// 面板里那张小样是「目录」不是「预览」：每个选中的尺寸按真实比例缩成一块，
// 画上安全区虚线，一眼能看出竖版会不会把主体切掉、方图会不会只剩中间一条。

import { el } from "../../ui/dom.js";
import { stripExt, baseName } from "../../core/format.js";
import { outputSize } from "../../core/transform.js";
import { makeCanvas, ctx2d, encodeCanvas, EXT } from "../../core/encode.js";
import { createZip } from "../../core/zip.js";
import {
  DEFAULT,
  FITS,
  normalize,
  pickedOf,
  planOf,
  safeArea,
  summaryOf,
  fileNameOf,
  groupList,
} from "../../core/socialsize.js";
import { exportJob } from "../export-job.js";
import { currentCanvas } from "../workspace.js";
import {
  group, seg, slider, formatSeg, field, ghostBtn, statRow, hint,
} from "../controls.js";

const SHEET_W = 288;
const TILE_MAX = 84;
const TILE_GAP = 6;
const LABEL_H = 12;
// 目录和实际输出共用成片坐标，缩略图的取整不参与取景计算。
function paintSize(ctx, src, size, spec, opts, fmt) {
  const p = planOf(size.width, size.height, spec, opts);
  if (fmt === "jpeg" || !opts.transparent) {
    ctx.fillStyle = opts.bg;
    ctx.fillRect(0, 0, p.width, p.height);
  }
  const kx = src.width / size.width;
  const ky = src.height / size.height;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(src, p.sx * kx, p.sy * ky, p.sw * kx, p.sh * ky, p.dx, p.dy, p.dw, p.dh);
}

/** 把选中的尺寸排成几张「目录块」，返回每块的位置与缩放 */
function tileLayout(specs, width) {
  const rows = [];
  let row = [];
  let rowW = 0;
  for (const spec of specs) {
    const k = TILE_MAX / Math.max(spec.width, spec.height);
    const w = Math.max(12, Math.round(spec.width * k));
    const h = Math.max(12, Math.round(spec.height * k));
    if (rowW + w > width && row.length) {
      rows.push(row);
      row = [];
      rowW = 0;
    }
    row.push({ spec, w, h, x: 0, y: 0 });
    rowW += w + TILE_GAP;
  }
  if (row.length) rows.push(row);

  const tiles = [];
  let y = 0;
  for (const r of rows) {
    const total = r.reduce((s, t) => s + t.w, 0) + TILE_GAP * (r.length - 1);
    let x = Math.max(0, Math.round((width - total) / 2));
    let maxH = 0;
    for (const t of r) {
      t.x = x;
      t.y = y;
      x += t.w + TILE_GAP;
      maxH = Math.max(maxH, t.h);
    }
    for (const t of r) tiles.push(t);
    y += maxH + LABEL_H + TILE_GAP;
  }
  return { tiles, height: Math.max(1, y) };
}

export function socialSizePanel(ws) {
  return {
    title: "平台尺寸包",
    desc: "一张图按各平台的尺寸各出一份，打包下载。带安全区参考线，先看清会被切到哪里。",
    build() {
      let opts = normalize(DEFAULT);
      let fmt = "jpeg";
      let quality = 0.9;

      const sheet = el("canvas", { class: "tile-sheet", width: SHEET_W, height: 60 });
      let preview = null;
      const info = el("div.stats");

      const fitSeg = seg(FITS, opts.fit, k => { opts = { ...opts, fit: k }; refresh(); });
      function framing(key, label, low, high) {
        const sliderControl = slider({
          min: 0, max: 100, value: opts[key],
          format: v => v === 0 ? low : v === 100 ? high : v === 50 ? "居中" : v + "%",
          onInput: v => { opts = { ...opts, [key]: v }; refresh(); },
        });
        return { node: field(label, sliderControl.input, sliderControl.out), set: sliderControl.set };
      }
      const x = framing("anchorX", "左右取景", "靠左", "靠右");
      const y = framing("anchor", "上下取景", "靠上", "靠下");
      const guidesSeg = seg([[true, "画安全区"], [false, "隐藏安全区"]], opts.guides, guides => {
        opts = { ...opts, guides };
        paintSheet();
      });
      const backdrop = seg([[false, "纯色底"], [true, "透明底"]], opts.transparent, transparent => {
        opts = { ...opts, transparent };
        refresh();
      });
      const bgInput = el("input", {
        type: "color", value: opts.bg, class: "color-input",
        oninput: () => { opts = { ...opts, bg: bgInput.value }; refresh(); },
      });
      const bgField = field("留白和透明处底色", bgInput);

      // 每个平台一个可多选的 chip，按分组排成几行；controls.js 的 chips() 是单选语义，
      // 这里要的是「选了哪几个」，所以自己拼一台。
      const chipRows = groupList().map((g) => {
        const row = el("div.chips");
        const btns = g.items.map((p) => {
          const b = el("button.chip", { type: "button", text: p.label, title: p.width + " × " + p.height, "aria-pressed": "false" });
          b.addEventListener("click", () => {
            const has = opts.keys.includes(p.key);
            const next = has ? opts.keys.filter((k) => k !== p.key) : [...opts.keys, p.key];
            opts = normalize({ ...opts, keys: next });
            refresh();
          });
          return b;
        });
        row.append(...btns);
        return { name: g.name, items: g.items, row, btns };
      });
      const presetBox = el("div.chip-stack", {}, ...chipRows.map(g => g.row));
      const choose = keys => { opts = normalize({ ...opts, keys }); refresh(); };
      const actions = el("div.chips", {},
        ghostBtn("全选尺寸", () => choose(chipRows.flatMap(g => g.items.map(p => p.key)))),
        ghostBtn("清空选择", () => choose([])),
      );

      const fmtSeg = formatSeg(["jpeg", "png", "webp"], fmt, (f) => {
        fmt = f;
        refresh();
      });
      const q = slider({
        min: 30, max: 95, value: 90,
        format: (v) => `${v}%`,
        onInput: (v) => { quality = v / 100; job.cancel(); },
      });
      const qualityField = field("质量", q.input, q.out);

      const job = exportJob(ws, {
        title: "全部导出并下载 ZIP",
        enabled: () => opts.keys.length > 0,
        async execute({ signal, update }) {
          const config = opts;
          const format = fmt;
          const encoder = { format, quality };
          const specs = pickedOf(config);
          const base = stripExt(baseName(ws.doc.file.name)) || "image";
          const entries = [];
          const src = currentCanvas(ws);
          try {
            for (const [i, spec] of specs.entries()) {
              signal.throwIfAborted();
              update(`第 ${i + 1} / ${specs.length} 张 · ${spec.label} ${spec.width}×${spec.height}`);
              const cv = makeCanvas(spec.width, spec.height);
              try {
                paintSize(ctx2d(cv), src, src, spec, config, format);
                const blob = await encodeCanvas(cv, encoder);
                signal.throwIfAborted();
                entries.push({ name: fileNameOf(base, spec, EXT[format]), blob });
              } finally {
                cv.width = cv.height = 1;
              }
            }
          } finally {
            src.width = src.height = 1;
          }
          update("正在打包…");
          const blob = await createZip(entries, { signal });
          return { blob, name: base + "-sizes.zip", note: "已打包 " + entries.length + " 个尺寸" };
        },
      });

      const resetBtn = ghostBtn("回到默认", () => {
        opts = normalize(DEFAULT);
        fmt = "jpeg";
        quality = 0.9;
        fmtSeg.set(fmt);
        q.set(90);
        fitSeg.set(opts.fit);
        x.set(opts.anchorX);
        y.set(opts.anchor);
        guidesSeg.set(opts.guides);
        backdrop.set(opts.transparent);
        bgInput.value = opts.bg;
        refresh();
      });

      function syncChips() {
        for (const g of chipRows) {
          g.btns.forEach((b, i) => {
            b.setAttribute("aria-pressed", String(opts.keys.includes(g.items[i].key)));
          });
        }
      }

      function refresh() {
        job.cancel();
        syncChips();
        x.node.hidden = y.node.hidden = opts.fit !== "cover";
        backdrop.hidden = fmt === "jpeg";
        bgField.hidden = fmt !== "jpeg" && opts.transparent;
        qualityField.hidden = fmt === "png";
        paintSheet();
        syncInfo();
      }

      function syncInfo() {
        const s = summaryOf(opts);
        const list = pickedOf(opts);
        const size = ws.doc && outputSize(ws.state);
        info.replaceChildren(
          statRow("选了几个尺寸", `${s.count} 个`),
          statRow("最大的一个", s.largest ? `${s.largest.label} ${s.largest.width}×${s.largest.height}` : "—"),
          statRow("总像素", `${Math.round(s.totalPixels / 1000)} K`),
          statRow("编辑后尺寸", size ? `${size.width} × ${size.height}` : "请先选一张图片"),
          el("div.hint", {
            text: list.length
              ? list.map((p) => `${p.label} ${p.width}×${p.height}`).join("、")
              : "一个尺寸都没选",
          }),
        );
      }

      function paintSheet() {
        const ctx = ctx2d(sheet);
        const specs = pickedOf(opts);
        const bg = getCSS("--bg-2") || "#141822";
        ctx.clearRect(0, 0, SHEET_W, sheet.height);

        if (!specs.length) {
          sheet.height = 40;
          ctx.fillStyle = getCSS("--text-dim") || "#8b93a7";
          ctx.font = "12px system-ui, sans-serif";
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          ctx.fillText("上面一个尺寸都没选", SHEET_W / 2, 20);
          return;
        }

        const layout = tileLayout(specs, SHEET_W - 4);
        sheet.height = layout.height + 2;

        const src = ws.doc ? (preview ??= currentCanvas(ws, 900)) : null;
        const size = ws.doc && outputSize(ws.state);
        for (const t of layout.tiles) {
          ctx.save();
          ctx.beginPath();
          ctx.rect(t.x, t.y, t.w, t.h);
          ctx.clip();
          if (src) {
            ctx.save();
            if (fmt !== "jpeg" && opts.transparent) {
              ctx.fillStyle = "#e3e6eb";
              ctx.fillRect(t.x, t.y, t.w, t.h);
              ctx.fillStyle = "#ffffff";
              for (let y = 0; y < t.h; y += 6) {
                for (let x = (y % 12 ? 6 : 0); x < t.w; x += 12) ctx.fillRect(t.x + x, t.y + y, 6, 6);
              }
            }
            ctx.translate(t.x, t.y);
            ctx.scale(t.w / t.spec.width, t.h / t.spec.height);
            paintSize(ctx, src, size, t.spec, opts, fmt);
            ctx.restore();
          } else {
            ctx.fillStyle = getCSS("--text-dim") || "#8b93a7";
            ctx.font = "10px system-ui, sans-serif";
            ctx.textAlign = "center";
            ctx.textBaseline = "middle";
            ctx.fillText("先选图", t.x + t.w / 2, t.y + t.h / 2);
          }
          if (opts.guides) {
            const s = safeArea(t.spec);
            ctx.setLineDash([3, 3]);
            ctx.lineWidth = 1;
            ctx.strokeStyle = "rgba(255,255,255,.62)";
            ctx.strokeRect(
              t.x + s.x * t.w + 0.5, t.y + s.y * t.h + 0.5,
              s.w * t.w - 1, s.h * t.h - 1,
            );
            ctx.setLineDash([]);
          }
          ctx.restore();

          ctx.strokeStyle = bg === "#141822" ? "rgba(255,255,255,.18)" : "rgba(0,0,0,.18)";
          ctx.lineWidth = 1;
          ctx.strokeRect(t.x + 0.5, t.y + 0.5, t.w - 1, t.h - 1);

          ctx.fillStyle = getCSS("--text-dim") || "#8b93a7";
          ctx.font = "10px system-ui, sans-serif";
          ctx.textAlign = "center";
          ctx.textBaseline = "top";
          ctx.fillText(`${t.spec.label}`, t.x + t.w / 2, t.y + t.h + 2);
        }
      }

      function getCSS(name) {
        return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
      }

      function releasePreview() {
        if (preview) preview.width = preview.height = 1;
        preview = null;
      }
      const off = ws.on("history", change => {
        if (!change.switchedDoc) return;
        releasePreview();
        refresh();
      });
      refresh();

      return {
        keepOnDocChange: true,
        nodes: [
          group("目录", sheet, guidesSeg, hint("安全区虚线只用于参考，不会写入图片。")),
          group("尺寸", actions, presetBox),
          group("怎么放", fitSeg, x.node, y.node),
          group("输出格式", fmtSeg, qualityField, backdrop, bgField),
          group("导出", info, resetBtn, job.progress, job.button),
        ],
        dispose() { off(); job.dispose(); releasePreview(); },
      };
    },
  };
}
