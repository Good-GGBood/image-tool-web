// 长阴影：从主体背后沿一个方向拖出一块影子。
// 面板只提供角度、长度、强度、羽化、脱离距离与颜色 —— 算法（倍增铺开）在 core 里，
// 面板不关心它是怎么铺的，只保证滑杆的取值范围与 core 的夹取范围一致。

import { el } from "../../ui/dom.js";
import { COLORS, DEFAULT, MAX_FEATHER, MAX_GAP, PRESETS, SOURCES, isIdentity, normalize, presetOf } from "../../core/longshadow.js";
import { field, group, seg, slider, chips, formatSeg, primaryBtn, ghostBtn, statRow, hint } from "../controls.js";

const FROM_LABEL = new Map(SOURCES);
const COLOR_NAME = new Map([
  ["#000000", "黑"],
  ["#1f2937", "石墨"],
  ["#3b2f2a", "深褐"],
  ["#0b3d5c", "藏蓝"],
  ["#4a1f4a", "暗紫"],
  ["#ffffff", "白"],
]);

export function longshadowPanel(ws) {
  return {
    title: "长阴影",
    desc: "从主体背后沿一个方向把影子拉出去，做出扁平插画那种长投影。透明图按透明度认主体，白底产品图按亮度认。",
    build() {
      const opts = { format: "png", quality: 0.92 };
      const w = ws.longshadow;
      const info = el("div.stats");

      const presetChips = chips(PRESETS.map((p) => [p.key, p.label]), "", (key) => {
        const p = presetOf(key);
        if (!p) return;
        p.from = w.from;
        p.threshold = w.threshold;
        Object.assign(w, p);
        syncSliders();
        ws.render();
        syncInfo();
      });

      const fromSeg = seg(SOURCES, w.from, (v) => {
        w.from = v;
        ws.render();
        syncInfo();
      });

      const angle = slider({
        min: 0, max: 359, value: w.angle, format: (v) => `${v}°`,
        onInput: (v) => { w.angle = v; ws.render(); syncInfo(); },
      });
      const length = slider({
        min: 0, max: 100, value: w.length, format: (v) => (v > 0 ? `${v}%` : "不出影子"),
        onInput: (v) => { w.length = v; ws.render(); syncInfo(); },
      });
      // 状态里 opacity 是 0–1，滑杆按百分比走，两边在这里换算（不能混着存，会缩成 1%）
      const opacity = slider({
        min: 0, max: 100, value: Math.round(w.opacity * 100), format: (v) => `${v}%`,
        onInput: (v) => { w.opacity = v / 100; ws.render(); syncInfo(); },
      });
      const feather = slider({
        min: 0, max: MAX_FEATHER, value: w.feather, format: (v) => (v > 0 ? `${v}px` : "硬边"),
        onInput: (v) => { w.feather = v; ws.render(); syncInfo(); },
      });
      const gap = slider({
        min: 0, max: MAX_GAP, value: w.gap, format: (v) => (v > 0 ? `${v}px` : "贴住"),
        onInput: (v) => { w.gap = v; ws.render(); syncInfo(); },
      });
      const threshold = slider({
        min: 0, max: 255, value: w.threshold, format: (v) => `亮度 ≤ ${v}`,
        onInput: (v) => { w.threshold = v; ws.render(); syncInfo(); },
      });
      const thresholdField = field("认得主体", threshold.input, threshold.out);

      const colorChips = chips(COLORS.map((c) => [c, COLOR_NAME.get(c) ?? c]), w.color, (v) => {
        w.color = v;
        colorInput.value = v;
        ws.render();
        syncInfo();
      });
      const colorInput = el("input", {
        type: "color", "aria-label": "自定义阴影颜色", value: w.color,
        oninput: () => { w.color = colorInput.value; colorChips.set(w.color); ws.render(); syncInfo(); },
      });

      function syncSliders() {
        fromSeg.set(w.from);
        angle.set(w.angle);
        length.set(w.length);
        opacity.set(Math.round(w.opacity * 100));
        feather.set(w.feather);
        gap.set(w.gap);
        threshold.set(w.threshold);
        thresholdField.hidden = w.from !== "luma";
        colorChips.set(w.color);
        colorInput.value = w.color;
        syncPresets();
      }

      function syncPresets() {
        const cur = normalize(w);
        const hit = PRESETS.find((p) => {
          const n = presetOf(p.key);
          return ["angle", "length", "opacity", "feather", "gap", "color"].every((k) => n[k] === cur[k]);
        });
        presetChips.set(hit ? hit.key : "");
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
        const o = normalize(w);
        const reach = Math.round((o.length / 100) * Math.min(ws.doc.width, ws.doc.height));
        info.replaceChildren(
          statRow("状态", isIdentity(w) ? "没开" : `往 ${o.angle}° 拖 ${reach}px`),
          statRow("主体", o.from === "luma" ? `亮度 ≤ ${o.threshold} 的算主体` : "不透明的地方算主体"),
          statRow("强度", `${Math.round(o.opacity * 100)}%`),
          statRow("原图", `${ws.doc.width} × ${ws.doc.height}`),
        );
      }

      const resetBtn = ghostBtn("不要影子", () => {
        Object.assign(w, DEFAULT, { from: w.from, threshold: w.threshold });
        syncSliders();
        ws.render();
        syncInfo();
      });

      const exportBtn = primaryBtn("带上阴影下载", () => {
        if (!ws.doc) return;
        if (isIdentity(w)) {
          ws.toast("强度或者长度是 0，跟直接导出没区别", { type: "error", ttl: 4000 });
          return;
        }
        ws.export({ format: opts.format, quality: opts.quality, suffix: "longshadow" });
      });

      const onLoad = () => { syncSliders(); syncInfo(); };
      const offLoad = ws.on("load", onLoad);
      const offSelect = ws.on("select", onLoad);
      const offHist = ws.on("history", () => { syncSliders(); syncInfo(); });

      if (ws.doc) onLoad();
      else { syncSliders(); syncInfo(); }

      return {
        nodes: [
          group("风格", presetChips),
          group("主体",
            fromSeg,
            thresholdField,
            hint("透明底直接按透明度认；白底产品图按亮度认，把「亮度 ≤」调到刚好把产品包进去。"),
          ),
          group("方向",
            field("角度", angle.input, angle.out),
            field("长度", length.input, length.out),
            hint("角度是影子往哪边拖，0° 向右、90° 向下。长度按短边算，同一组参数在任何尺寸上比例一致。"),
          ),
          group("外观",
            field("强度", opacity.input, opacity.out),
            field("羽化", feather.input, feather.out),
            field("脱离", gap.input, gap.out),
            colorChips,
            colorInput,
          ),
          group("输出格式", fmtSeg, qualityField),
          group("尺寸", info,
            hint("影子画在画面里，所以尺寸不变。想让它跑出画面外，就用留白填充先把画布撑大。"),
            exportBtn, resetBtn),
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
