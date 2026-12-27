// 黑白：六个色区的滑块决定"这种颜色拍成黑白后有多亮"。

import { el } from "../../ui/dom.js";
import { BANDS, NEUTRAL, PRESETS, isIdentity, channelsOf } from "../../core/mono.js";
import { field, group, chips, slider, formatSeg, primaryBtn, ghostBtn, statRow, hint } from "../controls.js";

const FORMATS = ["jpeg", "png", "webp"];

export function monoPanel(ws) {
  return {
    title: "黑白",
    desc: "转黑白，但六种颜色各调各的明暗：加红滤镜皮肤会亮、天空会暗，这是滤镜片的老办法，去饱和做不到。",
    build() {
      const opts = { format: "jpeg", quality: 0.92 };
      const m = ws.mono;
      const info = el("div.stats");
      const bandBox = el("div.stack");

      const presetBox = chips(PRESETS.map((p) => [p.key, p.label]), m.preset, (key) => {
        m.channels = channelsOf(key);
        m.preset = key;
        sync();
        ws.render();
      });

      // 六个色区的滑杆：色名后面跟那个颜色的圆点，一眼知道在调哪个
      const sliders = BANDS.map(([key, label, hue]) => {
        const s = slider({
          min: 0, max: 200, value: m.channels?.[key] ?? 100, format: (v) => `${v}`,
          onInput: (v) => {
            if (!m.channels) m.channels = { ...NEUTRAL };
            m.channels[key] = v;
            // 手动拖过就不再等于任何预设
            m.preset = null;
            presetBox.set(null);
            ws.render();
            syncInfo();
          },
        });
        const dot = el("i.band-dot");
        dot.style.background = `hsl(${hue} 78% 56%)`;
        s.input.dataset.band = key;
        const box = field(label, s.input, s.out);
        box.querySelector(".field-label").prepend(dot);
        bandBox.append(box);
        return { key, s, box };
      });

      const amount = slider({
        min: 0, max: 100, value: Math.round(m.amount * 100), format: (v) => `${v}%`,
        onInput: (v) => { m.amount = v / 100; ws.render(); syncInfo(); },
      });

      function syncInfo() {
        if (!ws.doc) {
          info.replaceChildren(statRow("提示", "先选一张图片"));
          return;
        }
        const vals = m.channels ? BANDS.map(([k]) => m.channels[k]) : null;
        const bright = vals ? Math.max(...vals) : null;
        const dark = vals ? Math.min(...vals) : null;
        // 六个都一样时"最亮/最暗"没有意义，直说，别报一个假的冠军
        const same = vals && bright === dark;
        info.replaceChildren(
          statRow("配色", m.preset ? PRESETS.find((p) => p.key === m.preset)?.label ?? "自定义" : "自定义"),
          statRow("最亮的色区", !vals ? "—" : same ? "都一样" : `${BANDS[vals.indexOf(bright)][1]} ${bright}`),
          statRow("最暗的色区", !vals ? "—" : same ? "都一样" : `${BANDS[vals.indexOf(dark)][1]} ${dark}`),
          statRow("输出尺寸", `${ws.preview.out.width} × ${ws.preview.out.height}`),
        );
      }

      function sync() {
        presetBox.set(m.preset);
        for (const { key, s } of sliders) s.set(m.channels?.[key] ?? 100);
        amount.set(Math.round(m.amount * 100));
        bandBox.hidden = !m.channels;
        syncInfo();
      }

      const quality = slider({
        min: 60, max: 95, value: Math.round(opts.quality * 100), format: (v) => `${v}%`,
        onInput: (v) => { opts.quality = v / 100; },
      });
      const qualityField = field("质量", quality.input, quality.out);
      const fmtSeg = formatSeg(FORMATS, opts.format, (f) => {
        opts.format = f;
        qualityField.hidden = f === "png";
      });
      qualityField.hidden = opts.format === "png";

      const resetBtn = ghostBtn("回到原样", () => {
        m.channels = null;
        m.preset = "none";
        m.amount = 1;
        sync();
        ws.render();
      });

      const equalBtn = ghostBtn("六色拉平", () => {
        m.channels = { ...NEUTRAL };
        m.preset = "flat";
        sync();
        ws.render();
      });

      const exportBtn = primaryBtn("转黑白并导出", async () => {
        if (!ws.doc) return;
        if (isIdentity(m)) {
          ws.toast("还没选配色，跟直接导出没区别", { type: "error", ttl: 4000 });
          return;
        }
        exportBtn.disabled = true;
        try {
          await ws.export({ ...opts, suffix: "mono" });
        } finally {
          exportBtn.disabled = false;
        }
      });

      const onImage = () => sync();
      const off1 = ws.on("load", onImage);
      const off2 = ws.on("select", onImage);
      const off3 = ws.on("preview", syncInfo);
      sync();

      return {
        nodes: [
          group("滤镜片", presetBox, hint("红滤镜把红调亮、青调暗，黄滤镜对肤色友好，蓝滤镜压暗天光。这些都是当年镜头前插的玻璃片。")),
          group("六个色区", bandBox, hint("100 是原亮度。往上调，这种颜色在黑白里就更亮；往下调就更暗。中性灰不分区，怎么调都是灰的。")),
          group("强度", field("转多少", amount.input, amount.out), hint("100% 全黑白，50% 是黑白与原来的混合 —— 留一点颜色有时比纯灰好看。")),
          group("输出格式", fmtSeg, qualityField),
          group("尺寸", info),
          group("带走", exportBtn, equalBtn, resetBtn, hint("色区按色相划分，相邻色区之间有过渡，所以橘红的皮肤落在红与黄之间，两边都能影响它。")),
        ],
        dispose() { off1(); off2(); off3(); },
      };
    },
  };
}
