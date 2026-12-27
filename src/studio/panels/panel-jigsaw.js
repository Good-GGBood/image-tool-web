import { chips, field, formatSeg, ghostBtn, group, hint, primaryBtn, seg, slider, statRow } from "../controls.js";
import { el } from "../../ui/dom.js";
import { DEFAULT, KINDS, PRESETS, gapPx, gridOf, isIdentity, jigsaw, normalize, presetOf } from "../../core/jigsaw.js";

const SAMPLE = 264;
const SAMPLE_H = 176;
const DEMO = { ...DEFAULT, amount: 100 };

// 小样要一眼看出「这是被切开的」：天空/太阳/两道山/一间小屋，块与块的颜色差得开，
// 缝、倒角、炸开才看得出来。纯色块切完还是纯色，看不出拼图。
function paintSource() {
  const img = new ImageData(SAMPLE, SAMPLE_H);
  const d = img.data;
  for (let y = 0; y < SAMPLE_H; y++) {
    for (let x = 0; x < SAMPLE; x++) {
      const i = (y * SAMPLE + x) * 4;
      const v = y / (SAMPLE_H - 1);
      let r = 150 + 70 * (1 - v);
      let g = 176 + 56 * (1 - v);
      let b = 208 + 40 * (1 - v);
      if (v > 0.58 + 0.05 * Math.sin((x / SAMPLE) * 4.4)) {
        r = 96;
        g = 128;
        b = 96;
      }
      if (v > 0.76 + 0.04 * Math.sin((x / SAMPLE) * 3.1 + 2)) {
        r = 66;
        g = 96;
        b = 70;
      }
      // 太阳
      const dx = x - SAMPLE * 0.76;
      const dy = y - SAMPLE_H * 0.24;
      if (dx * dx + dy * dy < 260) {
        r = 246;
        g = 214;
        b = 120;
      }
      // 小屋
      if (x > SAMPLE * 0.24 && x < SAMPLE * 0.44 && y > SAMPLE_H * 0.56 && y < SAMPLE_H * 0.78) {
        r = 196;
        g = 108;
        b = 84;
      }
      if (x > SAMPLE * 0.22 && x < SAMPLE * 0.46 && y > SAMPLE_H * 0.44 && y < SAMPLE_H * 0.58) {
        r = 150;
        g = 74;
        b = 62;
      }
      d[i] = r;
      d[i + 1] = g;
      d[i + 2] = b;
      d[i + 3] = 255;
    }
  }
  return img;
}

let last = null;

function paintSample(canvas, src, o) {
  const ctx = canvas.getContext("2d");
  if (!ctx || !src) return;
  const img = new ImageData(new Uint8ClampedArray(src.data), SAMPLE, SAMPLE_H);
  last = jigsaw(img.data, SAMPLE, SAMPLE_H, o);
  ctx.putImageData(img, 0, 0);
}

