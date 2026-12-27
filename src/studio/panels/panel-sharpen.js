// 锐化与柔化：反锐化掩模的三个参数。
// 参数存在 ws.sharpen 上，预览与导出都读它，所以这里只管滑杆。

import { el } from "../../ui/dom.js";
import { DEFAULT } from "../../core/sharpen.js";
import { field, group, chips, slider, formatSeg, primaryBtn, ghostBtn, statRow, hint } from "../controls.js";

const PRESETS = [
  ["none", "不锐化", 0, 1, 0],
  ["web", "网页图", 45, 1, 2],
  ["soft", "人像", 25, 2, 6],
  ["strong", "硬锐", 90, 1, 0],
  ["blur", "柔化", -60, 2, 0],
];

const fmtAmount = (v) => (v > 0 ? `锐 ${v}` : v < 0 ? `柔 ${-v}` : "不动");

export function sharpenPanel(ws) {
  return {
    title: "锐化",
    desc: "按原图分辨率算反差，预览里看着过了，导出就是过了。负值反过来是柔化。",
    build() {
      const opts = { format: "jpeg", quality: 0.9 };
      const sh = ws.sharpen;
      const info = el("div.stats");

      const amount = slider({
        min: -100, max: 100, value: sh.amount, format: fmtAmount,
        onInput: (v) => { sh.amount = v; ws.render(); syncPresets(); syncInfo(); },
      });
      // 半径按 0.5 走：1px 和 1.5px 在小图上差别看得出来
      const radius = slider({
        min: 1, max: 5, step: 0.5, value: sh.radius, format: (v) => `${v}px`,
        onInput: (v) => { sh.radius = v; ws.render(); syncPresets(); },
      });
      const threshold = slider({
        min: 0, max: 40, value: sh.threshold, format: (v) => (v === 0 ? "全部" : `挡 ${v}`),
        onInput: (v) => { sh.threshold = v; ws.render(); syncPresets(); syncInfo(); },
      });

      const presetBox = chips(PRESETS.map(([key, label]) => [key, label]), "none", (key) => {
        const p = PRESETS.find((x) => x[0] === key);
        [, , sh.amount, sh.radius, sh.threshold] = p;
        syncSliders();
        ws.render();
        syncPresets();
        syncInfo();
      });

      function syncSliders() {
        amount.set(sh.amount);
        radius.set(sh.radius);
        threshold.set(sh.threshold);
      }

      function syncPresets() {
        const hit = PRESETS.find(([, , a, r, t]) => a === sh.amount && Math.abs(r - sh.radius) < 0.01 && t === sh.threshold);
        presetBox.set(hit ? hit[0] : null);
      }

      const resetBtn = ghostBtn("恢复原图", () => {
        Object.assign(sh, DEFAULT);
        syncSliders();
        ws.render();
        syncPresets();
        syncInfo();
      });

      const q = slider({ min: 30, max: 95, value: 90, format: (v) => `${v}%`, onInput: (v) => { opts.quality = v / 100; } });
      const qualityField = field("质量", q.input, q.out);
      const fmtSeg = formatSeg(["jpeg", "png", "webp", "avif"], opts.format, (f) => {
        opts.format = f;
        qualityField.hidden = f === "png";
      });
      qualityField.hidden = opts.format === "png";

      function syncInfo() {
        if (!ws.doc) { info.replaceChildren(statRow("提示", "先选一张图片")); return; }
        const big = ws.doc.width * ws.doc.height > 8e6;
        info.replaceChildren(
          statRow("状态", sh.amount === 0 ? "未改动" : fmtAmount(Math.round(sh.amount))),
          statRow("半径", `${sh.radius}px（按原图像素算，预览会等比缩小）`),
          statRow("原图", `${ws.doc.width} × ${ws.doc.height}`),
          ...(big ? [statRow("提示", "这张有点大，拖滑杆可能会卡一下")] : []),
        );
      }

      const exportBtn = primaryBtn("锐化并下载", () => ws.export({ format: opts.format, quality: opts.quality, suffix: "sharpen" }));

      const onLoad = () => { syncInfo(); syncPresets(); };
      const offLoad = ws.on("load", onLoad);
      const offSelect = ws.on("select", onLoad);

      if (ws.doc) onLoad();
      else syncInfo();
      syncPresets();

      return {
        nodes: [
          group("预设", presetBox, resetBtn),
          group("调整",
            field("强度", amount.input, amount.out),
            field("半径", radius.input, radius.out),
            field("阈值", threshold.input, threshold.out),
            hint("阈值挡掉平坦区和噪点：差值不到这个数的像素不动。人像出片先挡 4–8，纯线稿留 0。"),
          ),
          group("输出格式", fmtSeg, qualityField),
          group("尺寸", info, hint("锐化在调色之后、水印之前 —— 先定调子再谈细节，水印文字不起白边。"), exportBtn),
        ],
        dispose() {
          offLoad();
          offSelect();
        },
      };
    },
  };
}
