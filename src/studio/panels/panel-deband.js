// 去色带：治的是"渐变上一条条的台阶"，不是噪点。
// 面板只做一件事 —— 把三个旋钮摊开：抖动多强、平滑多少、细节保护留多少。

import { el } from "../../ui/dom.js";
import { DEFAULT, MAX_SIZE, PRESETS, isIdentity, presetOf } from "../../core/deband.js";
import { field, group, chips, slider, formatSeg, primaryBtn, ghostBtn, statRow, hint } from "../controls.js";

const fmtAmount = (v) => (v > 0 ? `抖动 ${v}` : "不抖");

export function debandPanel(ws) {
  return {
    title: "去色带",
    desc: "渐变的天空、压过的背景常出现一条条台阶。这里把台阶的边界打散成细颗粒，再把陡边摊成斜坡。",
    build() {
      const opts = { format: "png", quality: 0.92 };
      const d = ws.deband;
      const info = el("div.stats");

      const amount = slider({
        min: 0, max: 100, value: d.amount, format: fmtAmount,
        onInput: (v) => { d.amount = v; ws.render(); syncPresets(); syncInfo(); },
      });
      const smooth = slider({
        min: 0, max: 100, value: d.smooth, format: (v) => (v > 0 ? `平滑 ${v}` : "不平滑"),
        onInput: (v) => { d.smooth = v; ws.render(); syncPresets(); syncInfo(); },
      });
      const size = slider({
        min: 1, max: MAX_SIZE, step: 1, value: d.size, format: (v) => `${v}px 一格`,
        onInput: (v) => { d.size = v; ws.render(); syncPresets(); syncInfo(); },
      });
      const protect = slider({
        min: 0, max: 100, value: d.protect, format: (v) => `${v}%`,
        onInput: (v) => { d.protect = v; ws.render(); syncPresets(); syncInfo(); },
      });
      const seed = slider({
        min: 1, max: 99, value: d.seed, format: (v) => `第 ${v} 张`,
        onInput: (v) => { d.seed = v; ws.render(); syncInfo(); },
      });

      const presetBox = chips(PRESETS.map((p) => [p.key, p.label]), "off", (key) => {
        Object.assign(d, presetOf(key));
        syncSliders();
        ws.render();
        syncPresets();
        syncInfo();
      });

      function syncSliders() {
        amount.set(d.amount);
        smooth.set(d.smooth);
        size.set(d.size);
        protect.set(d.protect);
        seed.set(d.seed);
      }

      function syncPresets() {
        const hit = PRESETS.find((p) => p.amount === d.amount && p.smooth === d.smooth && p.size === d.size && p.protect === d.protect);
        presetBox.set(hit ? hit.key : null);
      }

      const q = slider({ min: 30, max: 95, value: 92, format: (v) => `${v}%`, onInput: (v) => { opts.quality = v / 100; } });
      const qualityField = field("质量", q.input, q.out);
      const fmtSeg = formatSeg(["png", "jpeg", "webp"], opts.format, (f) => {
        opts.format = f;
        qualityField.hidden = f === "png";
      });
      qualityField.hidden = opts.format === "png";

      function syncInfo() {
        if (!ws.doc) { info.replaceChildren(statRow("提示", "先选一张图片")); return; }
        info.replaceChildren(
          statRow("状态", isIdentity(d) ? "未改动" : `抖动 ${d.amount} / 平滑 ${d.smooth}`),
          statRow("颗粒", d.size === 1 ? "每像素一颗" : `${d.size}px 一格`),
          statRow("细节保护", `${d.protect}%（越大越只动最细的台阶）`),
          statRow("原图", `${ws.doc.width} × ${ws.doc.height}`),
        );
      }

      const resetBtn = ghostBtn("保持原样", () => {
        Object.assign(d, DEFAULT);
        syncSliders();
        ws.render();
        syncPresets();
        syncInfo();
      });

      const exportBtn = primaryBtn("去色带并下载", () => {
        if (!ws.doc) return;
        if (isIdentity(d)) {
          ws.toast("抖动和平滑都是 0，跟直接导出没区别", { type: "error", ttl: 4000 });
          return;
        }
        ws.export({ format: opts.format, quality: opts.quality, suffix: "deband" });
      });

      const onLoad = () => { syncSliders(); syncPresets(); syncInfo(); };
      const offLoad = ws.on("load", onLoad);
      const offSelect = ws.on("select", onLoad);
      const offHist = ws.on("history", onLoad);

      onLoad();

      return {
        nodes: [
          group("预设", presetBox, resetBtn),
          group("调整",
            field("打散台阶", amount.input, amount.out),
            field("摊平陡边", smooth.input, smooth.out),
            field("颗粒粒度", size.input, size.out),
            field("细节保护", protect.input, protect.out),
            field("噪点样式", seed.input, seed.out),
            hint("只对「几乎平坦、又有一两级跳变」的区域动手：纯色块和真实边缘都不碰。台阶跨度越大，越要往下拉细节保护。"),
          ),
          group("输出格式", fmtSeg, qualityField),
          group("尺寸", info,
            hint("默认导出 PNG：JPEG 会重新量化，刚去掉的台阶可能又回来一圈。"),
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
