// 分色调整：把颜色分成红橙黄绿青蓝紫品八段，每段单独调色相/饱和度/明度。
// 参数存在 ws.hsl 上（跟色相、曲线一样属于"工作区状态"），预览与导出都读它。
//
// 面板的交互参考相机软件里的 HSL 面板：上面一排段名，选中一段后下面三个滑杆
// 只管这一段。色带画的是"这张图里有哪些颜色"，点带子也能切段 —— 比记颜色名直观。

import { el } from "../../ui/dom.js";
import { BANDS, BAND_LABELS, DEFAULT, MAX_SHIFT, normalize, isIdentity, isBandActive, hslAdjust } from "../../core/hsl.js";
import { hslToRgb } from "../../core/hue.js";
import { field, group, chips, slider, formatSeg, primaryBtn, ghostBtn, statRow, hint } from "../controls.js";

const STRIP_W = 256;
const STRIP_H = 26;
const BAR_W = 256;
const BAR_H = 40;

// 每段在带子上的采样色（HSL 里的 h 取段中心、s 与 l 固定到一个"看得出颜色"的位置）
const SAMPLE = { red: [0, 0.78, 0.5], orange: [30, 0.85, 0.54], yellow: [58, 0.9, 0.55], green: [120, 0.62, 0.45], aqua: [180, 0.6, 0.46], blue: [240, 0.68, 0.52], purple: [285, 0.55, 0.5], magenta: [320, 0.7, 0.52] };

