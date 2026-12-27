import { DEFAULT, PRESETS, isIdentity, normalize, presetOf } from "../../core/radialfilter.js";
import { encodeCanvas } from "../../core/encode.js";
import { formatBytes, stripExt, baseName } from "../../core/format.js";
import { el } from "../../ui/dom.js";
import { field, group, chips, slider, formatSeg, primaryBtn, ghostBtn, hint, statRow } from "../controls.js";
import { currentCanvas, download } from "../workspace.js";

const PREVIEW_EDGE = 1400;
const EXT = { png: "png", jpeg: "jpg", webp: "webp" };

const signed = (v, unit = "") => (v === 0 ? "0" : `${v > 0 ? "+" : ""}${v}${unit}`);

/**
 * 径向滤镜：圈一块椭圆只改这块（或只改这块外面）。预览走 drawCustom ——
 * 除了看效果，还要在画布上把那个圈拖到该去的地方，所以圈必须画在预览上面。
 */
export function radialfilterPanel(ws) {
  return {
    title: "径向滤镜",
    desc: "圈一块椭圆，只在这块里改曝光、对比、饱和与冷暖；勾上「改圈外」就成了压暗四周。在画布上拖能挪圈心。",

    build() {
      // 撤销会把 ws.radialfilter 整个换掉，缓存成常量就一直在改旧对象
      let rf = ws.radialfilter;
      const opts = { format: "jpeg", quality: 0.92 };

      const stats = el("div.stats");

      const amount = slider({
        min: 0,
        max: 100,
        step: 1,
        value: rf.amount,
        format: (v) => (v === 0 ? "不动" : `${v}%`),
        onInput: (v) => {
          rf.amount = v;
          markCustom();
        },
      });

      const rx = slider({
        min: 4,
        max: 120,
        step: 1,
        value: Math.round(rf.rx * 100),
        format: (v) => `${v}%`,
        onInput: (v) => {
          rf.rx = v / 100;
          markCustom();
        },
      });

      const ry = slider({
        min: 4,
        max: 120,
        step: 1,
        value: Math.round(rf.ry * 100),
        format: (v) => `${v}%`,
        onInput: (v) => {
          rf.ry = v / 100;
          markCustom();
        },
      });

      const angle = slider({
        min: 0,
        max: 179,
        step: 1,
        value: rf.angle,
        format: (v) => `${v}°`,
        onInput: (v) => {
          rf.angle = v;
          markCustom();
        },
      });

      const feather = slider({
        min: 0,
        max: 100,
        step: 1,
        value: rf.feather,
        format: (v) => (v === 0 ? "硬边" : v >= 85 ? `很软 ${v}` : `${v}`),
        onInput: (v) => {
          rf.feather = v;
          markCustom();
        },
      });

      const sideBox = chips(
        [
          [0, "圈里"],
          [1, "圈外"],
        ],
        rf.invert,
        (v) => {
          rf.invert = v;
          markCustom();
        },
      );

      const exposure = slider({
        min: -100,
        max: 100,
        step: 1,
        value: rf.exposure,
        format: (v) => (v === 0 ? "不改" : `曝光 ${signed(v)}`),
        onInput: (v) => {
          rf.exposure = v;
          markCustom();
        },
      });

      const contrast = slider({
        min: -100,
        max: 100,
        step: 1,
        value: rf.contrast,
        format: (v) => (v === 0 ? "不改" : `对比 ${signed(v)}`),
        onInput: (v) => {
          rf.contrast = v;
          markCustom();
        },
      });

      const saturation = slider({
        min: -100,
        max: 100,
        step: 1,
        value: rf.saturation,
        format: (v) => (v === 0 ? "不改" : `饱和 ${signed(v)}`),
        onInput: (v) => {
          rf.saturation = v;
          markCustom();
        },
      });

      const warmth = slider({
        min: -100,
        max: 100,
        step: 1,
        value: rf.warmth,
        format: (v) => (v === 0 ? "不改" : v > 0 ? `暖 ${v}` : `冷 ${-v}`),
        onInput: (v) => {
          rf.warmth = v;
          markCustom();
        },
      });

      const presetBox = chips(
        PRESETS.map((p) => [p.key, p.label]),
        matchPreset(),
        (key) => {
          const p = presetOf(key);
          if (!p) return;
          Object.assign(rf, p);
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

      const posBtn = ghostBtn("圈心回到正中", () => {
        rf.x = 0.5;
        rf.y = 0.5;
        markCustom();
      });

      function matchPreset() {
        const hit = PRESETS.find(
          (p) =>
            Math.abs(p.amount - rf.amount) < 0.5 &&
            Math.abs(p.x - rf.x) < 0.005 &&
            Math.abs(p.y - rf.y) < 0.005 &&
            Math.abs(p.rx - rf.rx) < 0.006 &&
            Math.abs(p.ry - rf.ry) < 0.006 &&
            Math.abs(p.invert - rf.invert) < 0.5 &&
            Math.abs(p.feather - rf.feather) < 0.5 &&
            Math.abs(p.exposure - rf.exposure) < 0.5 &&
            Math.abs(p.contrast - rf.contrast) < 0.5 &&
            Math.abs(p.saturation - rf.saturation) < 0.5 &&
            Math.abs(p.warmth - rf.warmth) < 0.5,
        );
        return hit ? hit.key : null;
      }

      function syncSliders() {
        amount.set(rf.amount);
        rx.set(Math.round(rf.rx * 100));
        ry.set(Math.round(rf.ry * 100));
        angle.set(rf.angle);
        feather.set(rf.feather);
        sideBox.set(rf.invert);
        exposure.set(rf.exposure);
        contrast.set(rf.contrast);
        saturation.set(rf.saturation);
        warmth.set(rf.warmth);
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
        const o = normalize(rf);
        // 圈在画面上占多宽：横半径 × 短边 × 2 ÷ 画宽
        const short = Math.min(out.width, out.height);
        const spanPct = out.width ? Math.round(((o.rx * short * 2) / out.width) * 100) : 0;
        stats.replaceChildren(
          statRow("强度", o.amount < 1 ? "没开" : `${Math.round(o.amount)}%`),
          statRow("圈心", `左 ${Math.round(o.x * 100)}% · 上 ${Math.round(o.y * 100)}%`),
          statRow("圈大小", `${Math.round(o.rx * 100)}% × ${Math.round(o.ry * 100)}%（占短边）`),
          statRow("作用范围", o.invert === 1 ? "圈外" : "圈里"),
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

      // 圈：实线是椭圆本身（满强度到这儿结束），虚线是羽化的外沿。半径按短边折算，跟 core 一致
      function paintShape(ctx, w, h) {
        const short = Math.min(w, h) || 1;
        const cx = rf.x * w;
        const cy = rf.y * h;
        const rad = (rf.angle * Math.PI) / 180;
        const rxp = Math.max(4, rf.rx * short);
        const ryp = Math.max(4, rf.ry * short);

        ctx.save();
        ctx.lineWidth = 1.4;
        ctx.strokeStyle = "rgba(255,255,255,.55)";
        ctx.beginPath();
        ctx.ellipse(cx, cy, rxp, ryp, rad, 0, Math.PI * 2);
        ctx.stroke();

        if (rf.feather > 1) {
          ctx.setLineDash([5, 5]);
          ctx.strokeStyle = "rgba(255,255,255,.34)";
          ctx.beginPath();
          ctx.ellipse(cx, cy, rxp / Math.max(0.01, 1 - rf.feather / 100), ryp / Math.max(0.01, 1 - rf.feather / 100), rad, 0, Math.PI * 2);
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
        rf.x = Math.min(1, Math.max(0, (ev.clientX - rect.left) / rect.width));
        rf.y = Math.min(1, Math.max(0, (ev.clientY - rect.top) / rect.height));
        if (rf.amount < 1) turnOn();
        markCustom();
      };

      // 拖了圈心却没开强度，多数人是想看效果：自动给个中档，省得拖完发现没反应
      function turnOn() {
        rf.amount = 65;
        amount.set(rf.amount);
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

      const saveBtn = primaryBtn("按径向滤镜导出", async () => {
        if (!ws.doc) return;
        if (isIdentity(rf)) {
          ws.toast("强度是 0，一点都没改，跟直接导出没区别", { type: "error", ttl: 4000 });
          return;
        }
        saveBtn.disabled = true;
        ws.status.show("正在渲染…");
        try {
          const src = currentCanvas(ws);
          const blob = await encodeCanvas(src, { format: opts.format, quality: opts.quality });
          const base = stripExt(baseName(ws.doc.file?.name || "image")) || "image";
          download(blob, `${base}-radialfilter.${EXT[opts.format] || "jpg"}`);
          ws.status.done(`已导出 ${src.width} × ${src.height} · ${formatBytes(blob.size)}`);
        } catch (err) {
          ws.toast(`导出失败：${err.message}`, { type: "error" });
          ws.status.error("导出失败");
        } finally {
          saveBtn.disabled = false;
        }
      });

      const resetBtn = ghostBtn("全清", () => {
        Object.assign(rf, DEFAULT);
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
        rf = ws.radialfilter;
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
          group("圈", presetBox, field("强度", amount.input, amount.out), sideBox, posBtn),
          group(
            "形状",
            field("横半径", rx.input, rx.out),
            field("竖半径", ry.input, ry.out),
            field("旋转", angle.input, angle.out),
            field("羽化", feather.input, feather.out),
            hint("半径按短边折算，所以同一组参数在横图竖图上都是同一个圈；羽化是从边缘往里算的。"),
          ),
          group(
            "圈里改什么",
            field("曝光", exposure.input, exposure.out),
            field("对比", contrast.input, contrast.out),
            field("饱和", saturation.input, saturation.out),
            field("冷暖", warmth.input, warmth.out),
            hint("冷暖只推红蓝两端，绿不动 —— 绿一动整片会发黄绿，像蒙了脏玻璃。"),
          ),
          group("输出", formatBox, qualityField),
          group("结果", stats),
          group("带走", saveBtn, resetBtn, hint("在画布上直接拖圈心；勾「圈外」就是压暗四周那种暗角。")),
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
