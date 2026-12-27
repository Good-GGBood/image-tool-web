// 胶片颗粒：三件事必须成立，否则这个工具就是个随机贴纸。
// 1. 噪声是算出来的（整数哈希），不是 Math.random() —— 预览、导出、撤销重做拿到的必须
//    是同一张图。随机噪声会让「对比」两侧的颗粒对不上，改一个滑杆整张图重新洗牌。
// 2. 三个通道加同一个值（灰噪点）。彩色噪点在明亮区看起来像坏点，不像颗粒。
// 3. 按亮度加权：过曝的亮部在胶片上本来就没颗粒，暗部才有。

import { el } from "../../ui/dom.js";
import { DEFAULT, MAX_SIZE, PRESETS, isIdentity } from "../../core/grain.js";
import { field, group, chips, slider, formatSeg, primaryBtn, ghostBtn, statRow, hint } from "../controls.js";

const fmtAmount = (v) => (v > 0 ? `颗粒 ${v}` : "不加");

export function grainPanel(ws) {
  return {
    title: "胶片颗粒",
    desc: "往画面上撒一层灰噪点：暗部重、亮部轻，模拟胶片的颗粒。噪声是按坐标算出来的，同一组参数永远得到同一张图。",
    build() {
      const opts = { format: "jpeg", quality: 0.9 };
      const g = ws.grain;
      const info = el("div.stats");

      const amount = slider({
        min: 0, max: 100, value: g.amount, format: fmtAmount,
        onInput: (v) => { g.amount = v; ws.render(); syncPresets(); syncInfo(); },
      });
      const size = slider({
        min: 1, max: MAX_SIZE, step: 0.5, value: g.size, format: (v) => `${v}px`,
        onInput: (v) => { g.size = v; ws.render(); syncPresets(); syncInfo(); },
      });
      const shadow = slider({
        min: 0, max: 100, value: Math.round(g.shadow * 100), format: (v) => `${v}%`,
        onInput: (v) => { g.shadow = v / 100; ws.render(); syncInfo(); },
      });
      const seed = slider({
        min: 1, max: 99, value: g.seed, format: (v) => `第 ${v} 张`,
        onInput: (v) => { g.seed = v; ws.render(); syncInfo(); },
      });

      const presetBox = chips(PRESETS.map((p) => [p.key, p.label]), "none", (key) => {
        const p = PRESETS.find((x) => x.key === key);
        g.amount = p.amount;
        if (p.size) g.size = p.size;
        syncSliders();
        ws.render();
        syncPresets();
        syncInfo();
      });

      function syncSliders() {
        amount.set(g.amount);
        size.set(g.size);
        shadow.set(Math.round(g.shadow * 100));
        seed.set(g.seed);
      }

      function syncPresets() {
        const hit = PRESETS.find((p) => p.amount === g.amount && (p.key === "none" || Math.abs((p.size ?? g.size) - g.size) < 0.01));
        presetBox.set(hit ? hit.key : null);
      }

      const q = slider({ min: 30, max: 95, value: 90, format: (v) => `${v}%`, onInput: (v) => { opts.quality = v / 100; } });
      const qualityField = field("质量", q.input, q.out);
      const fmtSeg = formatSeg(["jpeg", "png", "webp"], opts.format, (f) => {
        opts.format = f;
        qualityField.hidden = f === "png";
      });
      qualityField.hidden = opts.format === "png";

      function syncInfo() {
        if (!ws.doc) { info.replaceChildren(statRow("提示", "先选一张图片")); return; }
        info.replaceChildren(
          statRow("状态", isIdentity(g) ? "未改动" : fmtAmount(g.amount)),
          statRow("颗粒大小", `${g.size}px（1 是每像素一颗）`),
          statRow("亮部", g.shadow === 0 ? "与暗部一样重" : `只留 ${Math.round((1 - g.shadow) * 100)}%`),
          statRow("原图", `${ws.doc.width} × ${ws.doc.height}`),
        );
      }

      const resetBtn = ghostBtn("去掉颗粒", () => {
        Object.assign(g, DEFAULT);
        syncSliders();
        ws.render();
        syncPresets();
        syncInfo();
      });

      const exportBtn = primaryBtn("加颗粒并下载", () => {
        if (!ws.doc) return;
        if (isIdentity(g)) {
          ws.toast("颗粒强度是 0，跟直接导出没区别", { type: "error", ttl: 4000 });
          return;
        }
        ws.export({ format: opts.format, quality: opts.quality, suffix: "grain" });
      });

      const onLoad = () => { syncInfo(); syncPresets(); };
      const offLoad = ws.on("load", onLoad);
      const offSelect = ws.on("select", onLoad);
      // 别的地方动了参数（撤销回退到有颗粒的状态）时，滑杆要跟着回去
      const offHist = ws.on("history", () => { syncSliders(); syncPresets(); syncInfo(); });

      if (ws.doc) onLoad();
      else syncInfo();
      syncPresets();

      return {
        nodes: [
          group("预设", presetBox, resetBtn),
          group("调整",
            field("强度", amount.input, amount.out),
            field("颗粒大小", size.input, size.out),
            field("暗部更重", shadow.input, shadow.out),
            field("噪点样式", seed.input, seed.out),
            hint("颗粒按原图像素算：预览缩了一半，颗粒也跟着细一半；导出才是最终粗细。"),
          ),
          group("输出格式", fmtSeg, qualityField),
          group("尺寸", info,
            hint("颗粒排在锐化之后、抖动之前，水印之前：水印和 logo 是贴上去的，不该带颗粒。"),
            exportBtn),
        ],
        dispose() {
          offLoad();
          offSelect();
          offHist();
        },
      };
    },
  };
}
