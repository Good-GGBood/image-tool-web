// 修补：把刷过的那块从画面上去掉，用周围的像素补回来。
// 与局部蒙版一样走 drawCustom —— 要在结果上标出刷过哪里，通用预览画不了。

import { outputSize } from "../../core/transform.js";
import { MAX_STROKES, MAX_RADIUS, MIN_RADIUS, MODES, clampStroke, isIdentity } from "../../core/inpaint.js";
import { currentCanvas } from "../workspace.js";
import { el } from "../../ui/dom.js";
import { field, group, seg, slider, formatSeg, primaryBtn, ghostBtn, hint, statRow } from "../controls.js";

const PREVIEW_EDGE = 1200;
const DEMO = { x0: 0.38, y0: 0.42, x1: 0.62, y1: 0.58, r: 0.09 };

export function inpaintPanel(ws) {
  return {
    title: "修补",
    desc: "刷过去的那块会从画面里消失，用旁边的像素补回来。用来去掉小脏点、痘、电线和背景里的杂物。",
    build() {
      // 不能 const：撤销会把 ws.inpaint 换成快照里的新对象
      let ip = ws.inpaint;
      // One drag yields many sampled segments. Never evict earlier work to make room.
      let warned = false;
      const canAppend = () => {
        if (ip.strokes.length < MAX_STROKES) return true;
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
      let mode = "smooth";

      const stats = el("div.stats");
      // 必须写在滑杆前面：下面 `let brush = clampBrush(...)` 在滑杆初始化时就要求值了
      const clampBrush = (pct) => Math.min(MAX_RADIUS, Math.max(MIN_RADIUS, pct / 100));

      const sizeSlider = slider({
        min: Math.round(MIN_RADIUS * 100),
        max: Math.round(MAX_RADIUS * 100),
        step: 1,
        value: Math.round((ip.strokes[0]?.r ?? 0.06) * 100),
        format: (v) => `${v}%（按短边）`,
        onInput: (v) => {
          brush = clampBrush(v);
          syncInfo();
          ws.render();
        },
      });
      let brush = clampBrush(sizeSlider.input.value);

      const blendSlider = slider({
        min: 0,
        max: 100,
        step: 1,
        value: ip.blend,
        format: (v) => (v === 0 ? "不补" : `${v}%`),
        onInput: (v) => {
          ip.blend = v;
          syncInfo();
          ws.render();
        },
      });

      const modeSeg = seg(MODES, mode, (v) => {
        mode = v;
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

      const saveBtn = primaryBtn("按修补导出", async () => {
        if (!ws.doc) return;
        if (isIdentity(ip)) {
          ws.toast("一处都没刷，跟直接导出没区别", { type: "error", ttl: 4000 });
          return;
        }
        saveBtn.disabled = true;
        const was = saveBtn.textContent;
        saveBtn.textContent = "正在导出…";
        try {
          await ws.export({ format: fmt, quality, suffix: "inpaint" });
        } finally {
          saveBtn.disabled = false;
          saveBtn.textContent = was;
        }
      });

      const undoBtn = ghostBtn("撤掉最后一笔", () => {
        if (!ip.strokes.length) return;
        ip.strokes.pop();
        syncInfo();
        ws.renderSoon();
      });

      const clearBtn = ghostBtn("全部清掉", () => {
        if (!ip.strokes.length) return;
        ip.strokes = [];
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
        ip.strokes.push(stroke);
      };

      const onDown = (e) => {
        warned = false;
        if (!ws.doc || e.button !== 0) return;
        const p = toNorm(e);
        if (!p) return;
        const stroke = clampStroke({ x0: p.x, y0: p.y, x1: p.x, y1: p.y, r: brush });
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
        // 每挪一小段就记一笔：只把终点往后拖的话，快速画弧会变成一刀直切，
        // 中间那段本该刷到的地方反而没刷到
        const dx = p.x - painting.x1;
        const dy = p.y - painting.y1;
        if (Math.hypot(dx, dy) < Math.max(0.006, brush * 0.4)) return;
        const next = clampStroke({ x0: painting.x1, y0: painting.y1, x1: p.x, y1: p.y, r: brush });
        if (!next) return;
        push(next);
        painting = next;
        syncInfo();
        ws.renderSoon();
      };

      const endStroke = (e) => {
        if (!painting) return;
        const tapped = Math.hypot(painting.x1 - painting.x0, painting.y1 - painting.y0) < 1e-6;
        // 只点一下不拖：点本身就是要补的那一块，得记下来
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

      // 刷过的地方用虚线圈出来：修补完之后画面里已经看不出来了，得靠这层知道补过哪
      function paintMarks(ctx, width, height) {
        if (!ip.strokes.length) return;
        const short = Math.min(width, height);
        ctx.save();
        ctx.setLineDash([4, 4]);
        ctx.lineWidth = Math.max(1, short / 500);
        ctx.strokeStyle = "rgba(255,190,90,.6)";
        for (const s of ip.strokes) {
          const rp = Math.max(1.5, s.r * short);
          ctx.beginPath();
          ctx.arc(s.x0 * width, s.y0 * height, rp, 0, Math.PI * 2);
          ctx.stroke();
          if (Math.hypot((s.x1 - s.x0) * width, (s.y1 - s.y0) * height) > 2) {
            ctx.beginPath();
            ctx.moveTo(s.x0 * width, s.y0 * height);
            ctx.lineTo(s.x1 * width, s.y1 * height);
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
        const label = MODES.find(([k]) => k === mode)?.[1] ?? "平滑补";
        stats.replaceChildren(
          statRow("刷过", `${ip.strokes.length} 段（上限 ${MAX_STROKES}）${ip.strokes.length >= MAX_STROKES ? " · 已满" : ""}`),
          statRow("当前笔刷", `${Math.round(brush * 100)}% · ${label} · 补 ${ip.blend}%`),
          statRow("状态", isIdentity(ip) ? "还没刷过" : "已经刷过，导出才按全分辨率算"),
          statRow("输出尺寸", `${out.width} × ${out.height}`),
        );
      }

      function refresh() {
        const live = ws.inpaint;
        if (live !== ip) {
          // 撤销会把工作区的对象换掉，滑杆得跟着回去
          ip = live;
          sizeSlider.set(Math.round((ip.strokes[0]?.r ?? brush) * 100));
          brush = clampBrush(sizeSlider.input.value);
          blendSlider.set(ip.blend);
        }
        syncInfo();
        ws.render();
      }

      const onImage = () => {
        cursor = null;
        ip = ws.inpaint;
        blendSlider.set(ip.blend);
        syncInfo();
        ws.render();
      };
      const onHistory = () => {
        ip = ws.inpaint;
        sizeSlider.set(Math.round((ip.strokes[0]?.r ?? brush) * 100));
        brush = clampBrush(sizeSlider.input.value);
        blendSlider.set(ip.blend);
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
            hint("比要补掉的东西大一圈，边缘才吃得干净。太小的话会剩一圈原色的边。"),
          ),
          group(
            "补法",
            modeSeg,
            field("补多少", blendSlider.input, blendSlider.out),
            hint("平滑补适合块状背景和小斑点；拉丝补只从左右两侧取色，适合修横穿画面的细长物。"),
          ),
          group("输出", fmtSeg, qualityField),
          group("结果", stats),
          group(
            "带走",
            saveBtn,
            undoBtn,
            clearBtn,
            hint("修补排在液化之后、所有调色的最前面算，补进去的是没被处理过的邻居色。补完的图已经看不出补过哪里，想再改只能清掉重来。"),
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
