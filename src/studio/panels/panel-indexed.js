import { chips, field, formatSeg, ghostBtn, group, hint, primaryBtn, seg, slider, statRow } from "../controls.js";
import { el } from "../../ui/dom.js";
import {
  COLOR_STEPS,
  DEFAULT,
  MODES,
  buildPalette,
  indexedColor,
  isIdentity,
  normalize,
} from "../../core/indexed.js";

const SAMPLE = 264;
const SAMPLE_H = 176;
const SCALE = 2;
const DEMO = { ...DEFAULT, amount: 100 };

/**
 * 小样要有三样东西，减色的效果才看得出来：
 * 一段连续渐变（看色带）、一块平涂（看它不会被切碎）、一圈纯色（看调色板会不会偏心）。
 */
function paintSource() {
  const w = SAMPLE * SCALE;
  const h = SAMPLE_H * SCALE;
  const img = new ImageData(w, h);
  const d = img.data;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const u = x / w;
      const v = y / h;
      // 主调：从左下暖橙渐变到右上冷蓝
      let r = Math.round(240 - u * 190);
      let g = Math.round(120 + v * 90 - u * 40);
      let b = Math.round(40 + u * 200);
      // 右下角压一块深色平涂：面积大、颜色单一，量化器不该把它切碎
      if (u > 0.62 && v > 0.6) {
        r = 36;
        g = 44;
        b = 58;
      }
      // 左上角一块饱和红，测试调色板会不会被大色块吃掉
      const dx = (u - 0.2) / 0.13;
      const dy = (v - 0.22) / 0.16;
      if (dx * dx + dy * dy < 1) {
        r = 214;
        g = 38;
        b = 46;
      }
      d[i] = Math.max(0, Math.min(255, r));
      d[i + 1] = Math.max(0, Math.min(255, g));
      d[i + 2] = Math.max(0, Math.min(255, b));
      d[i + 3] = 255;
    }
  }
  return img;
}

