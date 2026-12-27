// 白平衡：三通道增益，把偏色拉回来。
// 参数直接读改 ws.wb（跟调色一样），预览与导出走同一条管线。
//
// 为什么不让人拖三根滑杆猜：只有极少数人能从偏色反推出增益。
// 所以主路径是"在画面上点一块本该是白/灰的地方"和三个自动取白点，
// 滑杆只用来微调已经对得差不多的结果。

import { el } from "../../ui/dom.js";
import { ctx2d } from "../../core/encode.js";
import {
  DEFAULT,
  MAX_GAIN,
  MIN_GAIN,
  PRESETS,
  autoGains,
  gainsFromNeutral,
  isIdentity,
  normalize,
  presetOf,
} from "../../core/whitebalance.js";
import { rgbToHex } from "../../core/replace.js";
import { currentCanvas } from "../workspace.js";
import { field, group, primaryBtn, ghostBtn, statRow, hint, chips, formatSeg, slider } from "../controls.js";

const SAMPLE_EDGE = 640; // 自动取白点的采样边长：太小取不准高光，太大每次拖滑杆都要重算

export function whiteBalancePanel(ws) {
  return {
    title: "白平衡",
    desc: "画面整体发黄或发蓝时用它拉回来。最省事的做法：在图上点一块本该是白或灰的地方，剩下的交给它算。",
    build() {
      // 不能缓存成常量：撤销会把 ws.wb 换成快照里的新对象，缓存住就一直在改旧对象
      let wb = ws.wb;
      let picking = false;
      const stats = el("div.stats");

      const gainSlider = (key) => slider({
        min: MIN_GAIN * 100, max: MAX_GAIN * 100, step: 1, value: Math.round(wb[key] * 100),
        format: (v) => `${v}%`,
        onInput: (v) => { wb[key] = v / 100; markCustom(); },
      });
      const rSlider = gainSlider("r");
      const gSlider = gainSlider("g");
      const bSlider = gainSlider("b");

      let fmt = "jpeg";
      const formatBox = formatSeg(["jpeg", "png", "webp"], fmt, (f) => {
        fmt = f;
        qualityField.hidden = f === "png";
      });
      let quality = 0.92;
      const qualitySlider = slider({
        min: 60, max: 95, step: 1, value: 92,
        format: (v) => `${v}%`,
        onInput: (v) => { quality = v / 100; },
      });
      const qualityField = field("质量", qualitySlider.input, qualitySlider.out);
      qualityField.hidden = false;

      const presetBox = chips(PRESETS.map((p) => [p.key, p.label]), "none", (key) => {
        const p = presetOf(key);
        wb.r = p.r; wb.g = p.g; wb.b = p.b;
        syncSliders();
        markCustom();
      });

      /** 取白点时先把白平衡本身关掉：不关的话拿到的是"已经被纠正过"的颜色，越点越偏。 */
      function sampleData() {
        const saved = ws.wb;
        ws.wb = { ...DEFAULT };
        try {
          const canvas = currentCanvas(ws, SAMPLE_EDGE);
          const img = ctx2d(canvas).getImageData(0, 0, canvas.width, canvas.height);
          return { data: img.data, width: canvas.width, height: canvas.height };
        } finally {
          ws.wb = saved;
        }
      }

      function syncSliders() {
        rSlider.set(Math.round(wb.r * 100));
        gSlider.set(Math.round(wb.g * 100));
        bSlider.set(Math.round(wb.b * 100));
      }

      function syncInfo() {
        if (!ws.doc) {
          stats.replaceChildren(statRow("提示", "先选一张图片"));
          return;
        }
        const o = normalize(wb);
        const out = ws.preview?.out ?? { width: 0, height: 0 };
        stats.replaceChildren(
          statRow("红增益", `${Math.round(o.r * 100)}%`),
          statRow("绿增益", `${Math.round(o.g * 100)}%`),
          statRow("蓝增益", `${Math.round(o.b * 100)}%`),
          statRow("输出尺寸", isIdentity(o) ? "跟原图一样" : `${out.width} × ${out.height}`),
        );
      }

      function markCustom() {
        presetBox.set(matchPreset());
        syncInfo();
        ws.render();
      }

      function matchPreset() {
        const o = normalize(wb);
        const hit = PRESETS.find((p) => Math.abs(p.r - o.r) < 0.005 && Math.abs(p.g - o.g) < 0.005 && Math.abs(p.b - o.b) < 0.005);
        return hit ? hit.key : null;
      }

      /** 从一颗像素算增益；点歪了（点到死黑或高饱和物体）就给个提示，不要静默改成怪颜色。 */
      function applySample(rgb, label) {
        const gains = gainsFromNeutral(rgb);
        const hex = rgbToHex(rgb).toUpperCase();
        if (isIdentity(gains)) {
          ws.toast(`${label}取到 ${hex}，暗到算不出增益，换一块亮一点的地方`, { type: "error", ttl: 4000 });
          return;
        }
        wb.r = gains.r; wb.g = gains.g; wb.b = gains.b;
        syncSliders();
        markCustom();
        ws.status.done(`按 ${hex} 取白点`);
      }

      const pickBtn = ghostBtn("在图上点一下", () => {
        if (!ws.doc) return;
        picking = !picking;
        pickBtn.textContent = picking ? "点图中一块白色…（再按取消）" : "在图上点一下";
        pickBtn.classList.toggle("is-active", picking);
        ws.canvas.style.cursor = picking ? "crosshair" : "";
      });

      function onCanvasClick(e) {
        if (!picking || !ws.doc || !ws.preview.width) return;
        // 画布上的一点 → 采样画布的像素
        const rect = ws.canvas.getBoundingClientRect();
        if (!rect.width || !rect.height) return;
        const px = Math.round((e.clientX - rect.left) * (ws.preview.width / rect.width));
        const py = Math.round((e.clientY - rect.top) * (ws.preview.height / rect.height));
        let sample;
        try {
          sample = sampleData();
        } catch {
          return;
        }
        const x = Math.max(0, Math.min(sample.width - 1, Math.round(px * (sample.width / ws.preview.width))));
        const y = Math.max(0, Math.min(sample.height - 1, Math.round(py * (sample.height / ws.preview.height))));
        const i = (y * sample.width + x) * 4;
        applySample([sample.data[i], sample.data[i + 1], sample.data[i + 2]], "点到的像素");
        picking = false;
        pickBtn.textContent = "在图上点一下";
        pickBtn.classList.remove("is-active");
        ws.canvas.style.cursor = "";
      }

      const autoHighBtn = ghostBtn("按最亮的算", () => {
        if (!ws.doc) return;
        const s = sampleData();
        const { gains, sample } = autoGains(s.data, s.width, s.height, "high");
        if (!sample) { ws.toast("这张图没有可用像素", { type: "error" }); return; }
        applySample(sample, "最亮处");
      });
      const autoLowBtn = ghostBtn("按最暗的算", () => {
        if (!ws.doc) return;
        const s = sampleData();
        const { gains, sample } = autoGains(s.data, s.width, s.height, "low");
        if (!sample) { ws.toast("这张图没有可用像素", { type: "error" }); return; }
        applySample(sample, "最暗处");
      });
      const autoGrayBtn = ghostBtn("按整幅平均", () => {
        if (!ws.doc) return;
        const s = sampleData();
        const { gains, sample } = autoGains(s.data, s.width, s.height, "gray");
        if (!sample) { ws.toast("这张图没有可用像素", { type: "error" }); return; }
        applySample(sample, "整幅平均");
      });

      const exportBtn = primaryBtn("按白平衡导出", async () => {
        if (!ws.doc) return;
        if (isIdentity(wb)) {
          ws.toast("三个增益都是 100%，跟直接导出没区别", { type: "error", ttl: 4000 });
          return;
        }
        exportBtn.disabled = true;
        ws.status.show("正在导出…");
        try {
          await ws.export({ format: fmt, quality, suffix: "wb" });
        } catch (err) {
          ws.toast(`导出失败：${err.message}`, { type: "error" });
          ws.status.error("导出失败");
        } finally {
          exportBtn.disabled = false;
        }
      });

      const resetBtn = ghostBtn("恢复原色", () => {
        wb.r = DEFAULT.r; wb.g = DEFAULT.g; wb.b = DEFAULT.b;
        syncSliders();
        markCustom();
      });

      function refresh() {
        syncSliders();
        presetBox.set(matchPreset());
        syncInfo();
      }

      const onImage = () => refresh();
      const off1 = ws.on("load", onImage);
      const off2 = ws.on("select", onImage);
      const off3 = ws.on("history", () => {
        wb = ws.wb;
        refresh();
      });
      ws.canvas.addEventListener("pointerdown", onCanvasClick);
      refresh();

      return {
        nodes: [
          group("取白点", pickBtn, autoHighBtn, autoLowBtn, autoGrayBtn,
            hint("点一块本该是白或灰的地方最准。整幅平均适合颜色杂的风景，纯色场景会算歪。")),
          group("光源预设", presetBox),
          group("通道增益",
            field("红", rSlider.input, rSlider.out),
            field("绿", gSlider.input, gSlider.out),
            field("蓝", bSlider.input, bSlider.out),
            hint("乘不是加：同一个系数作用在暗部和亮部上效果等比，才不会把画面压出色阶。小图看不出偏差时回到 100% 再试别的取法。")),
          group("输出", formatBox, qualityField),
          group("结果", stats),
          group("带走", exportBtn, resetBtn),
        ],
        dispose() {
          off1();
          off2();
          off3();
          ws.canvas.removeEventListener("pointerdown", onCanvasClick);
          ws.canvas.style.cursor = "";
        },
      };
    },
  };
}
