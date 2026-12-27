// 速度线：从中心往外放射的集中线。
// 走通用预览 —— 改的是像素值，但放射方向与「中心留多大」光看参数是看不出来的，
// 所以给小样画一张真实的线形图：在哪里、往哪散、中心多干净，一眼能看到。

import { el } from "../../ui/dom.js";
import {
  DEFAULT,
  MAX_AMOUNT,
  MAX_COUNT,
  MAX_INNER,
  MAX_WIDTH,
  MIN_COUNT,
  MIN_INNER,
  MIN_WIDTH,
  PRESETS,
  TONES,
  isIdentity,
  lineAt,
  normalize,
  presetOf,
} from "../../core/speedline.js";
import { field, group, chips, seg, slider, formatSeg, primaryBtn, ghostBtn, statRow, hint } from "../controls.js";

const SW = 248;
const SH = 116;

const fmtAmount = (v) => (v === 0 ? "不画" : `${v}%`);
const fmtCount = (v) => `${v} 条`;
const fmtInner = (v) => (v === 0 ? "不留空" : `${Math.round(v * 100)}%`);
const fmtWidth = (v) => `${(v / 100).toFixed(1)}°`;
const fmtRamp = (v) => `${Math.round(v * 100)}%`;

const ALL = [["off", "不画"], ...PRESETS.filter((p) => p.key !== "off").map((p) => [p.key, p.label])];