export function hslPanel(ws) {
  return {
    title: "分色调整",
    desc: "红、橙、黄、绿、青、蓝、紫、品八段分开调：只压橙的饱和、只把蓝提亮、只让绿偏黄 —— 人像肤色和蓝天各调各的。",
    build() {
      const opts = { format: "jpeg", quality: 0.92 };
      let band = "red"; // 当前正在调哪一段
      const info = el("div.stats");
      const strip = el("canvas.strip-pic");
      const bar = el("canvas.bar-pic");

      function entry(key) {
        return (ws.hsl ?? DEFAULT)[key] ?? { h: 0, s: 0, l: 0 };
      }

      // 色带：八段各自的取样色，当前段加一圈亮边
      function paintStrip() {
        strip.width = STRIP_W;
        strip.height = STRIP_H;
        strip.style.height = `${STRIP_H}px`;
        const ctx = strip.getContext("2d");
        const step = STRIP_W / BANDS.length;
        BANDS.forEach((key, i) => {
          const [h, s, l] = SAMPLE[key];
          // 取样色本身也按当前参数算一遍，带子上就能看出"这一段被我动了多少"
          const probe = Uint8ClampedArray.from([...hslToRgb(h, s, l), 255]);
          hslAdjust(probe, 1, 1, { ...DEFAULT, [key]: entry(key) });
          ctx.fillStyle = `rgb(${probe[0]} ${probe[1]} ${probe[2]})`;
          ctx.fillRect(Math.round(i * step), 0, Math.ceil(step) + 1, STRIP_H);
          if (key === band) {
            ctx.strokeStyle = "rgba(255,255,255,.92)";
            ctx.lineWidth = 2;
            ctx.strokeRect(Math.round(i * step) + 1, 1, Math.ceil(step) - 2, STRIP_H - 2);
          }
        });
      }

      // 当前段的横向滑杆示意：中间是原位，两边是往负/正方向能走多远
      function paintBar() {
        bar.width = BAR_W;
        bar.height = BAR_H;
        bar.style.height = `${BAR_H}px`;
        const ctx = bar.getContext("2d");
        const e = entry(band);
        ctx.fillStyle = "rgba(255,255,255,.06)";
        ctx.fillRect(0, 0, BAR_W, BAR_H);
        const mid = BAR_W / 2;
        ctx.strokeStyle = "rgba(255,255,255,.28)";
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(mid + 0.5, 0);
        ctx.lineTo(mid + 0.5, BAR_H);
        ctx.stroke();
        const bars = [
          ["h", e.h, "色相", "#7fb2ff"],
          ["s", e.s, "饱和", "#ff9d6e"],
          ["l", e.l, "明度", "#8fe0a8"],
        ];
        bars.forEach(([, v, , color], i) => {
          const y = 6 + i * 11;
          const w = (Math.abs(v) / 100) * (mid - 6);
          ctx.fillStyle = color;
          ctx.fillRect(v >= 0 ? mid : mid - w, y, Math.max(1, w), 7);
        });
      }

      const bandBox = chips(BAND_LABELS, band, (key) => {
        band = key;
        syncSliders();
        paintStrip();
        paintBar();
        syncInfo();
      });

      const hSlider = slider({
        min: -100, max: 100, step: 1, value: entry(band).h,
        format: (v) => (v === 0 ? "不挪" : `${(v / 100 * MAX_SHIFT).toFixed(0)}°`),
        onInput: (v) => { ws.hsl[band].h = v; apply(); },
      });
      const sSlider = slider({
        min: -100, max: 100, step: 1, value: entry(band).s,
        format: (v) => (v === 0 ? "不变" : `${v > 0 ? "+" : ""}${v}%`),
        onInput: (v) => { ws.hsl[band].s = v; apply(); },
      });
      const lSlider = slider({
        min: -100, max: 100, step: 1, value: entry(band).l,
        format: (v) => (v === 0 ? "不变" : `${v > 0 ? "+" : ""}${v}%`),
        onInput: (v) => { ws.hsl[band].l = v; apply(); },
      });

      function apply() {
        paintStrip();
        paintBar();
        ws.render();
        syncInfo();
      }

      function syncSliders() {
        const e = entry(band);
        hSlider.set(e.h);
        sSlider.set(e.s);
        lSlider.set(e.l);
      }

      function syncInfo() {
        if (!ws.doc) {
          info.replaceChildren(statRow("提示", "先选一张图片"));
          return;
        }
        const label = BAND_LABELS.find(([k]) => k === band)?.[1] ?? band;
        const e = entry(band);
        const parts = [];
        if (e.h) parts.push(`色相 ${(e.h / 100 * MAX_SHIFT).toFixed(0)}°`);
        if (e.s) parts.push(`饱和 ${e.s > 0 ? "+" : ""}${e.s}%`);
        if (e.l) parts.push(`明度 ${e.l > 0 ? "+" : ""}${e.l}%`);
        const touched = BANDS.filter((k) => isBandActive(ws.hsl, k));
        info.replaceChildren(
          statRow("正在调", label),
          statRow("这一段", parts.length ? parts.join(" · ") : "还没动"),
          statRow("动过的段", touched.length ? touched.map((k) => BAND_LABELS.find(([x]) => x === k)[1]).join("、") : "八段都还没动"),
          statRow("输出尺寸", ws.preview?.out ? `${ws.preview.out.width} × ${ws.preview.out.height}` : "—"),
        );
      }

      const quality = slider({
        min: 60, max: 95, value: Math.round(opts.quality * 100), format: (v) => `${v}%`,
        onInput: (v) => { opts.quality = v / 100; },
      });
      const qualityField = field("质量", quality.input, quality.out);
      const fmtSeg = formatSeg(["jpeg", "png", "webp"], opts.format, (f) => {
        opts.format = f;
        qualityField.hidden = f === "png";
      });
      qualityField.hidden = opts.format === "png";

      const resetBtn = ghostBtn("这一段归零", () => {
        ws.hsl[band] = { h: 0, s: 0, l: 0 };
        syncSliders();
        apply();
      });
      const resetAllBtn = ghostBtn("八段全归零", () => {
        for (const key of BANDS) ws.hsl[key] = { h: 0, s: 0, l: 0 };
        syncSliders();
        apply();
      });

      const exportBtn = primaryBtn("按分色导出", async () => {
        if (!ws.doc) return;
        if (isIdentity(ws.hsl)) {
          ws.toast("八段都没动，跟直接导出没区别", { type: "error", ttl: 4000 });
          return;
        }
        exportBtn.disabled = true;
        try {
          await ws.export({ ...opts, suffix: "hsl" });
        } finally {
          exportBtn.disabled = false;
        }
      });

      // 换图或撤销后重读：撤销会整体换掉 ws.hsl 对象，面板里不能缓存
      const onHistory = () => {
        syncSliders();
        paintStrip();
        paintBar();
        syncInfo();
      };
      const onImage = () => { paintStrip(); paintBar(); syncInfo(); };
      const off1 = ws.on("load", onImage);
      const off2 = ws.on("select", onImage);
      const off3 = ws.on("history", onHistory);
      const off4 = ws.on("preview", syncInfo);

      // 点色带切段：按 x 落在哪一段算
      strip.style.cursor = "pointer";
      strip.addEventListener("click", (ev) => {
        const rect = strip.getBoundingClientRect();
        const i = Math.min(BANDS.length - 1, Math.max(0, Math.floor(((ev.clientX - rect.left) / rect.width) * BANDS.length)));
        band = BANDS[i];
        bandBox.set(band);
        syncSliders();
        paintStrip();
        paintBar();
        syncInfo();
      });

      paintStrip();
      paintBar();
      syncInfo();

      return {
        nodes: [
          group("调哪一段", bandBox, strip, hint("点上面的色块或者点这根色带都能换段。带子上的颜色会跟着你的调整变，看到歪了就是调过头了。")),
          group("这一段", field("色相", hSlider.input, hSlider.out), field("饱和度", sSlider.input, sSlider.out), field("明度", lSlider.input, lSlider.out), bar, hint("色相满档只挪 30°，够把橙往红或往黄推一点，不至于变成另一种颜色。灰度像素不参与，免得中性灰被抖出彩点。")),
          group("输出格式", fmtSeg, qualityField),
          group("结果", info),
          group("带走", exportBtn, resetBtn, resetAllBtn, hint("分色跟色相、曲线一样是全局效果：预览按缩略图算，导出才按原尺寸重算一遍。")),
        ],
        dispose() { off1(); off2(); off3(); off4(); },
      };
    },
  };
}