export function indexedPanel(ws) {
  return {
    title: "索引色",
    desc: "把整幅图减到指定种颜色：调色板由这张图自己算出来，不是等距网格；再按这块板重画一遍。",
    build() {
      let pc = { ...ws.indexed };
      let fmt = "png";
      let quality = 0.92;
      const source = paintSource();

      const sample = el("canvas.px-pic");
      sample.width = SAMPLE * SCALE;
      sample.height = SAMPLE_H * SCALE;
      sample.style.width = `${SAMPLE}px`;
      sample.style.height = `${SAMPLE_H}px`;

      const amount = slider({
        min: 0,
        max: 100,
        step: 1,
        value: pc.amount,
        format: (v) => (v === 0 ? "不动" : `${v}%`),
        onInput: (v) => {
          pc.amount = v;
          apply();
        },
      });

      const colors = slider({
        min: 2,
        max: 256,
        step: 1,
        value: pc.colors,
        format: (v) => `${v} 色`,
        onInput: (v) => {
          pc.colors = v;
          apply();
        },
      });

      const steps = seg(
        COLOR_STEPS.map((n) => [n, String(n)]),
        COLOR_STEPS.includes(pc.colors) ? pc.colors : 16,
        (v) => {
          pc.colors = Number(v);
          colors.set(pc.colors);
          apply();
        },
      );

      const mode = seg(
        MODES.map(([k, label]) => [k, label]),
        pc.mode,
        (v) => {
          pc.mode = v;
          apply();
        },
      );

      const qualitySlider = slider({
        min: 30,
        max: 95,
        step: 1,
        value: quality * 100,
        format: (v) => `${v}%`,
        onInput: (v) => {
          quality = v / 100;
        },
      });
      const qualityField = field("质量", qualitySlider.input, qualitySlider.out);

      const formatBox = formatSeg(["png", "jpeg", "webp"], fmt, (f) => {
        fmt = f;
        qualityField.hidden = f === "png";
      });
      qualityField.hidden = true;

      const swatches = el("div.ix-board");
      const info = el("div.stats");

      const exportBtn = primaryBtn("按这块板导出", () => {
        if (isIdentity(pc)) {
          ws.toast("强度是 0，还是原来那张");
          return;
        }
        ws.export({ format: fmt, quality, suffix: "indexed" });
      });

      const resetBtn = ghostBtn("换回原图", () => {
        pc = { ...DEFAULT };
        syncSliders();
        ws.indexed = { ...pc };
        apply();
      });

      function syncSliders() {
        amount.set(pc.amount);
        colors.set(pc.colors);
        steps.set(COLOR_STEPS.includes(pc.colors) ? pc.colors : 16);
        mode.set(pc.mode);
      }

      function syncInfo() {
        const n = normalize(pc);
        const run = isIdentity(pc) ? DEMO : n;
        const ctx = sample.getContext("2d");
        let result = { colors: 0, distinct: 0, rmse: 0, palette: [] };
        if (ctx) {
          const img = new ImageData(new Uint8ClampedArray(source.data), sample.width, sample.height);
          result = indexedColor(img.data, sample.width, sample.height, run);
          ctx.putImageData(img, 0, 0);
        }
        // 调色板色块：直接拿量化器算出来的那一块板，不重算
        const pal = result.palette.length ? result.palette : buildPalette(source.data, sample.width, sample.height, run.colors);
        swatches.replaceChildren(
          ...pal.map(([r, g, b]) => {
            const chip = el("span.ix-chip");
            chip.style.background = `rgb(${r}, ${g}, ${b})`;
            chip.title = `rgb(${r}, ${g}, ${b})`;
            return chip;
          }),
        );
        if (!ws.doc) {
          info.replaceChildren(statRow("输出尺寸", "还没有图"));
          return;
        }
        const modeLabel = MODES.find(([k]) => k === n.mode)?.[1] ?? n.mode;
        info.replaceChildren(
          statRow("状态", isIdentity(pc) ? "未改动" : `强度 ${n.amount}%`),
          statRow("颜色数", `${result.colors} 色（要的是 ${n.colors}）`),
          statRow("画面上剩", `${result.distinct} 种颜色`),
          statRow("均方根误差", `${result.rmse.toFixed(1)} / 255`),
          statRow("抖动方式", modeLabel),
          statRow("小样的面积", `${sample.width} × ${sample.height}`),
          statRow("输出尺寸", `${ws.doc.width} × ${ws.doc.height}`),
        );
      }

      function apply() {
        ws.indexed = { ...pc };
        syncInfo();
        ws.render();
      }

      function onImage() {
        pc = { ...ws.indexed };
        syncSliders();
        syncInfo();
      }

      const offLoad = ws.on("load", onImage);
      const offSelect = ws.on("select", onImage);
      const offHistory = ws.on("history", onImage);

      syncSliders();
      syncInfo();

      return {
        nodes: [
          group("小样", sample, hint("小样跑的是同一套参数。渐变看色带，深色方块看大色块会不会被切碎，红圆看小面积饱和色保不保得住。")),
          group("强度", field("强度", amount.input, amount.out), hint("强度拉满是纯减色，拉到一半是盖在原图上。")),
          group(
            "颜色",
            field("颜色数", colors.input, colors.out),
            steps,
            hint("调色板由这张图自己算：反复切「颜色最散」的那块色域，切到你要的个数。所以大片单色不会被切碎。"),
          ),
          group(
            "抖动",
            mode,
            hint("最近色最干净；希尔伯特抖动沿一条连续的曲线传误差，色块边界会交错，远处看更接近原色；蛇形是逐行反向的经典做法。"),
          ),
          group("调色板", swatches),
          group("输出格式", formatBox, qualityField),
          group("结果", info),
          group("带走", exportBtn, resetBtn),
        ],
        dispose() {
          offLoad();
          offSelect();
          offHistory();
        },
      };
    },
  };
}
