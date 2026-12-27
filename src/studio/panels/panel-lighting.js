import {
  DEFAULT,
  PRESETS,
  entryOf,
  isIdentity,
  presetOf,
} from "../../core/lighting.js";
import { encodeCanvas } from "../../core/encode.js";
import { formatBytes, stripExt, baseName } from "../../core/format.js";
import { el } from "../../ui/dom.js";
import { field, group, chips, slider, formatSeg, primaryBtn, ghostBtn, hint, statRow } from "../controls.js";
import { currentCanvas, download } from "../workspace.js";

const PREVIEW_EDGE = 1400;
const EXT = { png: "png", jpeg: "jpg", webp: "webp" };

/**
 * 打光：在画面里摆一盏灯。预览走 drawCustom —— 输出尺寸不变，但要在画布上直接拖光源位置，
 * 而且灯的位置是归一化坐标，得按预览尺寸换算成像素再画指示圈。
 */
export function lightingPanel(ws) {
  return {
    title: "打光",
    desc: "给画面摆一盏灯：离灯近的亮起来、背过去的一侧压暗，还能顺着边缘加一道轮廓光。在画布上拖就能挪灯。",

    build() {
      // 撤销会把 ws.lighting 整个换掉，缓存成常量就一直在改旧对象
      let lighting = ws.lighting;
      const opts = { format: "jpeg", quality: 0.92 };

      const stats = el("div.stats");

      const amount = slider({
        min: 0,
        max: 100,
        step: 1,
        value: lighting.amount,
        format: (v) => (v === 0 ? "不打光" : `${v}%`),
        onInput: (v) => {
          lighting.amount = v;
          markCustom();
        },
      });

      const reach = slider({
        min: 10,
        max: 200,
        step: 1,
        value: lighting.reach,
        format: (v) => `${v}%`,
        onInput: (v) => {
          lighting.reach = v;
          markCustom();
        },
      });

      const softness = slider({
        min: 0,
        max: 100,
        step: 1,
        value: lighting.softness,
        format: (v) => (v >= 80 ? `很柔 ${v}` : v <= 20 ? `很硬 ${v}` : `柔 ${v}`),
        onInput: (v) => {
          lighting.softness = v;
          markCustom();
        },
      });

      const warm = slider({
        min: -100,
        max: 100,
        step: 1,
        value: lighting.warm,
        format: (v) => (v === 0 ? "中性" : v > 0 ? `暖 ${v}` : `冷 ${-v}`),
        onInput: (v) => {
          lighting.warm = v;
          markCustom();
        },
      });

      const rim = slider({
        min: 0,
        max: 100,
        step: 1,
        value: lighting.rim,
        format: (v) => (v === 0 ? "不勾边" : `${v}%`),
        onInput: (v) => {
          lighting.rim = v;
          markCustom();
        },
      });

      const shade = slider({
        min: 0,
        max: 100,
        step: 1,
        value: lighting.shade,
        format: (v) => (v === 0 ? "不压暗" : `${v}%`),
        onInput: (v) => {
          lighting.shade = v;
          markCustom();
        },
      });

      const presetBox = chips(
        PRESETS.map((p) => [p.key, p.label]),
        matchPreset(),
        (key) => {
          const p = presetOf(key);
          if (!p) return;
          Object.assign(lighting, p);
          syncSliders();
          presetBox.set(key);
          syncInfo();
          ws.render();
        },
      );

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

      function matchPreset() {
        const hit = PRESETS.find(
          (p) =>
            Math.abs(p.amount - lighting.amount) < 0.5 &&
            Math.abs(p.x - lighting.x) < 0.005 &&
            Math.abs(p.y - lighting.y) < 0.005 &&
            Math.abs(p.reach - lighting.reach) < 0.5 &&
            Math.abs(p.softness - lighting.softness) < 0.5 &&
            Math.abs(p.warm - lighting.warm) < 0.5 &&
            Math.abs(p.rim - lighting.rim) < 0.5 &&
            Math.abs(p.shade - lighting.shade) < 0.5,
        );
        return hit ? hit.key : null;
      }

      function syncSliders() {
        amount.set(lighting.amount);
        reach.set(lighting.reach);
        softness.set(lighting.softness);
        warm.set(lighting.warm);
        rim.set(lighting.rim);
        shade.set(lighting.shade);
      }

      function markCustom() {
        presetBox.set(matchPreset());
        syncInfo();
        ws.render();
      }

      function syncInfo() {
        if (!ws.doc) {
          stats.replaceChildren(statRow("提示", "先选一张图片"));
          return;
        }
        const out = ws.preview?.out ?? { width: 0, height: 0 };
        const e = entryOf(lighting);
        stats.replaceChildren(
          statRow("灯光", e.amount < 1 ? "没开" : `${Math.round(e.amount)}%`),
          statRow("灯位", `左 ${Math.round(e.x * 100)}% · 上 ${Math.round(e.y * 100)}%`),
          statRow("半径", `${Math.round(e.reach)}% · ${e.softness >= 60 ? "柔" : e.softness <= 25 ? "硬" : "中"}`),
          statRow("色温", e.warm === 0 ? "中性" : e.warm > 0 ? `暖 ${Math.round(e.warm)}` : `冷 ${Math.round(-e.warm)}`),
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

        paintLight(ctx, c.width, c.height);
        ws.preview = { width: c.width, height: c.height, out: { width: src.width, height: src.height }, scale: k };
      };

      // 灯位指示：一个虚线圈（圈=影响半径）+ 十字 + 中心点。半径按短边折算，跟 core 里一致
      function paintLight(ctx, w, h) {
        const cx = lighting.x * w;
        const cy = lighting.y * h;
        const r = Math.max(6, (lighting.reach / 100) * Math.hypot(w, h) * 0.5);
        ctx.save();
        ctx.lineWidth = 1.5;
        ctx.setLineDash([5, 5]);
        ctx.strokeStyle = "rgba(255,226,148,.72)";
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.strokeStyle = "rgba(0,0,0,.55)";
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(cx - 9, cy);
        ctx.lineTo(cx + 9, cy);
        ctx.moveTo(cx, cy - 9);
        ctx.lineTo(cx, cy + 9);
        ctx.stroke();
        ctx.strokeStyle = "rgba(255,226,148,.95)";
        ctx.lineWidth = 1.5;
        ctx.stroke();
        ctx.fillStyle = "rgba(255,226,148,.95)";
        ctx.beginPath();
        ctx.arc(cx, cy, 3.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      // 在画布上拖灯位
      const setFrom = (ev) => {
        const rect = ws.canvas.getBoundingClientRect();
        if (!rect.width || !rect.height) return;
        lighting.x = Math.min(1, Math.max(0, (ev.clientX - rect.left) / rect.width));
        lighting.y = Math.min(1, Math.max(0, (ev.clientY - rect.top) / rect.height));
        if (lighting.amount < 1) turnOn();
        markCustom();
      };

      // 拖一下灯位却没开灯，多数人是想开灯：自动给个中档亮度，省得拖完发现没反应
      function turnOn() {
        lighting.amount = 55;
        amount.set(lighting.amount);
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

      const saveBtn = primaryBtn("按打光导出", async () => {
        if (!ws.doc) return;
        if (isIdentity(lighting)) {
          ws.toast("亮度是 0，等于没开灯，跟直接导出没区别", { type: "error", ttl: 4000 });
          return;
        }
        saveBtn.disabled = true;
        ws.status.show("正在打光…");
        try {
          const src = currentCanvas(ws);
          const blob = await encodeCanvas(src, { format: opts.format, quality: opts.quality });
          const base = stripExt(baseName(ws.doc.file?.name || "image")) || "image";
          download(blob, `${base}-lighting.${EXT[opts.format] || "jpg"}`);
          ws.status.done(`已导出 ${src.width} × ${src.height} · ${formatBytes(blob.size)}`);
        } catch (err) {
          ws.toast(`导出失败：${err.message}`, { type: "error" });
          ws.status.error("导出失败");
        } finally {
          saveBtn.disabled = false;
        }
      });

      const resetBtn = ghostBtn("不打光", () => {
        Object.assign(lighting, DEFAULT);
        syncSliders();
        markCustom();
      });

      function refresh() {
        syncSliders();
        presetBox.set(matchPreset());
        syncInfo();
        ws.render();
      }

      const onImage = () => refresh();
      const onHistory = () => {
        lighting = ws.lighting;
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
          group("灯", presetBox, field("亮度", amount.input, amount.out)),
          group(
            "形状",
            field("影响半径", reach.input, reach.out),
            field("软硬", softness.input, softness.out),
          ),
          group(
            "质感",
            field("色温", warm.input, warm.out),
            field("轮廓光", rim.input, rim.out),
            field("压暗背光", shade.input, shade.out),
            hint("轮廓光顺着明暗交界加一道亮边，逆光人像常用；压暗背光给的是背过去那一侧的落影。"),
          ),
          group("输出", formatBox, qualityField),
          group("结果", stats),
          group("带走", saveBtn, resetBtn, hint("在画布上直接拖那盏灯：虚线圈是它的影响半径。")),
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
