// 颜色替换：把画面上某一种颜色换成另一种。
// 参数直接读改 ws.replace（跟调色/分色调一样），预览与导出走同一条管线。
//
// 源色怎么给：照片里的纯色块也有噪点和明暗，所以这里不让人"猜十六进制"，
// 而是先把当前图的主色抽成一排色点，点一下就选中；也可以自己用取色器挑。

import { el } from "../../ui/dom.js";
import { ctx2d } from "../../core/encode.js";
import { extractPalette } from "../../core/palette.js";
import {
  DEFAULT,
  MAX_SOFTNESS,
  isIdentity,
  matchRatio,
  normalize,
  rgbToHex,
  hexToRgb,
} from "../../core/replace.js";
import { currentCanvas } from "../workspace.js";
import { field, group, primaryBtn, ghostBtn, statRow, hint, formatSeg, slider } from "../controls.js";

const SAMPLE_EDGE = 360; // 抽主色/统计命中率用的采样边长，跟取色面板一致
const SWATCHES = 8;

export function replacePanel(ws) {
  return {
    title: "颜色替换",
    desc: "把画面上的某一种颜色换掉。按 RGB 距离选，容差内全换、容差外不动，中间留一段过渡，边界不出锯齿。",
    build() {
      // 不能缓存成常量：撤销会用快照里的新对象整体替换 ws.replace，缓存住就一直在改旧对象
      let r = ws.replace;
      const stats = el("div.stats");
      const swatchBox = el("div.swatches");

      const fromInput = el("input.color-input", {
        type: "color",
        value: rgbToHex(r.from ?? [200, 60, 60]),
        oninput: () => {
          const rgb = hexToRgb(fromInput.value);
          if (rgb) { r.from = rgb; markCustom(); }
        },
      });
      const toInput = el("input.color-input", {
        type: "color",
        value: rgbToHex(r.to),
        oninput: () => {
          const rgb = hexToRgb(toInput.value);
          if (rgb) { r.to = rgb; markCustom(); }
        },
      });

      const tolSlider = slider({
        min: 0, max: 100, step: 1, value: r.tolerance,
        format: (v) => `${v}%`,
        onInput: (v) => { r.tolerance = v; markCustom(); },
      });
      const softSlider = slider({
        min: 0, max: MAX_SOFTNESS, step: 1, value: r.softness,
        format: (v) => (v === 0 ? "硬边" : `${v}`),
        onInput: (v) => { r.softness = v; markCustom(); },
      });
      const shadeSlider = slider({
        min: 0, max: 100, step: 1, value: r.shade,
        format: (v) => (v === 0 ? "压平" : `${v}%`),
        onInput: (v) => { r.shade = v; markCustom(); },
      });

      const opts = { format: "jpeg", quality: 0.92 };
      const quality = slider({
        min: 60, max: 95, step: 1, value: Math.round(opts.quality * 100),
        format: (v) => `${v}%`,
        onInput: (v) => { opts.quality = v / 100; },
      });
      const qualityField = field("质量", quality.input, quality.out);

      /**
       * 取像素时先把替换本身关掉：不关的话，换过一轮之后画面上已经没有源色了，
       * 色点会变成"已经换出来的颜色"，命中率也永远是 0。
       */
      function sampleData() {
        const saved = ws.replace;
        ws.replace = { ...saved, from: null };
        try {
          const canvas = currentCanvas(ws, SAMPLE_EDGE);
          const img = ctx2d(canvas).getImageData(0, 0, canvas.width, canvas.height);
          return { img, width: canvas.width, height: canvas.height };
        } finally {
          ws.replace = saved;
        }
      }

      /** 主色点：点一下就把这个颜色设为源色 */
      function paintSwatches() {
        swatchBox.replaceChildren();
        if (!ws.doc) return;
        let sample;
        try {
          sample = sampleData();
        } catch {
          return;
        }
        for (const c of extractPalette(sample.img.data, SWATCHES)) {
          const b = el("button.swatch", {
            type: "button",
            title: `用作源色 ${c.hex.toUpperCase()}`,
            style: { background: c.hex },
            "aria-label": `源色 ${c.hex}，占比 ${Math.round(c.ratio * 100)}%`,
          }, el("span", { text: c.hex.toUpperCase().slice(1) }));
          if (!c.count) continue;
          b.addEventListener("click", () => {
            r.from = [...c.rgb];
            fromInput.value = c.hex;
            markCustom();
          });
          swatchBox.append(b);
        }
      }

      const fmtSeg = formatSeg(["jpeg", "png", "webp"], opts.format, (f) => {
        opts.format = f;
        qualityField.hidden = f === "png";
      });
      qualityField.hidden = opts.format === "png";

      function syncInfo() {
        if (!ws.doc) {
          stats.replaceChildren(statRow("提示", "先选一张图片"));
          return;
        }
        const o = normalize(r);
        let ratio = 0;
        try {
          const sample = sampleData();
          ratio = matchRatio(sample.img.data, sample.width, sample.height, o);
        } catch {
          ratio = 0;
        }
        stats.replaceChildren(
          statRow("源色", o.from ? rgbToHex(o.from).toUpperCase() : "还没选"),
          statRow("目标色", rgbToHex(o.to).toUpperCase()),
          statRow("影响像素", o.from ? `${(ratio * 100).toFixed(1)}%` : "—"),
        );
      }

      function markCustom() {
        syncInfo();
        ws.render();
      }

      const exportBtn = primaryBtn("换色并下载", async () => {
        if (!ws.doc) return;
        if (isIdentity(r)) {
          ws.toast("还没选源色，跟直接导出没区别", { type: "error", ttl: 4000 });
          return;
        }
        exportBtn.disabled = true;
        ws.status.show("正在换色…");
        try {
          await ws.export({ format: opts.format, quality: opts.quality, suffix: "replace" });
        } catch (err) {
          ws.toast(`换色失败：${err.message}`, { type: "error" });
          ws.status.error("换色失败");
        } finally {
          exportBtn.disabled = false;
        }
      });

      const resetBtn = ghostBtn("全部清除", () => {
        r.from = null;
        r.to = [...DEFAULT.to];
        r.tolerance = DEFAULT.tolerance;
        r.softness = DEFAULT.softness;
        r.shade = DEFAULT.shade;
        toInput.value = rgbToHex(DEFAULT.to);
        tolSlider.set(DEFAULT.tolerance);
        softSlider.set(DEFAULT.softness);
        shadeSlider.set(DEFAULT.shade);
        markCustom();
      });

      function refresh() {
        paintSwatches();
        syncInfo();
      }

      const onImage = () => refresh();
      const off1 = ws.on("load", onImage);
      const off2 = ws.on("select", onImage);
      const off3 = ws.on("history", () => {
        // 撤销把 ws.replace 整体换成了快照里的副本，取色器和滑杆都得重新读一遍
        r = ws.replace;
        if (r.from) fromInput.value = rgbToHex(r.from);
        toInput.value = rgbToHex(r.to);
        tolSlider.set(r.tolerance);
        softSlider.set(r.softness);
        shadeSlider.set(r.shade);
        syncInfo();
      });
      refresh();

      return {
        nodes: [
          group("源色", swatchBox, field("指定颜色", fromInput), hint("点上面的色点选主色，也可以直接用取色器挑。照片里的纯色块有明暗，所以是按距离选不是相等。")),
          group("换成", field("目标色", toInput)),
          group("范围", field("容差", tolSlider.input, tolSlider.out), field("过渡", softSlider.input, softSlider.out), field("保留明暗", shadeSlider.input, shadeSlider.out),
            hint("容差决定选中多宽的颜色范围；过渡是容差外面再淡出多远，调大边界更柔和；保留明暗会把原来的明暗带过去，不至于换完变成一片死色。")),
          group("输出", fmtSeg, qualityField),
          group("结果", stats),
          group("带走", exportBtn, resetBtn),
        ],
        dispose() {
          off1();
          off2();
          off3();
        },
      };
    },
  };
}
