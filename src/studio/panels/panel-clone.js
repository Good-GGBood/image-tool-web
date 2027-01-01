// 仿制图章：按住 Alt 点一下定「从哪抄」，然后拖着刷。
//
// 它和修补（inpaint）的区别就一句话：修补让算法猜周围长什么样，图章由你指。
// 去电线、去路人、去掉桌上那个罐子 —— 只要旁边有一块干净的同材质表面，
// 抄过来永远比猜准。
//
// 预览走 drawCustom：要把取样点画成十字、再从取样点拉一条虚线到笔尖，
// 通用预览画不了这层指示。

import { outputSize } from "../../core/transform.js";
import { MAX_STROKES, MAX_RADIUS, MIN_RADIUS, clampStroke, isIdentity, strokeCoverage } from "../../core/clone.js";
import { currentCanvas } from "../workspace.js";
import { el } from "../../ui/dom.js";
import { field, group, seg, slider, formatSeg, primaryBtn, ghostBtn, hint, statRow } from "../controls.js";

const PREVIEW_EDGE = 1200;
const MARK = [255, 214, 91];

export function clonePanel(ws) {
  return {
    title: "仿制图章",
    desc: "按住 Alt 在图上点一下定取样点，再拖着刷：从那一块抄像素盖到这一块。去电线、去路人、去杂物。",
    build() {
      // 不能 const：撤销会把 ws.clone 整个换成快照里的新对象
      let cl = ws.clone;
      // One drag yields many sampled segments. Never evict earlier work to make room.
      let warned = false;
      const canAppend = () => {
        if (cl.strokes.length < MAX_STROKES) return true;
        if (!warned) {
          warned = true;
          ws.toast("已达到笔段上限，已保留之前的编辑。请撤销部分操作，或导出后重新打开继续。", { ttl: 5000 });
        }
        return false;
      };
      let painting = null;
      let cursor = null;
      let picked = cl.strokes.length ? { x: cl.strokes[0].sx, y: cl.strokes[0].sy } : null;
      let fmt = "jpeg";
      let quality = 0.92;

      const stats = el("div.stats");

      const sizeSlider = slider({
        min: 1,
        max: 50,
        step: 1,
        value: Math.round((cl.strokes[0]?.r ?? 0.08) * 100),
        format: (v) => `${v}%（按短边）`,
        onInput: (v) => {
          brush = v / 100;
          syncInfo();
          ws.render();
        },
      });
      let brush = sizeSlider.input.value / 100;

      const featherSlider = slider({
        min: 0,
        max: 100,
        step: 1,
        value: Math.round((cl.strokes[0]?.feather ?? 0.4) * 100),
        format: (v) => (v ? `${v}%` : "硬边"),
        onInput: (v) => {
          feather = v / 100;
          syncInfo();
          ws.render();
        },
      });
      let feather = featherSlider.input.value / 100;

      const softSlider = slider({
        min: 5,
        max: 100,
        step: 1,
        value: Math.round((cl.strokes[0]?.opacity ?? 1) * 100),
        format: (v) => `${v}%`,
        onInput: (v) => {
          strokeOpacity = v / 100;
        },
      });
      let strokeOpacity = softSlider.input.value / 100;

      const totalSlider = slider({
        min: 0,
        max: 100,
        step: 1,
        value: Math.round(cl.opacity),
        format: (v) => (v ? `${v}%` : "不动"),
        onInput: (v) => {
          cl.opacity = v;
          syncInfo();
          ws.render();
        },
      });

      const modeSeg = seg(
        [
          [false, "画笔"],
          [true, "定取样点"],
        ],
        false,
        () => {},
      );
      let pickMode = false;
      // seg 的回调拿不到内部状态，靠自己记
      modeSeg.addEventListener("click", (e) => {
        const btn = e.target.closest("button");
        if (btn) pickMode = btn.textContent === "定取样点";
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

      const saveBtn = primaryBtn("按图章导出", async () => {
        if (!ws.doc) return;
        if (isIdentity(ws.clone)) {
          ws.toast("一笔都没刷，跟直接导出没区别", { type: "error", ttl: 4000 });
          return;
        }
        saveBtn.disabled = true;
        const was = saveBtn.textContent;
        saveBtn.textContent = "正在导出…";
        try {
          await ws.export({ format: fmt, quality, suffix: "clone" });
        } finally {
          saveBtn.disabled = false;
          saveBtn.textContent = was;
        }
      });

      const clearBtn = ghostBtn("清空笔画", () => {
        if (!cl.strokes.length) return;
        cl.strokes = [];
        syncInfo();
        ws.render();
      });

      // ---- 画布交互 ----
      const toNorm = (e) => {
        const rect = ws.canvas.getBoundingClientRect();
        if (!rect.width || !rect.height) return null;
        return { x: (e.clientX - rect.left) / rect.width, y: (e.clientY - rect.top) / rect.height };
      };

      const onDown = (e) => {
        warned = false;
        if (!ws.doc || e.button !== 0) return;
        const p = toNorm(e);
        if (!p) return;
        cursor = p;
        // Alt 落笔（或切到「定取样点」）= 只定源，不刷
        if (e.altKey || pickMode) {
          picked = p;
          syncInfo();
          ws.renderSoon();
          return;
        }
        if (!picked) {
          ws.toast("先按住 Alt 点一下，告诉图章从哪抄", { type: "error", ttl: 4000 });
          return;
        }
        const stroke = clampStroke({
          x0: p.x,
          y0: p.y,
          x1: p.x,
          y1: p.y,
          sx: picked.x,
          sy: picked.y,
          r: brush,
          feather,
          opacity: strokeOpacity,
        });
        if (!stroke) return;
        if (!canAppend()) return;
        cl.strokes.push(stroke);
        painting = stroke;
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
        // 每走一小段记一笔：只拖终点的话，快速画圈会变成几条直线
        const dx = p.x - painting.x1;
        const dy = p.y - painting.y1;
        if (Math.hypot(dx, dy) < Math.max(0.004, brush * 0.35)) return;
        const next = clampStroke({
          x0: painting.x1,
          y0: painting.y1,
          x1: p.x,
          y1: p.y,
          sx: painting.sx,
          sy: painting.sy,
          r: brush,
          feather,
          opacity: strokeOpacity,
        });
        if (!next) return;
        if (next && !canAppend()) return;
        painting = next;
        cl.strokes.push(next);
        ws.renderSoon();
      };

      const endStroke = (e) => {
        if (!painting) return;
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

      // 右键取消取样点，免得每次都得重新选
      const onContext = (e) => {
        if (!ws.doc) return;
        e.preventDefault();
        picked = null;
        syncInfo();
        ws.renderSoon();
      };

      ws.canvas.addEventListener("pointerdown", onDown);
      ws.canvas.addEventListener("pointermove", onMove);
      ws.canvas.addEventListener("pointerup", endStroke);
      ws.canvas.addEventListener("pointercancel", endStroke);
      ws.canvas.addEventListener("pointerleave", onLeave);
      ws.canvas.addEventListener("contextmenu", onContext);
      ws.canvas.style.cursor = "crosshair";

      // 取样点十字 + 从取样点拉一条虚线到笔尖
      function paintMarks(ctx, width, height) {
        const short = Math.min(width, height);
        if (picked) {
          const px = picked.x * width;
          const py = picked.y * height;
          const arm = Math.max(6, short * 0.035);
          ctx.save();
          if (cursor) {
            const cx = cursor.x * width;
            const cy = cursor.y * height;
            ctx.setLineDash([Math.max(3, short * 0.012), Math.max(3, short * 0.012)]);
            ctx.strokeStyle = "rgba(255,214,91,.75)";
            ctx.lineWidth = Math.max(1, short / 500);
            ctx.beginPath();
            ctx.moveTo(px, py);
            ctx.lineTo(cx, cy);
            ctx.stroke();
            ctx.setLineDash([]);
          }
          ctx.lineWidth = Math.max(1.4, short / 320);
          ctx.strokeStyle = "rgba(20,22,28,.55)";
          ctx.beginPath();
          ctx.moveTo(px - arm, py);
          ctx.lineTo(px + arm, py);
          ctx.moveTo(px, py - arm);
          ctx.lineTo(px, py + arm);
          ctx.stroke();
          ctx.strokeStyle = `rgba(${MARK[0]},${MARK[1]},${MARK[2]},.98)`;
          ctx.lineWidth = Math.max(1, short / 620);
          ctx.stroke();
          ctx.beginPath();
          ctx.arc(px, py, arm * 0.42, 0, Math.PI * 2);
          ctx.stroke();
          ctx.restore();
        }
        if (!cursor) return;
        const rp = Math.max(0.5, brush * short);
        ctx.save();
        ctx.beginPath();
        ctx.arc(cursor.x * width, cursor.y * height, rp, 0, Math.PI * 2);
        ctx.strokeStyle = picked ? "rgba(255,255,255,.95)" : "rgba(255,150,150,.95)";
        ctx.lineWidth = Math.max(1, short / 400);
        ctx.stroke();
        ctx.strokeStyle = "rgba(0,0,0,.35)";
        ctx.lineWidth = Math.max(1, short / 800);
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
        ws.preview = { width: c.width, height: c.height, out, scale: c.width / out.width };
      };

      function syncInfo() {
        if (!ws.doc) {
          stats.replaceChildren(statRow("提示", "先选一张图片"));
          return;
        }
        const out = outputSize(ws.state);
        const cover = cl.strokes.length
          ? Math.round(strokeCoverage(cl, Math.min(320, out.width), Math.min(320, out.height)) * 100)
          : 0;
        const first = cl.strokes[0];
        const off = first ? `${Math.round((first.x0 - first.sx) * 100)}% · ${Math.round((first.y0 - first.sy) * 100)}%` : "还没定";
        stats.replaceChildren(
          statRow("笔段", `${cl.strokes.length} 段（上限 ${MAX_STROKES}）${cl.strokes.length >= MAX_STROKES ? " · 已满" : ""}`),
          statRow("取样点", picked ? `左 ${Math.round(picked.x * 100)}% · 上 ${Math.round(picked.y * 100)}%` : "还没定（Alt 点一下）"),
          statRow("偏移", cl.strokes.length ? `横移 ${off}` : "还没刷"),
          statRow("盖住", isIdentity(ws.clone) ? "全都不作用" : `约 ${cover}% 的像素`),
          statRow("输出尺寸", `${out.width} × ${out.height}`),
        );
      }

      const clampBrush = (pct) => Math.min(MAX_RADIUS, Math.max(MIN_RADIUS, pct / 100));

      function pull() {
        cl = ws.clone;
        const first = cl.strokes[0];
        sizeSlider.set(Math.round((first?.r ?? brush) * 100));
        brush = clampBrush(sizeSlider.input.value);
        featherSlider.set(Math.round((first?.feather ?? feather) * 100));
        feather = featherSlider.input.value / 100;
        softSlider.set(Math.round((first?.opacity ?? strokeOpacity) * 100));
        strokeOpacity = softSlider.input.value / 100;
        totalSlider.set(Math.round(cl.opacity));
        picked = first ? { x: first.sx, y: first.sy } : picked;
        syncInfo();
      }

      const onImage = () => {
        cursor = null;
        picked = null;
        pull();
        ws.render();
      };
      const onHistory = () => {
        pull();
        ws.render();
      };

      const off1 = ws.on("load", onImage);
      const off2 = ws.on("select", onImage);
      const off3 = ws.on("history", onHistory);

      pull();

      return {
        nodes: [
          group(
            "取样",
            hint("按住 Alt 在图上点一下定取样点，或者切到「定取样点」点一下。右键取消。"),
            modeSeg,
          ),
          group(
            "笔刷",
            field("粗细", sizeSlider.input, sizeSlider.out),
            field("软边", featherSlider.input, featherSlider.out),
            field("不透明度", softSlider.input, softSlider.out),
            hint("取样点定了之后一笔之内是固定的：弯着刷也还是同一块源区域平行着挪过来。"),
          ),
          group("总开关", field("整体强度", totalSlider.input, totalSlider.out), hint("归零就等于没刷，用来临时比一比。")),
          group("输出", fmtSeg, qualityField),
          group("结果", stats),
          group("带走", saveBtn, clearBtn, hint("旁边有一块干净的同材质表面时，图章比修补准得多；实在没有干净的地方再用修补。")),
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
          ws.canvas.removeEventListener("contextmenu", onContext);
          ws.canvas.style.cursor = "";
          ws.drawCustom = null;
          ws.render();
        },
      };
    },
  };
}
