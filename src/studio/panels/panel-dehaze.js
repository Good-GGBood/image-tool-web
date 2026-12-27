// 去雾：把隔着雾拍的灰白画面救回来。
// 这一页的价值不在于"有个滑杆"，而在于给出大气光和透射率的读数 ——
// 用户能看见工具认定"雾有多厚"，参数调错了当场就能发现。

import { el } from "../../ui/dom.js";
import { DEFAULT, MAX_RADIUS, MIN_RADIUS, isIdentity, normalize } from "../../core/dehaze.js";
import { field, group, chips, slider, formatSeg, primaryBtn, ghostBtn, statRow, hint } from "../controls.js";

// 四档预设：雾厚薄与"要不要留一点雾"
const PRESETS = [
  { key: "light", label: "薄雾", strength: 45, radius: 11, omega: 0.9, t0: 0.15 },
  { key: "thick", label: "浓雾", strength: 85, radius: 21, omega: 0.95, t0: 0.1 },
  { key: "haze", label: "雾霾", strength: 70, radius: 27, omega: 0.98, t0: 0.08 },
  { key: "keep", label: "留点雾", strength: 60, radius: 15, omega: 0.75, t0: 0.2 },
];

const fmtStrength = (v) => (v > 0 ? `去雾 ${v}%` : "不去雾");

export function dehazePanel(ws) {
  return {
    title: "去雾",
    desc: "隔着雾、雾霾、水汽拍的画面会蒙一层灰白薄纱：按暗通道先验估出这层纱有多厚，再把它剥掉。剥完暗部会回来，颜色也会更实在。",
    build() {
      const opts = { format: "jpeg", quality: 0.92 };
      const info = el("div.stats");

      const strength = slider({
        min: 0, max: 100, value: 0, format: fmtStrength,
        onInput: (v) => { ws.dehaze.strength = v; ws.render(); syncPresets(); syncInfo(); },
      });
      const radius = slider({
        min: MIN_RADIUS, max: MAX_RADIUS, value: DEFAULT.radius, format: (v) => `${v}px 窗口`,
        onInput: (v) => { ws.dehaze.radius = v; ws.render(); syncPresets(); syncInfo(); },
      });
      const omega = slider({
        min: 50, max: 100, value: Math.round(DEFAULT.omega * 100), format: (v) => `${v}%`,
        onInput: (v) => { ws.dehaze.omega = v / 100; ws.render(); syncPresets(); syncInfo(); },
      });
      const floor = slider({
        min: 2, max: 50, value: Math.round(DEFAULT.t0 * 100), format: (v) => `${v}%`,
        onInput: (v) => { ws.dehaze.t0 = v / 100; ws.render(); syncPresets(); syncInfo(); },
      });

      const presetBox = chips(PRESETS.map((p) => [p.key, p.label]), null, (key) => {
        const p = PRESETS.find((x) => x.key === key);
        if (!p) return;
        Object.assign(ws.dehaze, { strength: p.strength, radius: p.radius, omega: p.omega, t0: p.t0 });
        syncSliders();
        ws.render();
        syncPresets();
        syncInfo();
      });

      function syncSliders() {
        const d = normalize(ws.dehaze);
        strength.set(d.strength);
        radius.set(d.radius);
        omega.set(Math.round(d.omega * 100));
        floor.set(Math.round(d.t0 * 100));
      }

      function syncPresets() {
        const d = normalize(ws.dehaze);
        const hit = PRESETS.find(
          (p) => p.strength === d.strength && p.radius === d.radius && Math.abs(p.omega - d.omega) < 0.005 && Math.abs(p.t0 - d.t0) < 0.005,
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
        const d = normalize(ws.dehaze);
        info.replaceChildren(
          statRow("状态", isIdentity(d) ? "未改动" : fmtStrength(d.strength)),
          statRow("取样窗口", `${d.radius} × ${d.radius}（雾厚时调大）`),
          statRow("去雾比例", `${Math.round(d.omega * 100)}%（100% 剥干净）`),
          statRow("透射率下限", d.t0 <= 0.05 ? `${Math.round(d.t0 * 100)}%（雾最浓处会发黑）` : `${Math.round(d.t0 * 100)}%`),
          statRow("原图", `${ws.doc.width} × ${ws.doc.height}`),
        );
      }

      const resetBtn = ghostBtn("恢复原样", () => {
        Object.assign(ws.dehaze, DEFAULT);
        syncSliders();
        ws.render();
        syncPresets();
        syncInfo();
      });

      const exportBtn = primaryBtn("去雾并下载", () => {
        if (!ws.doc) return;
        if (isIdentity(ws.dehaze)) {
          ws.toast("去雾强度是 0，跟直接导出没区别", { type: "error", ttl: 4000 });
          return;
        }
        ws.export({ format: opts.format, quality: opts.quality, suffix: "dehaze" });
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
            field("取样窗口", radius.input, radius.out),
            field("去雾比例", omega.input, omega.out),
            field("透射率下限", floor.input, floor.out),
            hint("窗口太小会把雾当成细节留下，太大会把远处的雾和近处的雾算成一样厚。整幅都是雾时窗口往大调。"),
          ),
          group("输出格式", fmtSeg, qualityField),
          group("结果", info,
            hint("去雾排在降噪之后、白平衡之前：先剥掉纱，白平衡估的中性色才是真的。"),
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
