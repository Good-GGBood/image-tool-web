// 色相：整图旋转，或者只挪某一个颜色的区间。
// 参数存在 ws.hue 上（跟调色、曲线一样属于"工作区状态"），预览与导出都读它。

import { el } from "../../ui/dom.js";
import { MAX_ROTATE, isIdentity } from "../../core/hue.js";
import { field, group, chips, slider, formatSeg, primaryBtn, ghostBtn, statRow, hint } from "../controls.js";

// 区间预设：center 取那类事物的典型色相，range 是"还能算它"的宽容度
const BANDS = [
  ["red", "红", 0],
  ["orange", "橙", 30],
  ["yellow", "黄", 58],
  ["green", "绿", 120],
  ["cyan", "青", 190],
  ["blue", "蓝", 220],
  ["purple", "紫", 280],
];

export function huePanel(ws) {
  return {
    title: "色相",
    desc: "整图转色相，或者只把某一种颜色挪走 —— 换掉背景那一大块红，草地和皮肤都不动。",
    build() {
      const opts = { format: "jpeg", quality: 0.9 };
      const hue = ws.hue;
      const info = el("div.stats");

      const rotate = slider({
        min: -MAX_ROTATE, max: MAX_ROTATE, step: 1, value: hue.rotate,
        format: (v) => `${v}°`,
        onInput: (v) => { hue.rotate = v; ws.render(); syncInfo(); },
      });

      // band 只在开着的时候存在：null 表示"只转色相，不挑颜色"
      const bandOn = chips([["off", "不挑颜色"], ["on", "只挪一种"]], "off", (key) => {
        hue.band = key === "on"
          ? { center: 0, range: 24, shift: 0, feather: 12 }
          : null;
        syncBand();
        ws.render();
        syncInfo();
      });

      const centerSeg = chips(BANDS.map(([key, label, deg]) => [key, label]), "red", (key) => {
        const hit = BANDS.find((b) => b[0] === key);
        if (!hue.band) return;
        hue.band.center = hit[2];
        ws.render();
        syncInfo();
      });

      const band = hue.band ?? { range: 24, shift: 0, feather: 12 };
      const range = slider({
        min: 2, max: 60, value: band.range, format: (v) => `±${v}°`,
        onInput: (v) => { if (!hue.band) return; hue.band.range = v; ws.render(); syncInfo(); },
      });
      const shift = slider({
        min: -180, max: 180, step: 1, value: band.shift, format: (v) => `${v}°`,
        onInput: (v) => { if (!hue.band) return; hue.band.shift = v; ws.render(); syncInfo(); },
      });
      const feather = slider({
        min: 0, max: 40, value: band.feather, format: (v) => (v === 0 ? "硬边" : `${v}° 过渡`),
        onInput: (v) => { if (!hue.band) return; hue.band.feather = v; ws.render(); },
      });

      const bandBox = el("div", {}, centerSeg, field("区间", range.input, range.out), field("挪多少", shift.input, shift.out), field("过渡", feather.input, feather.out));

      function syncBand() {
        const on = Boolean(hue.band);
        bandBox.hidden = !on;
        bandBox.style.opacity = on ? "" : ".45";
        bandOn.set(on ? "on" : "off");
        if (!on) return;
        range.set(hue.band.range);
        shift.set(hue.band.shift);
        feather.set(hue.band.feather);
        const hit = BANDS.find((b) => b[2] === hue.band.center);
        centerSeg.set(hit ? hit[0] : null);
      }

      function syncInfo() {
        if (!ws.doc) {
          info.replaceChildren(statRow("提示", "先选一张图片"));
          return;
        }
        const rows = [statRow("整图旋转", hue.rotate ? `${hue.rotate}°` : "不动")];
        if (hue.band) {
          const label = BANDS.find((b) => b[2] === hue.band.center)?.[1] ?? `${hue.band.center}°`;
          rows.push(statRow("挑出的颜色", `${label} ±${hue.band.range}°`));
          rows.push(statRow("挪多少", `${hue.band.shift}°`));
        } else {
          rows.push(statRow("挑出的颜色", "不挑（整张一起转）"));
        }
        rows.push(statRow("输出尺寸", `${ws.preview.out.width} × ${ws.preview.out.height}`));
        info.replaceChildren(...rows);
      }

      const quality = slider({
        min: 60, max: 95, value: Math.round(opts.quality * 100), format: (v) => `${v}%`,
        onInput: (v) => { opts.quality = v / 100; },
      });
      const qualityField = field("质量", quality.input, quality.out);
      const fmtSeg = formatSeg(["jpeg", "png", "webp"], opts.format, (f) => {
        opts.format = f;
        qualityField.hidden = f === "png";
      });
      qualityField.hidden = opts.format === "png";

      const resetBtn = ghostBtn("全部归零", () => {
        hue.rotate = 0;
        hue.band = null;
        rotate.set(0);
        syncBand();
        ws.render();
        syncInfo();
      });

      const exportBtn = primaryBtn("按色相导出", async () => {
        if (!ws.doc) return;
        if (isIdentity(hue)) {
          ws.toast("色相一点没动，跟直接导出没区别", { type: "error", ttl: 4000 });
          return;
        }
        exportBtn.disabled = true;
        try {
          await ws.export({ ...opts, suffix: "hue" });
        } finally {
          exportBtn.disabled = false;
        }
      });

      const onImage = () => { syncBand(); syncInfo(); };
      const off1 = ws.on("load", onImage);
      const off2 = ws.on("select", onImage);
      const off3 = ws.on("preview", syncInfo);
      syncBand();
      syncInfo();

      return {
        nodes: [
          group("旋转", field("色相", rotate.input, rotate.out), hint("整张图的颜色绕色环转。180° 是互补色：红变青、绿变品红。")),
          group("只挪一种", bandOn, bandBox, hint("挑出色环上一段，把这段里面的颜色单独推走。饱和度太低的（灰、黑、白）不参与，否则会把中性色带出彩噪。")),
          group("输出格式", fmtSeg, qualityField),
          group("尺寸", info),
          group("带走", exportBtn, resetBtn, hint("色相跟调色、曲线一样是全局效果：预览按缩略图算，导出才按原尺寸重算一遍。")),
        ],
        dispose() { off1(); off2(); off3(); },
      };
    },
  };
}
