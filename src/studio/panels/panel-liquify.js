// 液化：在图上按住推一把，把这块像素挪位。
// 跟局部蒙版一样走 drawCustom —— 要在结果上标出每笔的落点和方向，通用预览画不了。

import { outputSize } from "../../core/transform.js";
import { MAX_STROKES, MAX_RADIUS, MIN_RADIUS, MODES, clampStroke, isIdentity } from "../../core/liquify.js";
import { currentCanvas } from "../workspace.js";
import { el } from "../../ui/dom.js";
import { field, group, seg, slider, formatSeg, primaryBtn, ghostBtn, hint, statRow } from "../controls.js";

const PREVIEW_EDGE = 1200;

export function liquifyPanel(ws) {
  return {
    title: "液化",
    desc: "在图上按住往一个方向拖，那块像素就跟着走。用来把下巴收一点、把歪的柱子掰直、把眼睛放大一点。",
    build() {
      // 不能 const：撤销会把 ws.liquify 换成快照里的新对象
      let lq = ws.liquify;
      // One drag yields many sampled segments. Never evict earlier work to make room.
      let warned = false;
      const canAppend = () => {
        if (lq.strokes.length < MAX_STROKES) return true;
        if (!warned) {
          warned = true;
          ws.toast("已达到笔段上限，已保留之前的编辑。请撤销部分操作，或导出后重新打开继续。", { ttl: 5000 });
        }
        return false;
      };
      let painting = null;
      let cursor = null;
      let fmt = "jpeg";
      let quality = 0.92;
      let mode = "push";

      const stats = el("div.stats");

      const sizeSlider = slider({
        min: Math.round(MIN_RADIUS * 100),
        max: Math.round(MAX_RADIUS * 100),
        step: 1,
        value: Math.round((lq.strokes[0]?.r ?? 0.12) * 100),
        format: (v) => `${v}%（按短边）`,
        onInput: (v) => {
          brush = v / 100;
          syncInfo();
          ws.render();
        },
      });
      let brush = sizeSlider.input.value / 100;

      const strengthSlider = slider({
        min: 5,
        max: 100,
        step: 1,
        value: 50,
        format: (v) => `${v}%`,
        onInput: (v) => {
          strength = v;
          syncInfo();
          ws.render();
        },
      });
      let strength = 50;

      const modeSeg = seg(MODES, mode, (v) => {
        mode = v;
        syncInfo();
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

      const saveBtn = primaryBtn("按液化导出", async () => {
        if (!ws.doc) return;
        if (isIdentity(lq)) {
          ws.toast("一笔都没推，跟直接导出没区别", { type: "error", ttl: 4000 });
          return;
        }
        saveBtn.disabled = true;
        const was = saveBtn.textContent;
        saveBtn.textContent = "正在导出…";
        try {
          await ws.export({ format: fmt, quality, suffix: "liquify" });
        } finally {
          saveBtn.disabled = false;
          saveBtn.textContent = was;
        }
      });

      const undoBtn = ghostBtn("撤掉最后一笔", () => {
        if (!lq.strokes.length) return;
        lq.strokes.pop();
        syncInfo();
        ws.renderSoon();
      });

      const clearBtn = ghostBtn("清空液化", () => {
        if (!lq.strokes.length) return;
        lq.strokes = [];
        syncInfo();
        ws.renderSoon();
      });

      // ---- 画布交互 ----
      const toNorm = (e) => {
        const rect = ws.canvas.getBoundingClientRect();
        if (!rect.width || !rect.height) return null;
        return { x: (e.clientX - rect.left) / rect.width, y: (e.clientY - rect.top) / rect.height };
      };

      const push = (stroke) => {
        if (!stroke) return;
        if (!canAppend()) return;
        lq.strokes.push(stroke);
      };

      const onDown = (e) => {
        warned = false;
        if (!ws.doc || e.button !== 0) return;
        const p = toNorm(e);
        if (!p) return;
        const stroke = clampStroke({ x0: p.x, y0: p.y, x1: p.x, y1: p.y, r: brush, strength, mode });
        if (!stroke) return;
        painting = stroke;
        cursor = p;
        try {
          ws.canvas.setPointerCapture(e.pointerId);
        } catch {
          // 合成事件没有真指针
        }
        syncInfo();
        ws.renderSoon();
      };

      const onMove = (e) => {
        if (!ws.doc) return;
        const p = toNorm(e);
        if (!p) return;
        cursor = p;
        if (!painting) {
          ws.renderSoon();
          return;
        }
        // 每挪一小段就记一笔：只把终点往后拖的话，快速画弧会变成一刀直切
        const dx = p.x - painting.x1;
        const dy = p.y - painting.y1;
        if (Math.hypot(dx, dy) < Math.max(0.006, brush * 0.4)) return;
        const next = clampStroke({ x0: painting.x1, y0: painting.y1, x1: p.x, y1: p.y, r: brush, strength, mode });
        if (!next) return;
        push(next);
        painting = next;
        syncInfo();
        ws.renderSoon();
      };

      const endStroke = (e) => {
        if (!painting) return;
        const tapped = Math.hypot(painting.x1 - painting.x0, painting.y1 - painting.y0) < 1e-6;
        // 只点一下不拖：push 会退化成"从笔心朝外鼓"，那就把它当成一笔有效操作记下来
        if (tapped) push(clampStroke({ ...painting, x1: painting.x0, y1: painting.y0 }));
        painting = null;
        try {
          if (ws.canvas.hasPointerCapture(e.pointerId)) ws.canvas.releasePointerCapture(e.pointerId);
        } catch {
          // 没捕获就没什么可放的
        }
        syncInfo();
        ws.renderSoon();
      };

      const onLeave = () => {
        cursor = null;
        ws.renderSoon();
      };

      ws.canvas.addEventListener("pointerdown", onDown);
      ws.canvas.addEventListener("pointermove", onMove);
      ws.canvas.addEventListener("pointerup", endStroke);
      ws.canvas.addEventListener("pointercancel", endStroke);
      ws.canvas.addEventListener("pointerleave", onLeave);
      ws.canvas.style.cursor = "crosshair";

      // 每笔的落点圈：画在结果上，让人看得出"哪块被推过"
      function paintMarks(ctx, width, height) {
        if (!lq.strokes.length) return;
        const short = Math.min(width, height);
        ctx.save();
        ctx.lineWidth = Math.max(1, short / 500);
        for (const s of lq.strokes) {
          const rp = Math.max(1.5, s.r * short);
          const ax = s.x0 * width;
          const ay = s.y0 * height;
          const bx = s.x1 * width;
          const by = s.y1 * height;
          ctx.beginPath();
          ctx.arc(ax, ay, rp, 0, Math.PI * 2);
          ctx.strokeStyle = "rgba(120,190,255,.55)";
          ctx.stroke();
          if (Math.hypot(bx - ax, by - ay) > 2) {
            ctx.beginPath();
            ctx.moveTo(ax, ay);
            ctx.lineTo(bx, by);
            ctx.strokeStyle = "rgba(255,255,255,.75)";
            ctx.stroke();
          }
        }
        ctx.restore();
      }

      function paintCursor(ctx, width, height) {
        if (!cursor) return;
        const rp = Math.max(0.5, brush * Math.min(width, height));
        ctx.save();
        ctx.beginPath();
        ctx.arc(cursor.x * width, cursor.y * height, rp, 0, Math.PI * 2);
        ctx.strokeStyle = "rgba(255,255,255,.95)";
        ctx.lineWidth = Math.max(1, Math.min(width, height) / 400);
        ctx.stroke();
        ctx.strokeStyle = "rgba(0,0,0,.35)";
        ctx.lineWidth = Math.max(1, Math.min(width, height) / 800);
        ctx.stroke();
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
        paintMarks(ctx, c.width, c.height);
        paintCursor(ctx, c.width, c.height);
        ws.preview = { width: c.width, height: c.height, out, scale: c.width / out.width };
      };

      function syncInfo() {
        if (!ws.doc) {
          stats.replaceChildren(statRow("提示", "先选一张图片"));
          return;
        }
        const out = outputSize(ws.state);
        const label = MODES.find(([k]) => k === mode)?.[1] ?? "推挤";
        stats.replaceChildren(
          statRow("笔段", `${lq.strokes.length} 段（上限 ${MAX_STROKES}）${lq.strokes.length >= MAX_STROKES ? " · 已满" : ""}`),
          statRow("当前笔刷", `${Math.round(brush * 100)}% · ${label} · ${strength}%`),
          statRow("状态", isIdentity(lq) ? "还没推过" : "已经推过，导出才按全分辨率算"),
          statRow("输出尺寸", `${out.width} × ${out.height}`),
        );
      }

      const clampBrush = (pct) => Math.min(MAX_RADIUS, Math.max(MIN_RADIUS, pct / 100));

      function refresh() {
        let live = ws.liquify;
        if (live !== lq) {
          // 撤销会把工作区的对象换掉，滑杆得跟着回去
          lq = live;
          sizeSlider.set(Math.round((lq.strokes[0]?.r ?? brush) * 100));
          brush = clampBrush(sizeSlider.input.value);
        }
        syncInfo();
        ws.render();
      }

      const onImage = () => {
        cursor = null;
        refresh();
      };
      const onHistory = () => {
        lq = ws.liquify;
        sizeSlider.set(Math.round((lq.strokes[0]?.r ?? brush) * 100));
        brush = clampBrush(sizeSlider.input.value);
        syncInfo();
        ws.render();
      };

      const off1 = ws.on("load", onImage);
      const off2 = ws.on("select", onImage);
      const off3 = ws.on("history", onHistory);

      refresh();

      return {
        nodes: [
          group(
            "笔刷",
            field("范围", sizeSlider.input, sizeSlider.out),
            field("力量", strengthSlider.input, strengthSlider.out),
            modeSeg,
            hint("在图上按住往一个方向拖。推挤是整块跟着走，膨胀是把这块撑大，收缩是把周围吸过来，漩涡是拧一下。"),
          ),
          group("输出", fmtSeg, qualityField),
          group("结果", stats),
          group(
            "带走",
            saveBtn,
            undoBtn,
            clearBtn,
            hint("液化是几何变形，孔洞边缘会跟着挪，画面边上不会撕出空白。它排在所有调色的最前面算，所以锐化、蒙版、水印看到的是变好形之后的样子。"),
          ),
        ],
        dispose() {
          off1();
          off2();
          off3();
          ws.canvas.removeEventListener("pointerdown", onDown);
          ws.canvas.removeEventListener("pointermove", onMove);
          ws.canvas.removeEventListener("pointerup", endStroke);
          ws.canvas.removeEventListener("pointercancel", endStroke);
          ws.canvas.removeEventListener("pointerleave", onLeave);
          ws.canvas.style.cursor = "";
          ws.drawCustom = null;
          ws.render();
        },
      };
    },
  };
}
