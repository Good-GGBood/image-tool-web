import { chips, field, formatSeg, ghostBtn, group, hint, primaryBtn, seg, slider, statRow } from "../controls.js";
import { el } from "../../ui/dom.js";
import {
  DEFAULT,
  INKS,
  PAPERS,
  PRESETS,
  isIdentity,
  minDistanceOf,
  normalize,
  presetOf,
  samplePoints,
  stipple,
} from "../../core/stipple.js";

const SAMPLE = 264;
const SAMPLE_H = 176;
const SCALE = 2;
const DEMO = { ...DEFAULT, amount: 100 };

// 小样得有点明暗层次才看得出「暗处点密」：天空渐变 + 一轮太阳 + 两道山影。
// 纯色图点彩完还是一张平图，疏密全看不出来。
function paintSource() {
  const w = SAMPLE * SCALE;
  const h = SAMPLE_H * SCALE;
  const img = new ImageData(w, h);
  const d = img.data;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const v = y / (h - 1);
      let r = 232 - 96 * v;
      let g = 236 - 88 * v;
      let b = 240 - 70 * v;
      if (v > 0.62 + 0.04 * Math.sin((x / w) * 5.2)) {
        r = 74;
        g = 86;
        b = 78;
      }
      if (v > 0.82 + 0.03 * Math.sin((x / w) * 3.4 + 1.2)) {
        r = 38;
        g = 46;
        b = 42;
      }
      const dx = x - w * 0.28;
      const dy = y - h * 0.26;
      if (dx * dx + dy * dy < (w * 0.075) ** 2) {
        r = 250;
        g = 244;
        b = 226;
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

export function stipplePanel(ws) {
  return {
    title: "点彩",
    desc: "用一堆墨点画一张画：暗的地方点多、点大，亮的地方点稀、点小。点按蓝噪声撒，不会扎堆也不会漏空。",
    build() {
      let pc = { ...ws.stipple };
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

      const size = slider({
        min: 2,
        max: 20,
        step: 1,
        value: pc.size,
        format: (v) => `${v} ‰`,
        onInput: (v) => {
          pc.size = v;
          apply();
        },
      });

      const tone = slider({
        min: 0,
        max: 100,
        step: 1,
        value: pc.tone,
        format: (v) => (v === 0 ? "一样密" : `${v}%`),
        onInput: (v) => {
          pc.tone = v;
          apply();
        },
      });

      const dot = slider({
        min: 30,
        max: 180,
        step: 1,
        value: pc.dot,
        format: (v) => `${v}%`,
        onInput: (v) => {
          pc.dot = v;
          apply();
        },
      });

      const inkBox = seg(INKS, pc.ink, (k) => {
        pc.ink = k;
        apply();
      });

      const paperBox = seg(PAPERS, pc.paper, (k) => {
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

      const shuffleBtn = ghostBtn("换一批点", () => {
        pc.seed = (pc.seed + 1 + Math.floor(Math.random() * 97)) % 100000;
        ws.stipple = { ...pc };
        apply();
      });

      const exportBtn = primaryBtn("撒好并导出", () => {
        if (isIdentity(pc)) {
          ws.toast("强度是 0，还是原来那张");
          return;
        }
        ws.export({ format: fmt, quality, suffix: "stipple" });
      });

      const resetBtn = ghostBtn("换回原图", () => {
        pc = { ...DEFAULT };
        syncSliders();
        ws.stipple = { ...pc };
        apply();
      });

      function syncSliders() {
        amount.set(pc.amount);
        size.set(pc.size);
        tone.set(pc.tone);
        dot.set(pc.dot);
        inkBox.set(pc.ink);
        paperBox.set(pc.paper);
      }

      function paintSample(o) {
        const ctx = sample.getContext("2d");
        if (!ctx) return;
        const img = new ImageData(new Uint8ClampedArray(source.data), sample.width, sample.height);
        last = stipple(img.data, sample.width, sample.height, o);
        ctx.putImageData(img, 0, 0);
      }

      function syncInfo() {
        const n = normalize(pc);
        paintSample(isIdentity(pc) ? DEMO : n);
        if (!ws.doc) {
          info.replaceChildren(statRow("输出尺寸", "还没有图"));
          return;
        }
        const w = ws.doc.width;
        const h = ws.doc.height;
        const minD = minDistanceOf(n.size, w, h);
        // 大图上跑一遍点数太贵，用同样参数的抽样算：点密度只跟短边和点径有关
        const probe = samplePoints(w, h, n, null);
        info.replaceChildren(
          statRow("状态", isIdentity(pc) ? "未改动" : `强度 ${n.amount}%`),
          statRow("点数", `${probe.count.toLocaleString("en-US")} 个${probe.capped ? "（已到上限）" : ""}`),
          statRow("最密间距", `${minD.toFixed(1)} 像素`),
          statRow("最稀间距", `${(minD * 2).toFixed(1)} 像素`),
          statRow("墨", n.ink === "color" ? "取原色" : "单色"),
          statRow("纸", n.paper === "dark" ? "黑纸" : n.paper === "none" ? "透明底" : "白纸"),
          statRow("这批的编号", `${n.seed}（换一批就是另一批点）`),
          statRow("输出尺寸", `${w} × ${h}`),
        );
      }

      function apply() {
        ws.stipple = { ...pc };
        syncInfo();
        ws.render();
      }

      function onImage() {
        pc = { ...ws.stipple };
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
            hint("小样按 2 倍画布渲染再缩着显示 —— 点小的时候才看得清疏密。点数一栏是按当前图的尺寸算的，不是小样的。"),
          ),
          group(
            "点",
            field("强度", amount.input, amount.out),
            field("点径", size.input, size.out),
            field("疏密", tone.input, tone.out),
            field("点大小", dot.input, dot.out),
            hint("点径是最密处的间距，按短边千分比算，跟分辨率无关。疏密拉到 0 就是整幅一样密。"),
          ),
          group("墨与纸", inkBox, paperBox, presetBox, hint("透明底要选 PNG —— JPEG 没有透明，挖空的地方会变成黑色。")),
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
