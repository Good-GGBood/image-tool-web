// 局部对比（CLAHE）：把画面切成小格分别拉直方图，暗部与亮部的细节一起出来。
// 参数存在 ws.clahe 上，预览与导出都读它，所以这里只管滑杆。

import { el } from "../../ui/dom.js";
import { DEFAULT, TILES, CLIPS } from "../../core/clahe.js";
import { field, group, chips, slider, formatSeg, primaryBtn, ghostBtn, statRow, hint } from "../controls.js";

// [键, 标签, 强度, 格数, 削峰]
const PRESETS = [
  ["off", "不处理", 0, 8, 8],
  ["mild", "轻一点", 0.35, 8, 6],
  ["fog", "去雾", 0.7, 8, 8],
  ["strong", "拉满", 1, 16, 16],
];

const fmtStrength = (v) => (v === 0 ? "不动" : `${Math.round(v * 100)}%`);

export function clahePanel(ws) {
  return {
    title: "局部对比",
    desc: "把画面切块分别拉直方图，暗部和亮部的细节一起出来。和「调色」的对比度不是一回事：那个是整体拉，这个是各块自己拉。",
    build() {
      const opts = { format: "jpeg", quality: 0.92 };
      const cl = ws.clahe;
      const info = el("div.stats");

      const strength = slider({
        min: 0, max: 100, value: Math.round(cl.strength * 100), format: (v) => (v === 0 ? "不动" : `${v}%`),
        onInput: (v) => { cl.strength = v / 100; ws.render(); syncPresets(); syncInfo(); },
      });

      const tilesBox = chips(TILES.map((n) => [String(n), `${n} 格`]), String(cl.tiles), (key) => {
        cl.tiles = Number(key);
        ws.render();
        syncPresets();
        syncInfo();
      });

      const clipBox = chips(CLIPS.map((n) => [String(n), String(n)]), String(cl.clip), (key) => {
        cl.clip = Number(key);
        ws.render();
        syncPresets();
        syncInfo();
      });

      const presetBox = chips(PRESETS.map(([key, label]) => [key, label]), "off", (key) => {
        const [, , s, t, c] = PRESETS.find((x) => x[0] === key);
        cl.strength = s;
        cl.tiles = t;
        cl.clip = c;
        syncControls();
        ws.render();
        syncPresets();
        syncInfo();
      });

      function syncControls() {
        strength.set(Math.round(cl.strength * 100));
        tilesBox.set(String(cl.tiles));
        clipBox.set(String(cl.clip));
      }

      function syncPresets() {
        const hit = PRESETS.find(([, , s, t, c]) => Math.abs(s - cl.strength) < 0.005 && t === cl.tiles && c === cl.clip);
        presetBox.set(hit ? hit[0] : null);
      }

      const resetBtn = ghostBtn("恢复原图", () => {
        Object.assign(cl, DEFAULT);
        syncControls();
        ws.render();
        syncPresets();
        syncInfo();
      });

      const q = slider({ min: 30, max: 95, value: 92, format: (v) => `${v}%`, onInput: (v) => { opts.quality = v / 100; } });
      const qualityField = field("质量", q.input, q.out);
      const fmtSeg = formatSeg(["jpeg", "png", "webp", "avif"], opts.format, (f) => {
        opts.format = f;
        qualityField.hidden = f === "png";
      });
      qualityField.hidden = opts.format === "png";

      function syncInfo() {
        if (!ws.doc) { info.replaceChildren(statRow("提示", "先选一张图片")); return; }
        const mp = (ws.doc.width * ws.doc.height) / 1e6;
        info.replaceChildren(
          statRow("状态", cl.strength ? `强度 ${fmtStrength(cl.strength)}` : "未改动"),
          statRow("切块", `${cl.tiles} × ${cl.tiles} = ${cl.tiles * cl.tiles} 格`),
          statRow("削峰", `限度 ${cl.clip}（越小越保守）`),
          statRow("原图", `${ws.doc.width} × ${ws.doc.height} · ${mp.toFixed(1)}MP`),
          // 逐像素跑，12MP 大约半秒；预览只在 1600px 以内算，所以拖滑杆不卡
          ...(mp > 8 ? [statRow("提示", "这张超过 8MP，导出时这一步要花半秒左右")] : []),
        );
      }

      const exportBtn = primaryBtn("调完下载", () => ws.export({ format: opts.format, quality: opts.quality, suffix: "clahe" }));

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
            field("强度", strength.input, strength.out),
            hint("强度是插值：50% 就是原图与全强度之间的一半。整图调色拉对比会把整片压成黑或白，这个不会。"),
          ),
          group("切块",
            field("格数", tilesBox),
            field("削峰", clipBox),
            hint("格越多越照顾局部，也越容易把噪点当细节顶出来。削峰限度管的就是这件事：限度小，对比强的格子不会被拉满。"),
          ),
          group("输出格式", fmtSeg, qualityField),
          group("结果", info, hint("这一步在调色之后、锐化之前 —— 先把暗部层次拉出来，锐化才不会去放大噪声。"), exportBtn),
        ],
        dispose() {
          offLoad();
          offSelect();
        },
      };
    },
  };
}
