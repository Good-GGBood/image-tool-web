// 移轴虚化：一条清晰的带子，两头渐虚。真实的移轴镜头靠倾斜像平面把景深压成一条缝，
// 拍高楼会变成微缩模型。
// 参数存在 ws.tilt 上（跟调色、颗粒一样属于"工作区状态"），预览与导出都读它 ——
// 如果只在面板里存一份局部副本，拖滑杆时画布不会有任何反应。

import { MAX_BLUR, PRESETS, isIdentity } from "../../core/tilt.js";
import { outputSize } from "../../core/transform.js";
import { el } from "../../ui/dom.js";
import { field, group, slider, chips, formatSeg, primaryBtn, ghostBtn, hint, statRow } from "../controls.js";

const FORMATS = ["jpeg", "png", "webp"];

export function tiltPanel(ws) {
  return {
    title: "移轴虚化",
    desc: "留一条清晰的带子，两头渐虚 —— 拍高楼会变成微缩模型。带子的方向、宽度、过渡都能调。",
    build() {
      const opts = { format: "jpeg", quality: 0.9 };
      const t = ws.tilt;
      const stats = el("div.stats");

      const amount = slider({
        min: 0, max: MAX_BLUR, step: 1, value: t.amount,
        format: (v) => (v ? `${v}px` : "不虚"),
        onInput: (v) => { t.amount = v; markCustom(); ws.render(); },
      });
      const focus = slider({
        min: 0, max: 95, step: 1, value: Math.round(t.focus * 100),
        format: (v) => `${v}%`,
        onInput: (v) => { t.focus = v / 100; markCustom(); ws.render(); },
      });
      const feather = slider({
        min: 1, max: 100, step: 1, value: Math.round(t.feather * 100),
        format: (v) => `${v}%`,
        onInput: (v) => { t.feather = v / 100; markCustom(); ws.render(); },
      });
      const angle = slider({
        min: 0, max: 180, step: 1, value: t.angle,
        format: (v) => (v === 0 ? "横向带（上下虚）" : v === 90 ? "竖向带（左右虚）" : `${v}°`),
        onInput: (v) => { t.angle = v; markCustom(); ws.render(); },
      });

      const presetBox = chips(PRESETS.map((p) => [p.key, p.label]), "none", (key) => {
        const p = PRESETS.find((x) => x.key === key);
        if (!p) return;
        Object.assign(t, { amount: p.amount, focus: p.focus, feather: p.feather, angle: p.angle });
        syncSliders();
        presetBox.set(key);
        syncInfo();
        ws.render();
      });

      const quality = slider({
        min: 60, max: 95, value: Math.round(opts.quality * 100),
        format: (v) => `${v}%`,
        onInput: (v) => { opts.quality = v / 100; },
      });
      const qualityField = field("质量", quality.input, quality.out);
      const fmtSeg = formatSeg(FORMATS, opts.format, (f) => {
        opts.format = f;
        qualityField.hidden = f === "png";
        syncInfo();
      });
      qualityField.hidden = opts.format === "png";

      function syncSliders() {
        amount.set(t.amount);
        focus.set(Math.round(t.focus * 100));
        feather.set(Math.round(t.feather * 100));
        angle.set(t.angle);
      }

      // 手动拖过的参数一般不等于任何预设，高亮就取消 —— 别让人以为还在用那个预设
      function markCustom() {
        const same = PRESETS.find(
          (p) => p.amount === t.amount && Math.abs(p.focus - t.focus) < 0.005
            && Math.abs(p.feather - t.feather) < 0.005 && p.angle === t.angle,
        );
        presetBox.set(same ? same.key : null);
        syncInfo();
      }

      function syncInfo() {
        if (!ws.doc) {
          stats.replaceChildren(statRow("提示", "先选一张图片"));
          return;
        }
        const out = outputSize(ws.state);
        stats.replaceChildren(
          statRow("最虚处", t.amount ? `半径 ${t.amount}px（叠三次模糊，看着约 ${Math.round(t.amount * 1.5)}px）` : "整张都清楚"),
          statRow("带子方向", t.angle === 0 ? "横向" : t.angle === 90 ? "竖向" : `${t.angle}°`),
          statRow("清晰的带子", `占画面 ${Math.round(t.focus * 100)}%，再往外 ${Math.round(t.feather * 100)}% 渐虚`),
          statRow("输出尺寸", `${out.width} × ${out.height}`),
        );
      }

      const exportBtn = primaryBtn("虚化并下载", async () => {
        if (isIdentity(t)) {
          ws.toast("虚化半径是 0，跟直接导出没区别", { type: "error", ttl: 4000 });
          return;
        }
        await ws.export({ format: opts.format, quality: opts.quality, tilt: { ...t }, suffix: "tilt" });
      });
      const resetBtn = ghostBtn("全部清除", () => {
        Object.assign(t, { amount: 0, focus: 0.18, feather: 0.24, angle: 0 });
        syncSliders();
        presetBox.set("none");
        syncInfo();
        ws.render();
      });

      const onImage = () => { syncInfo(); ws.render(); };
      const off1 = ws.on("load", onImage);
      const off2 = ws.on("select", onImage);
      // 撤销之后滑杆要跟着回去
      const off3 = ws.on("history", () => { syncSliders(); syncInfo(); });

      // 进面板时按当前工作区状态回填预设高亮：从别处撤销过来，参数可能已经不是"不虚"
      (function syncInitial() {
        const same = PRESETS.find(
          (p) => p.amount === t.amount && Math.abs(p.focus - t.focus) < 0.005
            && Math.abs(p.feather - t.feather) < 0.005 && p.angle === t.angle,
        );
        presetBox.set(same ? same.key : null);
      })();
      syncInfo();

      return {
        nodes: [
          group("虚化强度", field("半径", amount.input, amount.out),
            hint("半径越大越虚。整张图要跑三趟盒式模糊：600 万像素导出要等一两秒，预览里画的是缩图。")),
          group("焦点带", field("带子宽度", focus.input, focus.out), field("过渡", feather.input, feather.out),
            hint("带子里是清楚的，带子外面按过渡宽度渐虚。过渡设 1% 就是一条硬边。")),
          group("方向", field("角度", angle.input, angle.out),
            hint("0° 是横向带（上下虚），90° 是竖向带（左右虚）。带子对折对称，180° 和 0° 是同一条。")),
          group("预设", presetBox),
          group("输出格式", fmtSeg, qualityField),
          group("结果", stats),
          group("带走", exportBtn, resetBtn, hint("移轴虚化排在锐化之后、颗粒和水印之前：它是镜头效果，水印和颗粒应当压在上面。")),
        ],
        dispose() {
          off1();
          off2();
          off3();
        },
      };
    },
  };
}
