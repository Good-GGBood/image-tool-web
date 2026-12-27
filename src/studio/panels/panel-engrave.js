import { chips, field, formatSeg, ghostBtn, group, hint, primaryBtn, seg, slider, statRow } from "../controls.js";
import { el } from "../../ui/dom.js";
import {
  DEFAULT,
  INKS,
  PAPER,
  engraveLines,
  inkOf,
  isIdentity,
  normalize,
} from "../../core/engrave.js";

const SAMPLE = 264;
const SAMPLE_H = 176;
const SCALE = 2;
const DEMO = { ...DEFAULT, amount: 100 };

// 小样上得有一块能从白走到黑的东西，不然刻线的层次看不出来。
function paintSource() {
  const w = SAMPLE * SCALE;
  const h = SAMPLE_H * SCALE;
  const img = new ImageData(w, h);
  const d = img.data;
  const cx = w * 0.42;
  const cy = h * 0.5;
  const r = Math.min(w, h) * 0.42;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      // 球面一样的明暗，左下压暗，右下留高光
      const dx = (x - cx) / r;
      const dy = (y - cy) / r;
      const d2 = Math.min(1, dx * dx + dy * dy);
      const lit = Math.max(0, 1 - d2);
      // 暗侧要真的压到接近全黑：第三层 0.62 才动笔，小样不够暗的话「三向」跟「交叉」看不出区别
      const light = 0.05 + 0.93 * Math.sqrt(lit) * (dx < 0 ? 0.55 : 1);
      const v = Math.max(0, Math.min(255, Math.round(light * 255)));
      d[i] = v;
      d[i + 1] = Math.round(v * 0.97);
      d[i + 2] = Math.round(v * 0.9);
      d[i + 3] = 255;
    }
  }
  return img;
}

export function engravePanel(ws) {
  return {
    title: "刻线",
    desc: "把照片刻成一块铜版：线随明暗变宽，暗到一定程度再叠一层交叉线；线本身整条地弯，不是一层噪点。",
    build() {
      let pc = { ...ws.engrave };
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

      const spacing = slider({
        min: 3,
        max: 24,
        step: 1,
        value: pc.spacing,
        format: (v) => `${v} 像素`,
        onInput: (v) => {
          pc.spacing = v;
          apply();
        },
      });

      const angle = slider({
        min: 0,
        max: 180,
        step: 1,
        value: pc.angle,
        format: (v) => `${v}°`,
        onInput: (v) => {
          pc.angle = v;
          apply();
        },
      });

      const layers = seg(
        [
          [1, "一组"],
          [2, "交叉"],
          [3, "三向"],
        ],
        pc.layers,
        (v) => {
          pc.layers = Number(v);
          apply();
        },
      );

      const weight = slider({
        min: 0,
        max: 100,
        step: 1,
        value: pc.weight,
        format: (v) => `${v}%`,
        onInput: (v) => {
          pc.weight = v;
          apply();
        },
      });

      const wobble = slider({
        min: 0,
        max: 100,
        step: 1,
        value: pc.wobble,
        format: (v) => (v === 0 ? "笔直" : `${v}%`),
        onInput: (v) => {
          pc.wobble = v;
          apply();
        },
      });

      const wave = slider({
        min: 0,
        max: 100,
        step: 1,
        value: pc.wave,
        format: (v) => (v === 0 ? "长波" : `${v}%`),
        onInput: (v) => {
          pc.wave = v;
          apply();
        },
      });

      const inkBox = chips(
        INKS.map(([k, label]) => [k, label]),
        pc.color,
        (k) => {
          pc.color = k;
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

      const info = el("div.stats");

      const shuffleBtn = ghostBtn("换一块版", () => {
        pc.seed = (pc.seed + 1 + Math.floor(Math.random() * 97)) % 100000;
        ws.engrave = { ...pc };
        apply();
      });

      const exportBtn = primaryBtn("刻好并导出", () => {
        if (isIdentity(pc)) {
          ws.toast("强度是 0，还是原来那张");
          return;
        }
        ws.export({ format: fmt, quality, suffix: "engrave" });
      });

      const resetBtn = ghostBtn("换回原图", () => {
        pc = { ...DEFAULT };
        syncSliders();
        ws.engrave = { ...pc };
        apply();
      });

      function syncSliders() {
        amount.set(pc.amount);
        spacing.set(pc.spacing);
        angle.set(pc.angle);
        layers.set(pc.layers);
        weight.set(pc.weight);
        wobble.set(pc.wobble);
        wave.set(pc.wave);
        inkBox.set(pc.color);
      }

      function syncInfo() {
        const n = normalize(pc);
        const run = isIdentity(pc) ? DEMO : n;
        const ctx = sample.getContext("2d");
        let cov = 0;
        if (ctx) {
          const img = new ImageData(new Uint8ClampedArray(source.data), sample.width, sample.height);
          cov = engraveLines(img.data, sample.width, sample.height, run).coverage;
          ctx.putImageData(img, 0, 0);
        }
        if (!ws.doc) {
          info.replaceChildren(statRow("输出尺寸", "还没有图"));
          return;
        }
        const ink = inkOf(n.color);
        const rows = [
          statRow("状态", isIdentity(pc) ? "未改动" : `强度 ${n.amount}%`),
          statRow("线距", `${n.spacing} 像素`),
          statRow("最粗一层", `${Math.floor(Math.min(ws.doc.width, ws.doc.height) / n.spacing)} 根线`),
          statRow("方向", `${n.angle}°${n.layers > 1 ? ` ＋ ${-n.angle}°` : ""}${n.layers > 2 ? ` ＋ ${(n.angle + 90) % 180}°` : ""}`),
          statRow("层数", n.layers === 1 ? "一组线" : n.layers === 2 ? "两组交叉" : "三组交叉"),
          statRow("弯曲", n.wobble === 0 ? "笔直" : `${n.wobble}% · 波长 ${Math.round(160 - (n.wave / 100) * 136)} 像素`),
          statRow("墨色", `rgb(${ink.join(", ")})`),
          statRow("纸色", `rgb(${PAPER.join(", ")})`),
          statRow("版号", String(n.seed)),
          statRow("小样上的着墨", `${(cov * 100).toFixed(1)}%`),
          statRow("输出尺寸", `${ws.doc.width} × ${ws.doc.height}`),
        ];
        info.replaceChildren(...rows);
      }

      function apply() {
        ws.engrave = { ...pc };
        syncInfo();
        ws.render();
      }

      function onImage() {
        pc = { ...ws.engrave };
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
          group("小样", sample, hint("小样上跑的是同一套参数。亮处线细得只剩几道，暗处线宽到贴在一起，再暗就叠上交叉线。")),
          group(
            "强度",
            field("强度", amount.input, amount.out),
            hint("强度拉满是纯刻线，拉到一半是盖在原图上。"),
          ),
          group(
            "刻线",
            field("线距", spacing.input, spacing.out),
            field("角度", angle.input, angle.out),
            layers,
            hint("线距决定能刻多细；角度是主刻线的方向，交叉那层是它的镜像。"),
          ),
          group(
            "刀口",
            field("线宽", weight.input, weight.out),
            field("弯曲", wobble.input, wobble.out),
            field("波长", wave.input, wave.out),
            hint("线宽是暗部最多能宽到哪；弯曲是同一条线整条摆动的幅度，波长是摆得多急。"),
          ),
          group("墨色", inkBox, hint("刻线是白纸上压墨，纸色固定不动。")),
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
