// 边缘线稿：Sobel 取梯度，平场天然归零 —— 所以它出的是"轮廓"，不是"明暗"。
//
// 三个模式其实是同一张线稿图铺在不同底上：
//   白底黑线（ink）     —— 打印、扫描、拿去当填色页
//   黑底亮线（glow）    —— 深色底稿、霓虹效果
//   描在原图上（overlay）—— 给照片加一圈手绘感的轮廓，颜色尽量保住

import { el } from "../../ui/dom.js";
import {
  DEFAULT,
  MODES,
  MAX_THICKNESS,
  normalize,
  isIdentity,
} from "../../core/lineart.js";
import {
  field,
  group,
  seg,
  chips,
  slider,
  formatSeg,
  primaryBtn,
  ghostBtn,
  statRow,
  hint,
} from "../controls.js";

const COLORS = ["#15161a", "#ffffff", "#c8392b", "#2f7ec8", "#3f8f4a", "#b06a1f"];

const PRESETS = [
  { key: "pen", label: "钢笔", strength: 100, threshold: 12, thickness: 1, mode: "ink", color: "#15161a" },
  { key: "bold", label: "粗马克", strength: 100, threshold: 20, thickness: 3, mode: "ink", color: "#15161a" },
  { key: "glow", label: "霓虹", strength: 100, threshold: 16, thickness: 2, mode: "glow", color: "#6fe3ff" },
  { key: "trace", label: "原图描边", strength: 85, threshold: 22, thickness: 2, mode: "overlay", color: "#15161a" },
];

export function lineartPanel(ws) {
  return {
    title: "边缘线稿",
    desc: "只留轮廓、抹掉明暗：白底黑线像钢笔稿，黑底亮线像霓虹，也可以直接把线描在原图上。阈值决定多弱的边算边。",
    build() {
      const opts = { format: "jpeg", quality: 0.92 };
      const info = el("div.stats");

      const strength = slider({
        min: 0, max: 100, step: 5, value: DEFAULT.strength, format: (v) => (v < 5 ? "不画" : `${v}%`),
        onInput: (v) => { ws.lineart.strength = v; ws.render(); syncPresets(); syncInfo(); },
      });
      const threshold = slider({
        min: 0, max: 100, step: 2, value: DEFAULT.threshold, format: (v) => `${v}`,
        onInput: (v) => { ws.lineart.threshold = v; ws.render(); syncPresets(); syncInfo(); },
      });
      const thickness = slider({
        min: 1, max: MAX_THICKNESS, value: DEFAULT.thickness, format: (v) => `${v}px`,
        onInput: (v) => { ws.lineart.thickness = v; ws.render(); syncPresets(); syncInfo(); },
      });

      const modeBox = seg(MODES, DEFAULT.mode, (v) => {
        ws.lineart.mode = v;
        ws.render();
        syncPresets();
        syncInfo();
      });

      const colorBox = chips(COLORS.map((c) => [c, c.slice(1, 3).toUpperCase()]), DEFAULT.color, (c) => {
        ws.lineart.color = c;
        ws.render();
        syncPresets();
        syncInfo();
      });
      const picker = el("input", {
        type: "color",
        value: DEFAULT.color,
        oninput: (e) => {
          ws.lineart.color = e.target.value;
          ws.render();
          syncPresets();
          syncInfo();
        },
      });

      const presetBox = chips(PRESETS.map((p) => [p.key, p.label]), null, (key) => {
        const p = PRESETS.find((it) => it.key === key);
        if (!p) return;
        Object.assign(ws.lineart, {
          strength: p.strength, threshold: p.threshold, thickness: p.thickness, mode: p.mode, color: p.color,
        });
        syncSliders();
        modeBox.set(p.mode);
        colorBox.set(p.color);
        picker.value = p.color;
        ws.render();
        syncPresets();
        syncInfo();
      });

      const quality = slider({
        min: 30, max: 95, value: 92, format: (v) => `${v}%`,
        onInput: (v) => { opts.quality = v / 100; },
      });
      const formatBox = formatSeg(["jpeg", "png", "webp"], "jpeg", (f) => {
        opts.format = f;
        qualityField.hidden = f === "png";
      });
      const qualityField = field("质量", quality.input, quality.out);

      const exportBtn = primaryBtn("导出线稿", async () => {
        if (isIdentity(ws.lineart)) {
          ws.toast("强度是 0，一条线都不会画");
          return;
        }
        await ws.export({ format: opts.format, quality: opts.quality, suffix: "lineart" });
      });

      const resetBtn = ghostBtn("不画", () => {
        Object.assign(ws.lineart, DEFAULT);
        syncSliders();
        modeBox.set(DEFAULT.mode);
        colorBox.set(DEFAULT.color);
        picker.value = DEFAULT.color;
        ws.render();
        syncPresets();
        syncInfo();
      });

      function syncSliders() {
        const o = normalize(ws.lineart);
        strength.set(o.strength);
        threshold.set(o.threshold);
        thickness.set(o.thickness);
      }

      function syncPresets() {
        const o = normalize(ws.lineart);
        const hit = PRESETS.find(
          (p) =>
            p.strength === o.strength &&
            p.threshold === o.threshold &&
            p.thickness === o.thickness &&
            p.mode === o.mode &&
            p.color === o.color,
        );
        presetBox.set(hit ? hit.key : null);
      }

      function syncInfo() {
        const o = normalize(ws.lineart);
        const doc = ws.doc;
        const modeName = MODES.find((m) => m[0] === o.mode)?.[1] ?? o.mode;
        info.replaceChildren(
          statRow("状态", isIdentity(o) ? "未改动" : `${modeName} · 强度 ${o.strength}%`),
          statRow("阈值", o.threshold === 0 ? "任何明暗变化都算边（会很脏）" : `${o.threshold} 级亮度差`),
          statRow("线宽", `${o.thickness}px`),
          statRow("原图", doc ? `${doc.width} × ${doc.height}` : "还没有图"),
        );
      }

      const nodes = [
        group("预设", presetBox),
        group(
          "线稿",
          modeBox,
          field("强度", strength.input, strength.out),
          field("阈值", threshold.input, threshold.out),
          field("线宽", thickness.input, thickness.out),
          hint(
            "阈值越低留的线越多：低到 0 连压缩噪点都会被画成边。线宽是往外撑，不是把线画细 —— 细线要靠低阈值而不是把宽度调到 0。",
          ),
        ),
        group("线色", colorBox, field("自定义", picker), hint("描在原图上时颜色用得最多；白底黑线模式下用它换红笔、蓝笔也一样。")),
        group("输出格式", formatBox, qualityField),
        group("结果", info),
        group(
          "带走",
          exportBtn,
          resetBtn,
          hint("它读的是亮度梯度，所以彩色图会先按亮度压成一张灰面再找边：红绿同亮的地方挡不住，颜色差别大但亮度一样的两块之间不会出线。"),
        ),
      ];

      function onLoad() {
        syncSliders();
        modeBox.set(normalize(ws.lineart).mode);
        colorBox.set(normalize(ws.lineart).color);
        picker.value = normalize(ws.lineart).color;
        syncPresets();
        syncInfo();
      }

      syncInfo();
      const offLoad = ws.on("load", onLoad);
      const offSelect = ws.on("select", onLoad);
      const offHistory = ws.on("history", onLoad);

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
