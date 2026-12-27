// 平台尺寸包：一张图按各平台要的尺寸各出一份，打包成 ZIP。
//
// 面板里那张小样是「目录」不是「预览」：每个选中的尺寸按真实比例缩成一块，
// 画上安全区虚线，一眼能看出竖版会不会把主体切掉、方图会不会只剩中间一条。

import { el } from "../../ui/dom.js";
import { stripExt, baseName } from "../../core/format.js";
import { makeCanvas, ctx2d, encodeCanvas } from "../../core/encode.js";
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
import { currentCanvas, download } from "../workspace.js";
import {
  group, seg, slider, formatSeg, primaryBtn, ghostBtn, statRow, hint,
} from "../controls.js";

const SHEET_W = 288;
const TILE_MAX = 84;
const TILE_GAP = 6;
const LABEL_H = 12;
const EXT = { jpeg: "jpg", png: "png", webp: "webp" };

const DEFAULT_BG = "#ffffff";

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
      const sheetHead = el("div.lut-head");
      const sheetBox = el("div", {}, sheetHead, sheet);
      const info = el("div.stats");
      const progress = el("div.hint", { hidden: true });

      const fitSeg = seg(FITS, opts.fit, (k) => { opts = { ...opts, fit: k }; refresh(); });

      const anchor = slider({
        min: 0, max: 100, value: opts.anchor,
        format: (v) => (v === 0 ? "取景贴顶" : v === 100 ? "取景贴底" : `取景偏上 ${v}%`),
        onInput: (v) => { opts = { ...opts, anchor: v }; refresh(); },
      });
      const anchorField = el("div", {}, anchor.input, anchor.out);

      const guidesSeg = seg([["on", "画安全区"], ["off", "不画"]], opts.guides ? "on" : "off", (k) => {
        opts = { ...opts, guides: k === "on" };
        refresh();
      });

      const bgInput = el("input", {
        type: "color", value: DEFAULT_BG, class: "color-input",
        oninput: () => { opts = { ...opts, bg: bgInput.value }; refresh(); },
      });
      const bgField = el("div", {}, bgInput, hint("留白处的底色"));

      // 每个平台一个可多选的 chip，按分组排成几行；controls.js 的 chips() 是单选语义，
      // 这里要的是「选了哪几个」，所以自己拼一台。
      const chipRows = groupList().map((g) => {
        const row = el("div.chips");
        const btns = g.items.map((p) => {
          const b = el("button.chip", { type: "button", text: p.label, "aria-pressed": "false" });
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
      const presetBox = el("div.chip-stack", {}, ...chipRows.map((g) => g.row));

      const fmtSeg = formatSeg(["jpeg", "png", "webp"], fmt, (f) => {
        fmt = f;
        qualityField.hidden = f === "png";
      });
      const q = slider({
        min: 30, max: 95, value: 90,
        format: (v) => `${v}%`,
        onInput: (v) => { quality = v / 100; },
      });
      const qualityField = el("div", {}, q.input, q.out);

      const exportBtn = primaryBtn("全部导出并下载 ZIP", async () => {
        if (!ws.doc) { ws.toast("先选一张图片", { type: "error" }); return; }
        const specs = pickedOf(opts);
        if (!specs.length) { ws.toast("一个尺寸都没选", { type: "error" }); return; }
        exportBtn.disabled = true;
        progress.hidden = false;
        try {
          const src = currentCanvas(ws);
          const base = stripExt(baseName(ws.doc.file.name)) || "image";
          const entries = [];
          let i = 0;
          for (const spec of specs) {
            i += 1;
            progress.textContent = `第 ${i} / ${specs.length} 张：${spec.label} ${spec.width}×${spec.height}`;
            const plan = planOf(src.width, src.height, spec, opts);
            const cv = makeCanvas(plan.width, plan.height);
            const ctx = ctx2d(cv);
            ctx.fillStyle = opts.bg;
            ctx.fillRect(0, 0, plan.width, plan.height);
            ctx.imageSmoothingEnabled = true;
            ctx.imageSmoothingQuality = "high";
            ctx.drawImage(src, plan.sx, plan.sy, plan.sw, plan.sh, plan.dx, plan.dy, plan.dw, plan.dh);
            const blob = await encodeCanvas(cv, { format: fmt, quality });
            entries.push({ name: fileNameOf(base, spec, EXT[fmt] ?? fmt), blob });
          }
          const zip = await createZip(entries);
          download(zip, `${base}-sizes.zip`);
          ws.status.done(`已打包 ${entries.length} 个尺寸`);
        } catch (err) {
          ws.status.error(String(err.message || err));
        } finally {
          exportBtn.disabled = false;
          progress.hidden = true;
        }
      });

      const resetBtn = ghostBtn("回到默认", () => {
        opts = normalize(DEFAULT);
        syncControls();
        refresh();
      });

      function syncControls() {
        fitSeg.querySelectorAll("button").forEach((b) => {
          b.setAttribute("aria-pressed", String(b.textContent === FITS.find(([k]) => k === opts.fit)[1]));
        });
        anchor.set(opts.anchor);
        guidesSeg.querySelectorAll("button").forEach((b) => {
          b.setAttribute("aria-pressed", String(b.textContent === (opts.guides ? "画安全区" : "不画")));
        });
        bgInput.value = opts.bg;
        syncChips();
      }

      function syncChips() {
        for (const g of chipRows) {
          g.btns.forEach((b, i) => {
            b.setAttribute("aria-pressed", String(opts.keys.includes(g.items[i].key)));
          });
        }
      }

      function refresh() {
        syncChips();
        paintSheet();
        syncInfo();
        ws.render();
      }

      function syncInfo() {
        const s = summaryOf(opts);
        const list = pickedOf(opts);
        info.replaceChildren(
          statRow("选了几个尺寸", `${s.count} 个`),
          statRow("最大的一个", s.largest ? `${s.largest.label} ${s.largest.width}×${s.largest.height}` : "—"),
          statRow("总像素", `${Math.round(s.totalPixels / 1000)} K`),
          statRow("输出尺寸", ws.doc ? `${ws.doc.width} × ${ws.doc.height}` : "提示先选一张图片"),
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

        const src = ws.doc ? currentCanvas(ws, 900) : null;
        for (const t of layout.tiles) {
          const plan = planOf(src ? src.width : 1000, src ? src.height : 1000, t.spec, opts);
          ctx.save();
          ctx.beginPath();
          ctx.rect(t.x, t.y, t.w, t.h);
          ctx.clip();
          ctx.fillStyle = opts.bg;
          ctx.fillRect(t.x, t.y, t.w, t.h);
          if (src) {
            // 留白模式要真的露出留白，否则看不出来那个尺寸会被切成什么样。
            // cover 取满（多出来的裁掉），contain 缩到刚好放进去（四周留底色）。
            const k = opts.fit === "contain"
              ? Math.min(t.w / plan.sw, t.h / plan.sh)
              : Math.max(t.w / plan.sw, t.h / plan.sh);
            const dw = plan.sw * k;
            const dh = plan.sh * k;
            ctx.drawImage(
              src, plan.sx, plan.sy, plan.sw, plan.sh,
              t.x + (t.w - dw) / 2, t.y + (t.h - dh) / 2, dw, dh,
            );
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

      const onLoad = ws.on("load", refresh);
      const onSelect = ws.on("select", refresh);
      const onHistory = ws.on("history", refresh);

      syncControls();
      refresh();

      return {
        nodes: [
          group("目录", sheetBox, hint("虚线是安全区：竖版底部留了字幕和按钮的位置。")),
          group("尺寸", presetBox),
          group("怎么放", fitSeg, anchorField, bgField),
          group("输出格式", fmtSeg, qualityField),
          group("导出", info, progress, exportBtn, resetBtn),
        ],
        dispose() { onLoad(); onSelect(); onHistory(); },
      };
    },
  };
}
