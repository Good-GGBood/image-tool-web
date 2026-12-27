// 天气：雨、雪、雾三种叠加。
// 三种都是同一个套路 —— 先造一张覆盖平面，再按平面把像素往白里推。区别只在平面怎么造：
// 雨是一条条斜线，雪是一个个圆点，雾是一大片噪声。所以面板只有一个「种类」切换加
// 几个共用滑杆，不做三套互不相干的界面。
// 平面取最大值而不是相加：雨丝重叠的地方相加会顶到死白，看着像一层白膜。

import { el } from "../../ui/dom.js";
import { DEFAULT, MAX_ANGLE, MODES, isIdentity } from "../../core/weather.js";
import { field, group, seg, slider, formatSeg, primaryBtn, ghostBtn, statRow, hint } from "../controls.js";

const LABEL = new Map(MODES);
const fmtAmount = (v) => (v > 0 ? `强度 ${v}` : "不加");

export function weatherPanel(ws) {
  return {
    title: "天气",
    desc: "给画面加一场雨、一场雪或者一片雾。雨是斜线、雪是圆点、雾是成片的噪声，都按坐标算出来，同一组参数永远是同一场天气。",
    build() {
      const opts = { format: "jpeg", quality: 0.9 };
      const w = ws.weather;
      const info = el("div.stats");

      const kindSeg = seg(MODES, w.kind, (v) => {
        w.kind = v;
        ws.render();
        syncInfo();
      });

      const strength = slider({
        min: 0, max: 100, value: w.strength, format: fmtAmount,
        onInput: (v) => { w.strength = v; ws.render(); syncInfo(); },
      });
      const density = slider({
        min: 0, max: 100, value: w.density, format: (v) => `${v}%`,
        onInput: (v) => { w.density = v; ws.render(); syncInfo(); },
      });
      const size = slider({
        min: 0, max: 100, value: w.size, format: (v) => `${v}%`,
        onInput: (v) => { w.size = v; ws.render(); syncInfo(); },
      });
      const angle = slider({
        min: -MAX_ANGLE, max: MAX_ANGLE, value: w.angle, format: (v) => `${v}°`,
        onInput: (v) => { w.angle = v; ws.render(); syncInfo(); },
      });
      const seed = slider({
        min: 1, max: 99, value: w.seed, format: (v) => `第 ${v} 场`,
        onInput: (v) => { w.seed = v; ws.render(); syncInfo(); },
      });

      function syncSliders() {
        kindSeg.set(w.kind);
        strength.set(w.strength);
        density.set(w.density);
        size.set(w.size);
        angle.set(w.angle);
        seed.set(w.seed);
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
          statRow("状态", isIdentity(w) ? "未改动" : `${LABEL.get(w.kind)} · 强度 ${w.strength}`),
          statRow("疏密", `${w.density}%（雨丝条数 / 雪片个数随它变）`),
          statRow("大小", `${w.size}%（雨丝更长 / 雪片更大）`),
          statRow("原图", `${ws.doc.width} × ${ws.doc.height}`),
        );
      }

      const resetBtn = ghostBtn("不下雨了", () => {
        Object.assign(w, DEFAULT, { kind: w.kind });
        syncSliders();
        ws.render();
        syncInfo();
      });

      const exportBtn = primaryBtn("带上天气下载", () => {
        if (!ws.doc) return;
        if (isIdentity(w)) {
          ws.toast("强度是 0，跟直接导出没区别", { type: "error", ttl: 4000 });
          return;
        }
        ws.export({ format: opts.format, quality: opts.quality, suffix: "weather" });
      });

      const onLoad = () => { syncSliders(); syncInfo(); };
      const offLoad = ws.on("load", onLoad);
      const offSelect = ws.on("select", onLoad);
      const offHist = ws.on("history", () => { syncSliders(); syncInfo(); });

      if (ws.doc) onLoad();
      else syncInfo();

      return {
        nodes: [
          group("天气", kindSeg),
          group("调整",
            field("强度", strength.input, strength.out),
            field("疏密", density.input, density.out),
            field("大小", size.input, size.out),
            field("角度", angle.input, angle.out),
            field("样式", seed.input, seed.out),
            hint("角度只对雨和雪有用：雾是成片的，歪着下看不出来。"),
          ),
          group("输出格式", fmtSeg, qualityField),
          group("尺寸", info,
            hint("天气排在颗粒之后、抖动减色之前：先有落在画面上的雨雪，再谈最后留几种颜色。"),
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
