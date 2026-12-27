// 色阶：三个点把画面的输入范围重新映射到 0–255 —— 黑场、白场、灰场。
// 和曲线分工不同：曲线是"设计"（想让它怎么弯），色阶是"校准"（把范围用干净）。
//
// 面板按通道分开做：偏色的本质就是某个通道没占满动态范围，
// 所以红绿蓝三根直方图能各自拉黑白的这个面板，同时也是一个校色工具。

import { el } from "../../ui/dom.js";
import { makeCanvas, ctx2d } from "../../core/encode.js";
import { computeHistogram, percentile } from "../../core/histogram.js";
import {
  DEFAULT,
  CHANNELS,
  CHANNEL_LABELS,
  PRESETS,
  MIN_GAMMA,
  MAX_GAMMA,
  autoEntry,
  entryOf,
  isIdentity,
  normalize,
} from "../../core/levels.js";
import { currentCanvas } from "../workspace.js";
import { field, group, primaryBtn, ghostBtn, statRow, hint, chips, seg, formatSeg, slider } from "../controls.js";

const SAMPLE_EDGE = 720; // 统计用采样边长：够看清分布，又不会每换一张图都卡一下
const HIST_W = 256;
const HIST_H = 96;

const clone = (v) => structuredClone(v);

/** 把某个通道的直方图画出来，并标上当前的黑白场。 */
function histCanvas(hist, channel, entry) {
  const canvas = makeCanvas(HIST_W, HIST_H + 12);
  const ctx = ctx2d(canvas);
  ctx.fillStyle = "#0e1118";
  ctx.fillRect(0, 0, HIST_W, HIST_H + 12);

  const data = channel === "rgb" ? hist.lum : hist[channel];
  // 用对数压一下：不压的话一根尖峰会把其余所有柱子压成一条线
  let peak = 0;
  for (let i = 0; i < 256; i++) peak = Math.max(peak, data[i]);
  const scale = Math.log1p(peak) || 1;

  ctx.fillStyle = channel === "rgb" ? "rgba(198,208,226,.85)" : channel === "r" ? "rgba(255,86,86,.85)" : channel === "g" ? "rgba(86,226,140,.85)" : "rgba(96,150,255,.85)";
  for (let i = 0; i < 256; i++) {
    const h = (Math.log1p(data[i]) / scale) * (HIST_H - 3);
    if (h <= 0) continue;
    ctx.fillRect(i, HIST_H - h, 1, h);
  }

  // 黑场白场：两条竖线 + 中间被切掉的部分压暗，让人一眼看出"这段不要了"
  const bx = Math.max(0, Math.min(HIST_W - 1, entry.black));
  const wx = Math.max(0, Math.min(HIST_W - 1, entry.white));
  ctx.fillStyle = "rgba(8,10,16,.62)";
  ctx.fillRect(0, 0, bx, HIST_H);
  ctx.fillRect(wx + 1, 0, HIST_W - wx - 1, HIST_H);
  ctx.strokeStyle = "rgba(255,255,255,.72)";
  ctx.lineWidth = 1;
  for (const x of [bx, wx]) {
    ctx.beginPath();
    ctx.moveTo(x + 0.5, 0);
    ctx.lineTo(x + 0.5, HIST_H);
    ctx.stroke();
  }

  // 底部刻度：0 / 四分位 / 中位 / 四分位 / 255
  ctx.fillStyle = "#8d97ab";
  ctx.font = "9px system-ui, sans-serif";
  ctx.textBaseline = "top";
  ctx.fillText("0", 2, HIST_H + 2);
  const mid = String(percentile(data, 0.5));
  ctx.fillText(mid, HIST_W / 2 - ctx.measureText(mid).width / 2, HIST_H + 2);
  ctx.fillText("255", HIST_W - 20, HIST_H + 2);
  return canvas;
}