export function speedlinePanel(ws) {
  return {
    title: "速度线",
    desc: "从一点往外放射的集中线：漫画、海报里用来把视线赶到主体上。中心留白由「留空」控制。",
    build() {
      const opts = { format: "jpeg", quality: 0.92 };
      const pic = el("canvas.schem-pic", { width: SW, height: SH });
      const info = el("div.stats");

      const amount = slider({
        min: 0, max: MAX_AMOUNT, value: DEFAULT.amount, format: fmtAmount,
        onInput: (v) => { ws.speedline.amount = v; apply(); },
      });
      const count = slider({
        min: MIN_COUNT, max: MAX_COUNT, value: DEFAULT.count, format: fmtCount,
        onInput: (v) => { ws.speedline.count = v; apply(); },
      });
      const inner = slider({
        min: MIN_INNER, max: MAX_INNER, step: 0.02, value: DEFAULT.inner, format: fmtInner,
        onInput: (v) => { ws.speedline.inner = v; apply(); },
      });
      const width = slider({
        min: MIN_WIDTH, max: MAX_WIDTH, value: DEFAULT.width, format: fmtWidth,
        onInput: (v) => { ws.speedline.width = v; apply(); },
      });
      const ramp = slider({
        min: 2, max: 100, value: DEFAULT.ramp * 100, format: fmtRamp,
        onInput: (v) => { ws.speedline.ramp = v / 100; apply(); },
      });
      const seed = slider({
        min: 0, max: 99, value: DEFAULT.seed, format: (v) => `第 ${v + 1} 张`,
        onInput: (v) => { ws.speedline.seed = v; apply(); },
      });

      const toneBox = seg(TONES, DEFAULT.tone, (v) => {
        ws.speedline.tone = v;
        apply();
      });

      const presetBox = chips(ALL, "off", (key) => {
        if (key === "off") Object.assign(ws.speedline, DEFAULT);
        else Object.assign(ws.speedline, presetOf(key));
        apply();
      });

      const quality = slider({
        min: 30, max: 95, value: 92, format: (v) => `${v}%`,
        onInput: (v) => { opts.quality = v / 100; },
      });
      const qualityField = field("质量", quality.input, quality.out);
      const formatBox = formatSeg(["jpeg", "png", "webp"], "jpeg", (f) => {
        opts.format = f;
        qualityField.hidden = f === "png";
      });

      const exportBtn = primaryBtn("带速度线导出", async () => {
        if (isIdentity(ws.speedline)) {
          ws.toast("强度是 0，跟直接导出没区别");
          return;
        }
        await ws.export({ format: opts.format, quality: opts.quality, suffix: "speed" });
      });

      const resetBtn = ghostBtn("不画", () => {
        Object.assign(ws.speedline, DEFAULT);
        apply();
      });

      function apply() {
        syncSliders();
        ws.render();
        syncPresets();
        syncInfo();
        paint();
      }

      function syncSliders() {
        const o = normalize(ws.speedline);
        amount.set(o.amount);
        count.set(o.count);
        inner.set(o.inner);
        width.set(o.width);
        // ramp 在状态里是 0–1 的小数，滑杆是 2–100 的整数百分比，必须换算。
        // 直接 set(0.3) 会被浏览器夹到 min=2，读数永远停在 2、预设也对不上。
        ramp.set(Math.round(o.ramp * 100));
        seed.set(o.seed);
        toneBox.set(o.tone);
      }

      function syncPresets() {
        const o = normalize(ws.speedline);
        // ramp 滑杆的 step 是整数百分比，比对前先按同一精度取整，
        // 否则 0.3 与 30/100 这种浮点尾差会让预设永远点不亮。
        const keys = ["amount", "count", "inner", "width", "tone"];
        const hit = PRESETS.find((p) => {
          const n = normalize(p);
          return keys.every((k) => n[k] === o[k]) && Math.round(n.ramp * 100) === Math.round(o.ramp * 100);
        });
        presetBox.set(isIdentity(o) ? "off" : hit ? hit.key : "");
      }

      function syncInfo() {
        const o = normalize(ws.speedline);
        const doc = ws.doc;
        const toneLabel = TONES.find(([k]) => k === o.tone)?.[1] ?? "黑线";
        info.replaceChildren(
          statRow("状态", isIdentity(o) ? "未改动" : `${toneLabel} ${o.count} 条 · ${o.amount}%`),
          statRow("中心留空", isIdentity(o) ? "—" : `${Math.round(o.inner * 100)}% 半径内不画`),
          statRow("线宽", isIdentity(o) ? "—" : `${(o.width / 100).toFixed(1)}°（每 ${Math.round(100 / o.count)} 度一根）`),
          statRow("原图", doc ? `${doc.width} × ${doc.height}` : "还没有图"),
        );
      }

      /** 小样：按真实的角度分布画一遍，中心那块空出来。 */
      function paint() {
        const ctx = pic.getContext("2d");
        const o = normalize(ws.speedline);
        const g = ctx.createLinearGradient(0, 0, SW, SH);
        g.addColorStop(0, "#2a3244");
        g.addColorStop(1, "#141a26");
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, SW, SH);

        if (isIdentity(o)) {
          ctx.fillStyle = "#5b6478";
          ctx.font = "12px system-ui, sans-serif";
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          ctx.fillText("强度是 0，画面不动", SW / 2, SH / 2);
          return;
        }

        const cx = o.cx * SW;
        const cy = o.cy * SH;
        const span = Math.max(1e-6, Math.hypot(Math.max(cx, SW - cx), Math.max(cy, SH - cy)));
        const img = ctx.getImageData(0, 0, SW, SH);
        const d = img.data;
        const ink = o.tone === "light" ? 255 : 0;
        for (let y = 0; y < SH; y++) {
          const dy = y - cy;
          for (let x = 0; x < SW; x++) {
            const dx = x - cx;
            const r = Math.sqrt(dx * dx + dy * dy) / span;
            const m = lineAt(Math.atan2(dy, dx) + Math.PI, r, o);
            if (m < 0.004) continue;
            const a = m * (o.amount / MAX_AMOUNT);
            const i = (y * SW + x) * 4;
            for (let c = 0; c < 3; c++) d[i + c] += (ink - d[i + c]) * a;
          }
        }
        ctx.putImageData(img, 0, 0);
        // 中心点标一个十字，方便看清往外散开的位置。
        ctx.strokeStyle = "rgba(255,255,255,0.45)";
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(cx - 5, cy);
        ctx.lineTo(cx + 5, cy);
        ctx.moveTo(cx, cy - 5);
        ctx.lineTo(cx, cy + 5);
        ctx.stroke();
      }

      const nodes = [
        group("线形示意", pic),
        group("预设", presetBox),
        group(
          "形状",
          field("强度", amount.input, amount.out),
          field("线数", count.input, count.out),
          field("留空", inner.input, inner.out),
          field("线宽", width.input, width.out),
          field("起笔", ramp.input, ramp.out),
          field("换一张", seed.input, seed.out),
          hint("留空是中心那一块的半径：主体在那里，线一根都不进去。起笔是线从多远处才开始实起来，短则像刀切，长则像烟雾慢慢聚。"),
        ),
        group("颜色", toneBox),
        group("输出格式", formatBox, qualityField),
        group("结果", info),
        group(
          "带走",
          exportBtn,
          resetBtn,
          hint("线是按角度哈希算的，导出多少分辨率都是同一张；换「换一张」会整张重排。"),
        ),
      ];

      function onFs() {
        syncSliders();
        syncPresets();
        syncInfo();
        paint();
      }

      syncSliders();
      syncPresets();
      syncInfo();
      paint();
      const offLoad = ws.on("load", onFs);
      const offSelect = ws.on("select", onFs);
      const offHistory = ws.on("history", onFs);

      return {
        nodes,
        dispose() {
          offLoad();
          offSelect();
          offHistory();
        },
      };
    },
  };
}
