// 雨窗水渍：在画面前面糊一层挂着水珠的玻璃。
// 水珠是高度场折射出来的，不是画上去的圆点 —— 面板把"雨多大"摊成几根滑杆。

import { el } from "../../ui/dom.js";
import { DEFAULT, PRESETS, isIdentity, presetOf } from "../../core/wetglass.js";
import { field, group, chips, slider, formatSeg, primaryBtn, ghostBtn, statRow, hint } from "../controls.js";

const fmtWet = (v) => (v > 0 ? `雨量 ${v}` : "玻璃是干的");

export function wetglassPanel(ws) {
  return {
    title: "雨窗水渍",
    desc: "隔着挂满水珠的玻璃看：水珠把画面放大、把边缘折射歪，下面拖着流痕。雨越大越糊。",
    build() {
      const opts = { format: "jpeg", quality: 0.92 };
      const w = ws.wetglass;
      const info = el("div.stats");

      const amount = slider({
        min: 0, max: 100, value: w.amount, format: fmtWet,
        onInput: (v) => { w.amount = v; ws.render(); syncPresets(); syncInfo(); },
      });
      const drops = slider({
        min: 0, max: 100, value: w.drops, format: (v) => (v > 0 ? `密度 ${v}` : "没有水珠"),
        onInput: (v) => { w.drops = v; ws.render(); syncPresets(); syncInfo(); },
      });
      const size = slider({
        min: 0, max: 100, value: w.size, format: (v) => `大小 ${v}`,
        onInput: (v) => { w.size = v; ws.render(); syncPresets(); syncInfo(); },
      });
      const trails = slider({
        min: 0, max: 100, value: w.trails, format: (v) => (v > 0 ? `流痕 ${v}` : "不拖尾"),
        onInput: (v) => { w.trails = v; ws.render(); syncPresets(); syncInfo(); },
      });
      const blur = slider({
        min: 0, max: 100, value: w.blur, format: (v) => (v > 0 ? `发虚 ${v}` : "不发虚"),
        onInput: (v) => { w.blur = v; ws.render(); syncPresets(); syncInfo(); },
      });
      const refr = slider({
        min: 0, max: 100, value: w.refr, format: (v) => `折射 ${v}`,
        onInput: (v) => { w.refr = v; ws.render(); syncPresets(); syncInfo(); },
      });
      const seed = slider({
        min: 1, max: 99, value: w.seed, format: (v) => `第 ${v} 场雨`,
        onInput: (v) => { w.seed = v; ws.render(); syncInfo(); },
      });

      const presetBox = chips(PRESETS.map((p) => [p.key, p.label]), "off", (key) => {
        Object.assign(w, presetOf(key));
        syncSliders();
        ws.render();
        syncPresets();
        syncInfo();
      });

      function syncSliders() {
        amount.set(w.amount);
        drops.set(w.drops);
        size.set(w.size);
        trails.set(w.trails);
        blur.set(w.blur);
        refr.set(w.refr);
        seed.set(w.seed);
      }

      function syncPresets() {
        const hit = PRESETS.find((p) =>
          p.amount === w.amount && p.drops === w.drops && p.size === w.size &&
          p.trails === w.trails && p.blur === w.blur && p.refr === w.refr);
        presetBox.set(hit ? hit.key : null);
      }

      const q = slider({ min: 30, max: 95, value: 92, format: (v) => `${v}%`, onInput: (v) => { opts.quality = v / 100; } });
      const qualityField = field("质量", q.input, q.out);
      const fmtSeg = formatSeg(["jpeg", "png", "webp"], opts.format, (f) => {
        opts.format = f;
        qualityField.hidden = f === "png";
      });
      qualityField.hidden = opts.format === "png";

      function syncInfo() {
        if (!ws.doc) { info.replaceChildren(statRow("提示", "先选一张图片")); return; }
        info.replaceChildren(
          statRow("状态", isIdentity(w) ? "玻璃是干的" : `雨量 ${w.amount} / 折射 ${w.refr}`),
          statRow("水珠", `密度 ${w.drops}% / 大小 ${w.size}`),
          statRow("流痕", w.trails > 0 ? `${w.trails}%（往下拖）` : "没有拖尾"),
          statRow("原图", `${ws.doc.width} × ${ws.doc.height}`),
        );
      }

      const resetBtn = ghostBtn("擦干净", () => {
        Object.assign(w, DEFAULT);
        syncSliders();
        ws.render();
        syncPresets();
        syncInfo();
      });

      const exportBtn = primaryBtn("隔着水下载", () => {
        if (!ws.doc) return;
        if (isIdentity(w)) {
          ws.toast("雨量是 0，跟直接导出没区别", { type: "error", ttl: 4000 });
          return;
        }
        ws.export({ format: opts.format, quality: opts.quality, suffix: "wetglass" });
      });

      const onLoad = () => { syncSliders(); syncPresets(); syncInfo(); };
      const offLoad = ws.on("load", onLoad);
      const offSelect = ws.on("select", onLoad);
      const offHistory = ws.on("history", onLoad);

      onLoad();

      return {
        nodes: [
          group("预设", presetBox, resetBtn),
          group("调整",
            field("雨量", amount.input, amount.out),
            field("水珠密度", drops.input, drops.out),
            field("水珠大小", size.input, size.out),
            field("流痕长度", trails.input, trails.out),
            field("玻璃发虚", blur.input, blur.out),
            field("折射强度", refr.input, refr.out),
            field("雨滴样式", seed.input, seed.out),
            hint("折射靠的是水珠的斜面，所以中心几乎不变、边上一圈扭得最厉害。想更像是「刚下雨」把流痕调小、大小调大。"),
          ),
          group("输出格式", fmtSeg, qualityField),
          group("尺寸", info,
            hint("导出走的是全分辨率重算，水珠按短边等比放大，和预览里看到的是同一场雨。"),
            exportBtn),
        ],
        dispose() {
          offLoad();
          offSelect();
          offHistory();
        },
      };
    },
  };
}
