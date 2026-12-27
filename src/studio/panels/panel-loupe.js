import { DEFAULT, MAX_RADIUS, MAX_ZOOM, MIN_RADIUS, MIN_ZOOM, isIdentity, normalize, radiusOf, zoomOf } from "../../core/loupe.js";
import { encodeCanvas } from "../../core/encode.js";
import { formatBytes, stripExt, baseName } from "../../core/format.js";
import { el } from "../../ui/dom.js";
import { field, group, slider, formatSeg, primaryBtn, ghostBtn, hint, statRow } from "../controls.js";
import { currentCanvas, download } from "../workspace.js";

const PREVIEW_EDGE = 1400;
const EXT = { png: "png", jpeg: "jpg", webp: "webp" };

/**
 * 局部放大：圈一块圆形区域，把这块按倍数放大后铺回去，再加一圈描边。
 * 预览走 drawCustom —— 圈心要能在画布上拖，圈也得画在预览上面。
 */
export function loupePanel(ws) {
  return {
    title: "局部放大",
    desc: "圈一块圆形区域按倍数放大铺回去，带描边与投影。电商细节图、教程截图常用。在画布上拖能挪圈心。",

    build() {
      // 撤销会把 ws.loupe 整个换掉，缓存成常量就一直在改旧对象
      let lp = ws.loupe;
      const opts = { format: "jpeg", quality: 0.92 };

      const stats = el("div.stats");

      const amount = slider({
        min: 0,
        max: 100,
        step: 1,
        value: lp.amount,
        format: (v) => (v === 0 ? "不动" : `${v}%`),
        onInput: (v) => {
          lp.amount = v;
          markCustom();
        },
      });

      const radius = slider({
        min: Math.round(MIN_RADIUS * 100),
        max: Math.round(MAX_RADIUS * 100),
        step: 1,
        value: Math.round(lp.radius * 100),
        format: (v) => `${v}%`,
        onInput: (v) => {
          lp.radius = v / 100;
          markCustom();
        },
      });

      const zoom = slider({
        min: (MIN_ZOOM * 10) | 0,
        max: MAX_ZOOM * 10,
        step: 1,
        value: Math.round(lp.zoom * 10),
        format: (v) => {
          const z = zoomOf(v / 10);
          return z <= 1.05 ? `1 倍（跟原图一样）` : `${z.toFixed(1)} 倍`;
        },
        onInput: (v) => {
          lp.zoom = v / 10;
          markCustom();
        },
      });

      const edge = slider({
        min: 0,
        max: 100,
        step: 1,
        value: lp.edge,
        format: (v) => (v === 0 ? "硬边" : v >= 85 ? `很软 ${v}` : `${v}`),
        onInput: (v) => {
          lp.edge = v;
          markCustom();
        },
      });

      const ring = slider({
        min: 0,
        max: 100,
        step: 1,
        value: lp.ring,
        format: (v) => (v === 0 ? "不描边" : `${v}%`),
        onInput: (v) => {
          lp.ring = v;
          markCustom();
        },
      });

      const shadow = slider({
        min: 0,
        max: 100,
        step: 1,
        value: lp.shadow,
        format: (v) => (v === 0 ? "不压暗" : `${v}%`),
        onInput: (v) => {
          lp.shadow = v;
          markCustom();
        },
      });

      const ringColor = el("input.color-input", {
        type: "color",
        value: lp.ringColor,
        oninput: () => {
          lp.ringColor = ringColor.value;
          markCustom();
        },
      });

      const quality = slider({
        min: 60,
        max: 95,
        step: 1,
        value: Math.round(opts.quality * 100),
        format: (v) => `${v}%`,
        onInput: (v) => {
          opts.quality = v / 100;
        },
      });
      const qualityField = field("质量", quality.input, quality.out);

      const formatBox = formatSeg(["jpeg", "png", "webp"], opts.format, (f) => {
        opts.format = f;
        qualityField.hidden = f === "png";
      });
      qualityField.hidden = opts.format === "png";

      const posBtn = ghostBtn("圈心回到正中", () => {
        lp.cx = 0.5;
        lp.cy = 0.5;
        markCustom();
      });

      function syncSliders() {
        amount.set(lp.amount);
        radius.set(Math.round(lp.radius * 100));
        zoom.set(Math.round(lp.zoom * 10));
        edge.set(lp.edge);
        ring.set(lp.ring);
        shadow.set(lp.shadow);
        ringColor.value = lp.ringColor;
      }

      function markCustom() {
        syncInfo();
        ws.render();
      }

      function syncInfo() {
        if (!ws.doc) {
          stats.replaceChildren(statRow("提示", "先选一张图片"));
          return;
        }
        const out = ws.preview?.out ?? { width: 0, height: 0 };
        const o = normalize(lp);
        const short = Math.min(out.width, out.height);
        const r = radiusOf(o.radius, out.width, out.height);
        const spanPct = out.width ? Math.round(((r * 2) / out.width) * 100) : 0;
        stats.replaceChildren(
          statRow("强度", o.amount < 1 ? "没开" : `${Math.round(o.amount)}%`),
          statRow("圈心", `左 ${Math.round(o.cx * 100)}% · 上 ${Math.round(o.cy * 100)}%`),
          statRow("圈半径", short ? `${Math.round(r)} 像素（占短边 ${Math.round(o.radius * 100)}%）` : "还没有图"),
          statRow("放大倍数", `${zoomOf(o.zoom).toFixed(1)} 倍`),
          statRow("圈宽", out.width ? `约画宽的 ${spanPct}%` : "还没有图"),
          statRow("输出尺寸", `${out.width} × ${out.height}`),
        );
      }

      ws.drawCustom = () => {
        if (!ws.doc) return;
        const src = currentCanvas(ws, PREVIEW_EDGE);
        if (!src) return;

        const boxW = Math.max(80, ws.stage.clientWidth - 40);
        const boxH = Math.max(80, ws.stage.clientHeight - 40);
        const k = Math.min(1, boxW / src.width, boxH / src.height);
        const c = ws.canvas;
        c.width = Math.max(1, Math.round(src.width * k));
        c.height = Math.max(1, Math.round(src.height * k));
        c.style.width = `${c.width}px`;
        c.style.height = `${c.height}px`;

        const ctx = c.getContext("2d");
        ctx.clearRect(0, 0, c.width, c.height);
        ctx.imageSmoothingQuality = "high";
        ctx.drawImage(src, 0, 0, c.width, c.height);

        paintShape(ctx, c.width, c.height);
        ws.preview = { width: c.width, height: c.height, out: { width: src.width, height: src.height }, scale: k };
      };

      // 圈：实线是放大区的边界（core 就是从这儿开始铺放大图），虚线圈是羽化带
      function paintShape(ctx, w, h) {
        const short = Math.min(w, h) || 1;
        const cx = lp.cx * w;
        const cy = lp.cy * h;
        const rp = Math.max(4, lp.radius * short);

        ctx.save();
        ctx.lineWidth = 1.4;
        ctx.strokeStyle = "rgba(255,255,255,.6)";
        ctx.beginPath();
        ctx.arc(cx, cy, rp, 0, Math.PI * 2);
        ctx.stroke();

        if (lp.edge > 1) {
          ctx.setLineDash([5, 5]);
          ctx.strokeStyle = "rgba(255,255,255,.34)";
          ctx.beginPath();
          ctx.arc(cx, cy, Math.max(4, rp * (1 - lp.edge / 100)), 0, Math.PI * 2);
          ctx.stroke();
          ctx.setLineDash([]);
        }

        // 圈心十字
        ctx.strokeStyle = "rgba(0,0,0,.55)";
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(cx - 9, cy);
        ctx.lineTo(cx + 9, cy);
        ctx.moveTo(cx, cy - 9);
        ctx.lineTo(cx, cy + 9);
        ctx.stroke();
        ctx.strokeStyle = "rgba(255,255,255,.95)";
        ctx.lineWidth = 1.4;
        ctx.stroke();
        ctx.restore();
      }

      const setFrom = (ev) => {
        const rect = ws.canvas.getBoundingClientRect();
        if (!rect.width || !rect.height) return;
        lp.cx = Math.min(1, Math.max(0, (ev.clientX - rect.left) / rect.width));
        lp.cy = Math.min(1, Math.max(0, (ev.clientY - rect.top) / rect.height));
        if (lp.amount < 1) turnOn();
        markCustom();
      };

      // 拖了圈心却没开强度，多数人是想看效果：自动给个中档，省得拖完发现没反应
      function turnOn() {
        lp.amount = 100;
        amount.set(lp.amount);
      }

      let dragging = false;
      const onDown = (ev) => {
        if (!ws.doc) return;
        dragging = true;
        try {
          ws.canvas.setPointerCapture(ev.pointerId);
        } catch {
          /* 合成事件没有可捕获的指针，忽略 */
        }
        setFrom(ev);
      };
      const onMove = (ev) => {
        if (!dragging) return;
        setFrom(ev);
      };
      const onUp = () => {
        dragging = false;
      };

      const saveBtn = primaryBtn("按局部放大导出", async () => {
        if (!ws.doc) return;
        if (isIdentity(lp)) {
          ws.toast("强度是 0，一点都没放大，跟直接导出没区别", { type: "error", ttl: 4000 });
          return;
        }
        saveBtn.disabled = true;
        ws.status.show("正在渲染…");
        try {
          const src = currentCanvas(ws);
          const blob = await encodeCanvas(src, { format: opts.format, quality: opts.quality });
          const base = stripExt(baseName(ws.doc.file?.name || "image")) || "image";
          download(blob, `${base}-loupe.${EXT[opts.format] || "jpg"}`);
          ws.status.done(`已导出 ${src.width} × ${src.height} · ${formatBytes(blob.size)}`);
        } catch (err) {
          ws.toast(`导出失败：${err.message}`, { type: "error" });
          ws.status.error("导出失败");
        } finally {
          saveBtn.disabled = false;
        }
      });

      const resetBtn = ghostBtn("全清", () => {
        Object.assign(lp, DEFAULT);
        syncSliders();
        markCustom();
      });

      function refresh() {
        syncSliders();
        syncInfo();
        ws.render();
      }

      const onImage = () => refresh();
      const onHistory = () => {
        lp = ws.loupe;
        refresh();
      };
      const off1 = ws.on("load", onImage);
      const off2 = ws.on("select", onImage);
      const off3 = ws.on("history", onHistory);
      ws.canvas.addEventListener("pointerdown", onDown);
      ws.canvas.addEventListener("pointermove", onMove);
      ws.canvas.addEventListener("pointerup", onUp);
      ws.canvas.addEventListener("pointercancel", onUp);
      refresh();

      return {
        nodes: [
          group("圈", field("强度", amount.input, amount.out), posBtn, hint("在画布上直接拖圈心；强度是 0 时拖一下会自动打开。")),
          group(
            "放大",
            field("半径", radius.input, radius.out),
            field("倍数", zoom.input, zoom.out),
            field("边缘羽化", edge.input, edge.out),
            hint("半径按短边折算，横图竖图都是同一个圆；倍数 1 倍等于没放大。"),
          ),
          group(
            "描边与投影",
            field("描边", ring.input, ring.out),
            field("圈色", ringColor),
            field("投影", shadow.input, shadow.out),
            hint("投影只压圈外一圈，不压圈心 —— 圈心要留着看清细节。"),
          ),
          group("输出", formatBox, qualityField),
          group("结果", stats),
          group("带走", saveBtn, resetBtn),
        ],
        dispose() {
          off1();
          off2();
          off3();
          ws.canvas.removeEventListener("pointerdown", onDown);
          ws.canvas.removeEventListener("pointermove", onMove);
          ws.canvas.removeEventListener("pointerup", onUp);
          ws.canvas.removeEventListener("pointercancel", onUp);
          ws.drawCustom = null;
          ws.render();
        },
      };
    },
  };
}