export function jigsawPanel(ws) {
  return {
    title: "拼图",
    desc: "把画面切成一块块拼图：凸头和凹槽互相咬合，块与块之间有锯缝，可以炸开、歪一点，边缘带卡纸的厚度。",
    build() {
      let pc = { ...ws.jigsaw };
      let fmt = "png";
      let quality = 0.92;
      const source = paintSource();

      const sample = el("canvas.px-pic");
      sample.width = SAMPLE;
      sample.height = SAMPLE_H;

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

      const cols = slider({
        min: 2,
        max: 12,
        step: 1,
        value: pc.cols,
        format: (v) => `${v} 列`,
        onInput: (v) => {
          pc.cols = v;
          apply();
        },
      });

      const gap = slider({
        min: 0,
        max: 100,
        step: 1,
        value: pc.gap,
        format: (v) => (v === 0 ? "没有缝" : `${v}%`),
        onInput: (v) => {
          pc.gap = v;
          apply();
        },
      });

      const explode = slider({
        min: 0,
        max: 100,
        step: 1,
        value: pc.explode,
        format: (v) => (v === 0 ? "拼在一起" : `${v}%`),
        onInput: (v) => {
          pc.explode = v;
          apply();
        },
      });

      const tilt = slider({
        min: 0,
        max: 100,
        step: 1,
        value: pc.tilt,
        format: (v) => (v === 0 ? "摆正" : `${v}%`),
        onInput: (v) => {
          pc.tilt = v;
          apply();
        },
      });

      const shade = slider({
        min: 0,
        max: 100,
        step: 1,
        value: pc.shade,
        format: (v) => (v === 0 ? "一样亮" : `${v}%`),
        onInput: (v) => {
          pc.shade = v;
          apply();
        },
      });

      const bevel = slider({
        min: 0,
        max: 100,
        step: 1,
        value: pc.bevel,
        format: (v) => (v === 0 ? "平的" : `${v}%`),
        onInput: (v) => {
          pc.bevel = v;
          apply();
        },
      });

      const paperBox = seg(KINDS, pc.paper, (k) => {
        pc.paper = k;
        apply();
      });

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

      const presetBox = chips(
        PRESETS.map((p) => [p.key, p.label]),
        "",
        (key) => {
          pc = { ...pc, ...presetOf(key) };
          syncSliders();
          ws.toast(`换成了「${PRESETS.find((p) => p.key === key).label}」`);
          apply();
        },
      );

      const info = el("div.stats");

      const shuffleBtn = ghostBtn("换一副", () => {
        pc.seed = (pc.seed + 1 + Math.floor(Math.random() * 97)) % 100000;
        ws.jigsaw = { ...pc };
        apply();
      });

      const exportBtn = primaryBtn("切好并导出", () => {
        if (isIdentity(pc)) {
          ws.toast("强度是 0，还是原来那张");
          return;
        }
        ws.export({ format: fmt, quality, suffix: "jigsaw" });
      });

      const resetBtn = ghostBtn("换回原图", () => {
        pc = { ...DEFAULT };
        syncSliders();
        ws.jigsaw = { ...pc };
        apply();
      });

      function syncSliders() {
        amount.set(pc.amount);
        cols.set(pc.cols);
        gap.set(pc.gap);
        explode.set(pc.explode);
        tilt.set(pc.tilt);
        shade.set(pc.shade);
        bevel.set(pc.bevel);
        paperBox.set(pc.paper);
      }

      function syncInfo() {
        const n = normalize(pc);
        paintSample(sample, source, isIdentity(pc) ? DEMO : n);
        if (!ws.doc) {
          info.replaceChildren(statRow("输出尺寸", "还没有图"));
          return;
        }
        const w = ws.doc.width;
        const h = ws.doc.height;
        const g = gridOf(w, h, n.cols);
        const pw = w / g.cols;
        const ph = h / g.rows;
        info.replaceChildren(
          statRow("状态", isIdentity(pc) ? "未改动" : `强度 ${n.amount}%`),
          statRow("切法", `${g.cols} 列 × ${g.rows} 行 = ${g.cols * g.rows} 块`),
          statRow("每块", `${Math.round(pw)} × ${Math.round(ph)} 像素`),
          statRow("锯缝", `${gapPx(n.gap, n.amount, pw, ph).toFixed(1)} 像素`),
          statRow("盖住", last ? `${((last.covered / (SAMPLE * SAMPLE_H)) * 100).toFixed(1)}%（小样）` : "—"),
          statRow("底板", n.paper === "dark" ? "深色" : n.paper === "none" ? "透明缝" : "纸白"),
          statRow("这副的编号", `${n.seed}（换一副就是另一副切法）`),
          statRow("输出尺寸", `${w} × ${h}`),
        );
      }

      function apply() {
        ws.jigsaw = { ...pc };
        syncInfo();
        ws.render();
      }

      function onImage() {
        pc = { ...ws.jigsaw };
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
          group(
            "小样",
            sample,
            hint("块与块之间的缝里露出的是底板，不是把画面拉过去补 —— 拼图本来就是分开的。炸开之后空出来的地方也一样。"),
          ),
          group(
            "切",
            field("强度", amount.input, amount.out),
            field("列数", cols.input, cols.out),
            hint("列数定了，行数按画面比例算，块尽量接近正方形。凸头大小按边长折算（20%），块多块少都不变形。"),
          ),
          group(
            "缝",
            field("锯缝", gap.input, gap.out),
            field("倒角", bevel.input, bevel.out),
            hint("锯缝按块的短边折算，跟分辨率无关。倒角是块边那一道卡纸的厚度：朝光的一侧亮、背光的一侧暗。"),
          ),
          group(
            "摆",
            field("炸开", explode.input, explode.out),
            field("歪一点", tilt.input, tilt.out),
            field("明暗", shade.input, shade.out),
            hint("每块的位移、转角、明暗都由「编号 + 行 + 列」定死：同一组参数永远同一副，点「换一副」才是另一副切法。"),
          ),
          group("底板", paperBox, presetBox, hint("透明缝要选 PNG —— JPEG 没有透明，缝会变成黑色。")),
          group("输出格式", formatBox, qualityField),
          group("结果", info),
          group("带走", exportBtn, shuffleBtn, resetBtn),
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
