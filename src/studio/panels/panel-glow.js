// 光晕：让画面里最亮的地方往外渗光。
// 阈值高就是"发光"（只有高光参与），阈值低就是"柔焦"（整幅蒙层纱），
// 一个面板顶两个用法，所以不另开柔焦页。

import { el } from "../../ui/dom.js";
import { DEFAULT, MAX_RADIUS, MIN_RADIUS, isIdentity, normalize } from "../../core/glow.js";
import { field, group, chips, slider, formatSeg, primaryBtn, ghostBtn, statRow, hint } from "../controls.js";

const PRESETS = [
  { key: "soft", label: "人像柔光", strength: 38, radius: 45, threshold: 0.45 },
  { key: "bloom", label: "夜景发光", strength: 62, radius: 22, threshold: 0.72 },
  { key: "mist", label: "朦胧", strength: 55, radius: 65, threshold: 0.18 },
  { key: "touch", label: "只加一点", strength: 20, radius: 30, threshold: 0.6 },
];

const fmtStrength = (v) => (v > 0 ? `光晕 ${v}%` : "不加光晕");
const fmtThreshold = (v) => (v === 0 ? "整幅都参与（柔焦）" : `亮度 > ${v}%`);

export function glowPanel(ws) {
  return {
    title: "光晕",
    desc: "把亮的地方挑出来揉开再叠回去：阈值调高就是高光发光，调低整幅蒙纱。人像收尾和夜景都靠它，过一点就俗，宁少勿多。",
    build() {
      const opts = { format: "jpeg", quality: 0.92 };
      const info = el("div.stats");

      const strength = slider({
        min: 0, max: 100, value: 0, format: fmtStrength,
        onInput: (v) => { ws.glow.strength = v; ws.render(); syncPresets(); syncInfo(); },
      });
      const radius = slider({
        min: MIN_RADIUS, max: MAX_RADIUS, value: DEFAULT.radius, format: (v) => `散开 ${v}%`,
        onInput: (v) => { ws.glow.radius = v; ws.render(); syncPresets(); syncInfo(); },
      });
      const threshold = slider({
        min: 0, max: 100, value: Math.round(DEFAULT.threshold * 100), format: fmtThreshold,
        onInput: (v) => { ws.glow.threshold = v / 100; ws.render(); syncPresets(); syncInfo(); },
      });

      const presetBox = chips(PRESETS.map((p) => [p.key, p.label]), null, (key) => {
        const p = PRESETS.find((x) => x.key === key);
        if (!p) return;
        Object.assign(ws.glow, { strength: p.strength, radius: p.radius, threshold: p.threshold });
        syncSliders();
        ws.render();
        syncPresets();
        syncInfo();
      });

      function syncSliders() {
        const g = normalize(ws.glow);
        strength.set(g.strength);
        radius.set(g.radius);
        threshold.set(Math.round(g.threshold * 100));
      }

      function syncPresets() {
        const g = normalize(ws.glow);
        const hit = PRESETS.find(
          (p) => p.strength === g.strength && p.radius === g.radius && Math.abs(p.threshold - g.threshold) < 0.005,
        );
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
        const g = normalize(ws.glow);
        info.replaceChildren(
          statRow("状态", isIdentity(g) ? "未改动" : fmtStrength(g.strength)),
          statRow("散开范围", `${g.radius}%（按短边）`),
          statRow("参与亮度", g.threshold === 0 ? "全部" : `亮于 ${Math.round(g.threshold * 100)}%`),
          statRow("原图", `${ws.doc.width} × ${ws.doc.height}`),
        );
      }

      const resetBtn = ghostBtn("去掉光晕", () => {
        Object.assign(ws.glow, DEFAULT);
        syncSliders();
        ws.render();
        syncPresets();
        syncInfo();
      });

      const exportBtn = primaryBtn("带光晕导出", () => {
        if (!ws.doc) return;
        if (isIdentity(ws.glow)) {
          ws.toast("光晕强度是 0，跟直接导出没区别", { type: "error", ttl: 4000 });
          return;
        }
        ws.export({ format: opts.format, quality: opts.quality, suffix: "glow" });
      });

      const onLoad = () => { syncSliders(); syncInfo(); syncPresets(); };
      const offLoad = ws.on("load", onLoad);
      const offSelect = ws.on("select", onLoad);
      // 撤销会把状态对象换掉，滑杆得重新读一次
      const offHist = ws.on("history", onLoad);

      onLoad();

      return {
        nodes: [
          group("预设", presetBox, resetBtn),
          group("调整",
            field("强度", strength.input, strength.out),
            field("散开范围", radius.input, radius.out),
            field("参与亮度", threshold.input, threshold.out),
            hint("阈值是分界线：高于它的像素才发光。想只要高光发光就往上调，想要整幅发飘就往下调 —— 调到 0 就是柔焦。"),
          ),
          group("输出格式", fmtSeg, qualityField),
          group("结果", info,
            hint("光晕排在锐化之后、移轴之前：先把细节反差定下来，才知道哪里算亮；散光成在景深之前才像一次成像。"),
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
