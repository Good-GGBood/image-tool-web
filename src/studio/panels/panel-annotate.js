// 标注：在图上划重点 —— 箭头、方框、圆圈、序号。
// 别的面板改的是画面本身，这一页只往上加"说明层"：指着某处说"这里"。
// 预览走 drawCustom：要在成片上实时画出正在拖的那一条，通用预览画不了。

import { outputSize } from "../../core/transform.js";
import { MAX_ITEMS, TYPES, COLORS, DEFAULT_ITEM, clampItem, drawAnnotations, itemBox, lineWidthFor } from "../../core/annotate.js";
import { currentCanvas } from "../workspace.js";
import { el } from "../../ui/dom.js";
import { field, group, seg, slider, formatSeg, primaryBtn, ghostBtn, hint, statRow } from "../controls.js";

const PREVIEW_EDGE = 1400;
const MIN_DRAG = 0.012; // 归一化长度：比这还短的拖拽当误触，不落一条

export function annotatePanel(ws) {
  return {
    title: "标注",
    desc: "在图上划箭头、圈框、按序号。标注是单独一层，随时能删，不会改到画面本身。",
    build() {
      // 不能 const：撤销会把 ws.annotate 整个换成新对象
      let ann = ws.annotate;
      let type = "arrow";
      let color = DEFAULT_ITEM.color;
      let width = DEFAULT_ITEM.width;
      let opacity = DEFAULT_ITEM.opacity;
      let fill = false;
      let pending = null; // 正在拖的那一条
      let sel = -1;
      let fmt = "jpeg";
      let quality = 0.92;

      const stats = el("div.stats");

      const typeSeg = seg(TYPES, type, (v) => {
        type = v;
        fillSeg.hidden = v !== "rect" && v !== "ellipse";
        syncInfo();
      });

      const colorBox = el("div.chips");
      const colorNodes = COLORS.map((c) => {
        const b = el("button.chip.chip-color", {
          type: "button",
          "aria-label": `颜色 ${c}`,
          "aria-pressed": String(color === c),
          "data-color": c,
          style: { background: c },
        });
        b.addEventListener("click", () => {
          color = c;
          for (const n of colorNodes) n.setAttribute("aria-pressed", String(n === b));
          // 已经选中的那条跟着换色：改完颜色还要再点一次才生效太别扭
          if (sel >= 0 && ann.items[sel]) {
            ann.items[sel].color = c;
            syncInfo();
            ws.render();
          }
        });
        colorBox.append(b);
        return b;
      });

      const widthSlider = slider({
        min: 2,
        max: 40,
        step: 1,
        value: Math.round(width * 1000),
        format: (v) => `${(v / 10).toFixed(1)}%`,
        onInput: (v) => {
          width = v / 1000;
          if (sel >= 0 && ann.items[sel]) ann.items[sel].width = width;
          syncInfo();
          ws.renderSoon();
        },
      });

      const opacitySlider = slider({
        min: 20,
        max: 100,
        step: 1,
        value: Math.round(opacity * 100),
        format: (v) => `${v}%`,
        onInput: (v) => {
          opacity = v / 100;
          if (sel >= 0 && ann.items[sel]) ann.items[sel].opacity = opacity;
          ws.renderSoon();
        },
      });

      const fillSeg = seg(
        [
          [false, "只描边"],
          [true, "填满"],
        ],
        fill,
        (v) => {
          fill = v;
          if (sel >= 0 && ann.items[sel]) ann.items[sel].fill = v;
          ws.renderSoon();
        },
      );
      fillSeg.hidden = type !== "rect" && type !== "ellipse";

      const delBtn = ghostBtn("删掉选中", () => {
        if (sel < 0 || !ann.items[sel]) {
          ws.toast("先在图上点一条选中它", { type: "error", ttl: 3000 });
          return;
        }
        ann.items.splice(sel, 1);
        sel = -1;
        syncInfo();
        ws.render();
      });

      const clearBtn = ghostBtn("全部清空", () => {
        if (!ann.items.length) return;
        ann.items = [];
        sel = -1;
        syncInfo();
        ws.render();
      });

      const qualitySlider = slider({
        min: 60,
        max: 95,
        step: 1,
        value: Math.round(quality * 100),
        format: (v) => `${v}%`,
        onInput: (v) => {
          quality = v / 100;
        },
      });
      const qualityField = field("质量", qualitySlider.input, qualitySlider.out);
      const fmtSeg = formatSeg(["jpeg", "png", "webp"], fmt, (f) => {
        fmt = f;
        qualityField.hidden = f === "png";
      });

      const saveBtn = primaryBtn("带标注导出", async () => {
        if (!ws.doc) return;
        if (!ann.items.length) {
          ws.toast("一条标注都没有，跟直接导出没区别", { type: "error", ttl: 4000 });
          return;
        }
        saveBtn.disabled = true;
        const was = saveBtn.textContent;
        saveBtn.textContent = "正在导出…";
        ws.status.show("正在带标注导出…");
        try {
          await ws.export({ format: fmt, quality, suffix: "annotate" });
        } catch (err) {
          ws.toast(`导出失败：${err.message}`, { type: "error" });
          ws.status.error("导出失败");
        } finally {
          saveBtn.disabled = false;
          saveBtn.textContent = was;
        }
      });

      // ---- 画布交互 ----
      const toNorm = (e) => {
        const rect = ws.canvas.getBoundingClientRect();
        if (!rect.width || !rect.height) return null;
        return { x: (e.clientX - rect.left) / rect.width, y: (e.clientY - rect.top) / rect.height };
      };

      const hitTest = (p) => {
        // 从最新一条往前找：后画的压在上面，点上去也该先选中它
        for (let i = ann.items.length - 1; i >= 0; i -= 1) {
          const it = ann.items[i];
          const b = itemBox(it, 1, 1);
          const pad = Math.max(0.02, it.width * 1.5);
          if (p.x >= b.x - pad && p.x <= b.x + b.w + pad && p.y >= b.y - pad && p.y <= b.y + b.h + pad) return i;
        }
        return -1;
      };

      const onDown = (e) => {
        if (!ws.doc || e.button !== 0) return;
        const p = toNorm(e);
        if (!p) return;
        if (type === "badge") {
          // 序号是点一下放一个，不用拖
          const n = ann.items.filter((it) => it.type === "badge").length + 1;
          const it = clampItem({ ...DEFAULT_ITEM, type, x0: p.x, y0: p.y, x1: p.x, y1: p.y, color, width, opacity, label: n });
          push(it);
          return;
        }
        pending = clampItem({ ...DEFAULT_ITEM, type, x0: p.x, y0: p.y, x1: p.x, y1: p.y, color, width, opacity, fill });
        try {
          ws.canvas.setPointerCapture(e.pointerId);
        } catch {
          // 合成事件没有真指针
        }
        ws.renderSoon();
      };

      const onMove = (e) => {
        if (!ws.doc) return;
        const p = toNorm(e);
        if (!p || !pending) return;
        pending.x1 = p.x;
        pending.y1 = p.y;
        ws.renderSoon();
      };

      const endDrag = (e) => {
        if (pending) {
          // 只是点了一下没拖：箭头和框都会变成一个看不见的小点，直接丢掉
          if (Math.hypot(pending.x1 - pending.x0, pending.y1 - pending.y0) >= MIN_DRAG) push(pending);
          pending = null;
        }
        try {
          if (ws.canvas.hasPointerCapture(e.pointerId)) ws.canvas.releasePointerCapture(e.pointerId);
        } catch {
          // 没捕获就没什么可放的
        }
        ws.renderSoon();
      };

      const onClick = (e) => {
        if (!ws.doc) return;
        const p = toNorm(e);
        if (!p) return;
        sel = hitTest(p);
        if (sel >= 0) {
          const it = ann.items[sel];
          type = it.type;
          typeSeg.set(it.type);
          color = it.color;
          for (const n of colorNodes) n.setAttribute("aria-pressed", String(n.dataset.color === color));
          width = it.width;
          widthSlider.set(Math.round(it.width * 1000));
          opacity = it.opacity;
          opacitySlider.set(Math.round(it.opacity * 100));
          fill = Boolean(it.fill);
          fillSeg.set(fill);
          fillSeg.hidden = it.type !== "rect" && it.type !== "ellipse";
        }
        syncInfo();
        ws.renderSoon();
      };

      function push(it) {
        if (!it) return;
        ann.items.push(it);
        if (ann.items.length > MAX_ITEMS) ann.items.shift();
        sel = ann.items.length - 1;
        syncInfo();
        ws.renderSoon();
      }

      ws.canvas.addEventListener("pointerdown", onDown);
      ws.canvas.addEventListener("pointermove", onMove);
      ws.canvas.addEventListener("pointerup", endDrag);
      ws.canvas.addEventListener("pointercancel", endDrag);
      ws.canvas.addEventListener("click", onClick);
      ws.canvas.style.cursor = "crosshair";

      /** 选中态的虚线框，让"改的是哪一条"有个凭据 */
      function paintSelection(ctx, width, height) {
        const it = ann.items[sel];
        if (!it) return;
        const b = itemBox(it, width, height);
        const pad = Math.max(3, lineWidthFor(it, width, height));
        ctx.save();
        ctx.strokeStyle = "rgba(91,140,255,.95)";
        ctx.lineWidth = Math.max(1, Math.min(width, height) / 600);
        ctx.setLineDash([Math.max(4, width / 160), Math.max(3, width / 260)]);
        ctx.strokeRect(b.x - pad, b.y - pad, b.w + pad * 2, b.h + pad * 2);
        ctx.restore();
      }

      ws.drawCustom = () => {
        if (!ws.doc) return;
        const src = currentCanvas(ws, PREVIEW_EDGE);
        const out = outputSize(ws.state);
        const boxW = Math.max(80, ws.stage.clientWidth - 40);
        const boxH = Math.max(80, ws.stage.clientHeight - 40);
        const k = Math.min(1, boxW / src.width, boxH / src.height);
        const c = ws.canvas;
        c.width = Math.max(1, Math.round(src.width * k));
        c.height = Math.max(1, Math.round(src.height * k));
        c.style.width = `${c.width}px`;
        c.style.height = `${c.height}px`;
        const ctx = c.getContext("2d");
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.drawImage(src, 0, 0, c.width, c.height);
        if (pending) drawAnnotations(ctx, [pending], c.width, c.height);
        paintSelection(ctx, c.width, c.height);
        ws.preview = { width: c.width, height: c.height, out, scale: c.width / out.width };
      };

      function syncInfo() {
        if (!ws.doc) {
          stats.replaceChildren(statRow("提示", "先选一张图片"));
          return;
        }
        const out = outputSize(ws.state);
        const counts = { arrow: 0, rect: 0, ellipse: 0, badge: 0 };
        for (const it of ann.items) counts[it.type] = (counts[it.type] || 0) + 1;
        const parts = [];
        if (counts.arrow) parts.push(`箭头 ${counts.arrow}`);
        if (counts.rect) parts.push(`方框 ${counts.rect}`);
        if (counts.ellipse) parts.push(`圆圈 ${counts.ellipse}`);
        if (counts.badge) parts.push(`序号 ${counts.badge}`);
        stats.replaceChildren(
          statRow("标注", ann.items.length ? `${ann.items.length} 条（最多 ${MAX_ITEMS}）` : "还没有"),
          statRow("其中", parts.length ? parts.join(" · ") : "—"),
          statRow("选中", sel >= 0 && ann.items[sel] ? `${TYPES.find((t) => t[0] === ann.items[sel].type)?.[1] ?? "标注"} 第 ${sel + 1} 条` : "没选"),
          statRow("线宽", `${(width * 100).toFixed(1)}%（按短边）`),
          statRow("输出尺寸", `${out.width} × ${out.height}`),
        );
      }

      function refresh() {
        if (ws.annotate !== ann) {
          // 撤销会把对象换掉，选中下标和滑杆都得跟着回去
          ann = ws.annotate;
          sel = -1;
        }
        syncInfo();
        ws.render();
      }

      const onImage = () => {
        pending = null;
        sel = -1;
        refresh();
      };
      const off1 = ws.on("load", onImage);
      const off2 = ws.on("select", onImage);
      const off3 = ws.on("history", () => {
        ann = ws.annotate;
        pending = null;
        sel = -1;
        syncInfo();
        ws.render();
      });

      refresh();

      return {
        nodes: [
          group("形状", typeSeg, hint("按住拖出箭头、方框、圆圈；序号是点一下放一个，编号自动往下排。")),
          group("颜色", colorBox),
          group(
            "粗细与透明",
            field("线宽", widthSlider.input, widthSlider.out),
            field("透明度", opacitySlider.input, opacitySlider.out),
            fillSeg,
          ),
          group("输出", fmtSeg, qualityField),
          group("结果", stats),
          group("带走", saveBtn, delBtn, clearBtn, hint("标注不改画面，导出的图才带上去。删掉某一条就在图上点它再按「删掉选中」。")),
        ],
        dispose() {
          off1();
          off2();
          off3();
          ws.canvas.removeEventListener("pointerdown", onDown);
          ws.canvas.removeEventListener("pointermove", onMove);
          ws.canvas.removeEventListener("pointerup", endDrag);
          ws.canvas.removeEventListener("pointercancel", endDrag);
          ws.canvas.removeEventListener("click", onClick);
          ws.canvas.style.cursor = "";
          ws.drawCustom = null;
          ws.render();
        },
      };
    },
  };
}