export function levelsPanel(ws) {
  return {
    title: "色阶",
    desc: "把画面的暗部和亮部各切掉一点，让剩下的范围铺满 0–255。发灰的、隔着玻璃拍的、偏色的，先用这一步拉正，再谈曲线和调色。",
    build() {
      // 不能缓存成常量：撤销会把 ws.levels 换成快照里的新对象
      let lv = ws.levels;
      let ch = "rgb";
      let hist = null; // { r,g,b,lum }，按图缓存；拖滑杆时不重算
      const head = el("div.lv-head");
      const stats = el("div.stats");

      const entryNow = () => entryOf(lv[ch]);

      const blackSlider = slider({
        min: 0, max: 254, step: 1, value: entryNow().black,
        format: (v) => String(v),
        onInput: (v) => { lv[ch].black = v; apply(); },
      });
      const whiteSlider = slider({
        min: 1, max: 255, step: 1, value: entryNow().white,
        format: (v) => String(v),
        onInput: (v) => { lv[ch].white = v; apply(); },
      });
      const gammaSlider = slider({
        min: Math.round(MIN_GAMMA * 100), max: 400, step: 5, value: Math.round(entryNow().gamma * 100),
        format: (v) => (v / 100).toFixed(2),
        onInput: (v) => { lv[ch].gamma = v / 100; apply(); },
      });

      let fmt = "jpeg";
      let quality = 0.92;
      const formatBox = formatSeg(["jpeg", "png", "webp"], fmt, (f) => {
        fmt = f;
        qualityField.hidden = f === "png";
      });
      const qualitySlider = slider({
        min: 60, max: 95, step: 1, value: 92,
        format: (v) => `${v}%`,
        onInput: (v) => { quality = v / 100; },
      });
      const qualityField = field("质量", qualitySlider.input, qualitySlider.out);

      /** 采样：把色阶本身关掉再画，否则统计到的是"已经被拉过一遍"的分布。 */
      function sampleData() {
        const saved = ws.levels;
        ws.levels = clone(DEFAULT);
        try {
          const canvas = currentCanvas(ws, SAMPLE_EDGE);
          const img = ctx2d(canvas).getImageData(0, 0, canvas.width, canvas.height);
          return { data: img.data, width: canvas.width, height: canvas.height };
        } finally {
          ws.levels = saved;
        }
      }

      function ensureHist() {
        if (hist || !ws.doc) return;
        const s = sampleData();
        hist = computeHistogram(s.data, s.width, s.height);
      }

      function syncSliders() {
        const e = entryNow();
        blackSlider.set(e.black);
        whiteSlider.set(e.white);
        gammaSlider.set(Math.round(e.gamma * 100));
      }

      function paintHead() {
        if (!hist) {
          head.replaceChildren(el("p.hint", { text: "先选一张图片，这里会画出它的直方图。" }));
          return;
        }
        head.replaceChildren(histCanvas(hist, ch, entryNow()));
      }

      function matchPreset() {
        const o = normalize(lv).rgb;
        const hit = PRESETS.find((p) => p.rgb.black === o.black && p.rgb.white === o.white && Math.abs(p.rgb.gamma - o.gamma) < 0.005);
        return hit ? hit.key : null;
      }

      const presetBox = chips(PRESETS.map((p) => [p.key, p.label]), "none", (key) => {
        const p = PRESETS.find((x) => x.key === key);
        // 预设只动主通道：分通道是校色，一按预设就把它抹掉会让人白调
        lv.rgb = { ...p.rgb };
        if (ch === "rgb") syncSliders();
        apply();
      });

      const chanBox = seg(CHANNEL_LABELS, ch, (key) => {
        ch = key;
        syncSliders();
        paintHead();
        syncInfo();
      });

      /**
       * 自动拉一次。
       * perChannel 为 true 时红绿蓝各拉各的（顺带校色偏），否则只拉主通道。
       * 默认只拉主通道：分通道各拉各的，等于把三个通道分别映射到满量程，
       * 一张本来就中性的图会被拉出彩色 —— 天空偏紫、皮肤发绿那种。要校色偏得自己选。
       */
      function runAuto(perChannel) {
        if (!ws.doc) return;
        const s = sampleData();
        const auto = autoEntry(s.data, s.width, s.height, 0.005);
        lv.rgb = auto.rgb;
        if (perChannel) {
          lv.r = auto.r;
          lv.g = auto.g;
          lv.b = auto.b;
        }
        syncSliders();
        apply();
        ws.status.done(perChannel ? "已按分位数拉满三个通道，顺带校了色偏" : "已按分位数拉满主通道");
      }

      function syncInfo() {
        if (!ws.doc) {
          stats.replaceChildren(statRow("提示", "先选一张图片"));
          return;
        }
        const e = entryNow();
        const out = ws.preview?.out ?? { width: 0, height: 0 };
        const label = CHANNEL_LABELS.find(([k]) => k === ch)?.[1] ?? ch;
        stats.replaceChildren(
          statRow("正在调", label),
          statRow("黑场 / 白场", `${e.black} / ${e.white}`),
          statRow("灰场", e.gamma.toFixed(2)),
          statRow("输出尺寸", isIdentity(lv) ? "跟原图一样" : `${out.width} × ${out.height}`),
        );
      }

      function apply() {
        presetBox.set(matchPreset());
        paintHead();
        syncInfo();
        ws.render();
      }

      const exportBtn = primaryBtn("按色阶导出", async () => {
        if (!ws.doc) return;
        if (isIdentity(lv)) {
          ws.toast("黑白场和灰场都没动，跟直接导出没区别", { type: "error", ttl: 4000 });
          return;
        }
        exportBtn.disabled = true;
        ws.status.show("正在导出…");
        try {
          await ws.export({ format: fmt, quality, suffix: "levels" });
        } catch (err) {
          ws.toast(`导出失败：${err.message}`, { type: "error" });
          ws.status.error("导出失败");
        } finally {
          exportBtn.disabled = false;
        }
      });

      const resetBtn = ghostBtn("恢复原样", () => {
        lv.rgb = { ...DEFAULT.rgb };
        lv.r = { ...DEFAULT.r };
        lv.g = { ...DEFAULT.g };
        lv.b = { ...DEFAULT.b };
        syncSliders();
        apply();
      });

      function onImage() {
        lv = ws.levels;
        hist = null;
        ensureHist();
        syncSliders();
        presetBox.set(matchPreset());
        paintHead();
        syncInfo();
      }

      const autoBtn = ghostBtn("自动拉黑场白场", () => runAuto(false));
      const autoColorBtn = ghostBtn("连色偏一起校", () => runAuto(true));

      const off1 = ws.on("load", onImage);
      const off2 = ws.on("select", onImage);
      const off3 = ws.on("history", () => {
        lv = ws.levels;
        syncSliders();
        presetBox.set(matchPreset());
        paintHead();
        syncInfo();
      });

      syncSliders();
      ensureHist();
      paintHead();
      syncInfo();

      return {
        nodes: [
          group("直方图", head, chanBox,
            hint("灰线之间是要留下的部分，外面压暗的是被切掉的。切换通道就能看到偏色：三条分布长度差得多，说明必须分通道各拉一次。")),
          group("预设", presetBox),
          group("输入范围",
            field("黑场", blackSlider.input, blackSlider.out),
            field("白场", whiteSlider.input, whiteSlider.out),
            hint("黑场是把这一点压成纯黑，白场是抬成纯白。宁可少切：切多了高光细节就真的没了。")),
          group("灰场",
            field("中间调", gammaSlider.input, gammaSlider.out),
            hint("只弯腰中间调：大于 1 提亮、小于 1 压暗，黑场白场的端点不动。")),
          group("自动", autoBtn, autoColorBtn,
            hint("第一个只拉主通道，画面不会串色；第二个红绿蓝各拉各的，偏色的图能一下校回来，本来中性的图会被拉出彩。")),
          group("输出", formatBox, qualityField),
          group("结果", stats),
          group("带走", exportBtn, resetBtn),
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
