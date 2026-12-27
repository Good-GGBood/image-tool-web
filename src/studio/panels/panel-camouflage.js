import { chips, field, formatSeg, ghostBtn, group, hint, primaryBtn, seg, slider, statRow } from "../controls.js";
import { el } from "../../ui/dom.js";
import {
  DEFAULT,
  PALETTES,
  STYLES,
  isIdentity,
  normalize,
  paletteOf,
  camouflage,
} from "../../core/camouflage.js";

const SAMPLE = 264;
const SAMPLE_H = 176;
const SCALE = 2;
const DEMO = { ...DEFAULT, amount: 100 };

// 小样得有点颜色层次，不然「照片配色」这一档取出来的四段颜色几乎一样。
function paintSource() {
  const w = SAMPLE * SCALE;
  const h = SAMPLE_H * SCALE;
  const img = new ImageData(w, h);
  const d = img.data;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const t = y / (h - 1);
      let r = 70 + 150 * t;
      let g = 96 + 120 * t;
      let b = 52 + 70 * t;
      if (y > h * 0.66) {
        r = 120 + 60 * t;
        g = 92 + 30 * t;
        b = 58 + 20 * t;
      }
      d[i] = r;
      d[i + 1] = g;
      d[i + 2] = b;
      d[i + 3] = 255;
    }
  }
  return img;
}

export function camouflagePanel(ws) {
  return {
    title: "迷彩",
    desc: "把照片的配色摊成一片迷彩：花纹是生成的，颜色是从这张图里取的。丛林、数码两种花样，林地/沙漠/雪地/城市四套现成配色。",
    build() {
      let pc = { ...ws.camouflage };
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

      const styleBox = seg(STYLES, pc.style, (k) => {
        pc.style = k;
        pixelField.hidden = k !== "digital";
        apply();
      });

      const paletteBox = seg(PALETTES, pc.palette, (k) => {
        pc.palette = k;
        apply();
      });

      const layers = slider({
        min: 2,
        max: 6,
        step: 1,
        value: pc.layers,
        format: (v) => `${v} 色`,
        onInput: (v) => {
          pc.layers = v;
          apply();
        },
      });

      const scale = slider({
        min: 6,
        max: 80,
        step: 1,
        value: pc.scale,
        format: (v) => `${v} 像素`,
        onInput: (v) => {
          pc.scale = v;
          apply();
        },
      });

      const pixel = slider({
        min: 2,
        max: 24,
        step: 1,
        value: pc.pixel,
        format: (v) => `${v} 像素`,
        onInput: (v) => {
          pc.pixel = v;
          apply();
        },
      });
      const pixelField = field("方块", pixel.input, pixel.out);
      pixelField.hidden = pc.style !== "digital";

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

      const shuffleBtn = ghostBtn("换一片花纹", () => {
        pc.seed = (pc.seed + 1 + Math.floor(Math.random() * 97)) % 100000;
        ws.camouflage = { ...pc };
        apply();
      });

      const exportBtn = primaryBtn("摊好并导出", () => {
        if (isIdentity(pc)) {
          ws.toast("强度是 0，还是原来那张");
          return;
        }
        ws.export({ format: fmt, quality, suffix: "camouflage" });
      });

      const resetBtn = ghostBtn("换回原图", () => {
        pc = { ...DEFAULT };
        syncSliders();
        ws.camouflage = { ...pc };
        apply();
      });

      function syncSliders() {
        amount.set(pc.amount);
        layers.set(pc.layers);
        scale.set(pc.scale);
        pixel.set(pc.pixel);
        styleBox.set(pc.style);
        paletteBox.set(pc.palette);
        pixelField.hidden = pc.style !== "digital";
      }

      function paintSample(o) {
        const ctx = sample.getContext("2d");
        if (!ctx) return;
        const img = new ImageData(new Uint8ClampedArray(source.data), sample.width, sample.height);
        camouflage(img.data, sample.width, sample.height, o);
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
        // 调色板直接从小样的像素上取，跟真正跑出来的那几色一致
        const pal = n.palette === "photo" ? paletteOf(source.data, sample.width, sample.height, n.layers) : null;
        const rows = [
          statRow("状态", isIdentity(pc) ? "未改动" : `强度 ${n.amount}%`),
          statRow("样式", n.style === "digital" ? `数码（${n.pixel} 像素方块）` : "丛林（自然边）"),
          statRow("配色", n.palette === "photo" ? "这张图自己的颜色" : PALETTES.find(([k]) => k === n.palette)[1]),
          statRow("层数", `${n.layers} 色`),
          statRow("花纹大小", `${n.scale} 像素`),
          statRow("输出尺寸", `${w} × ${h}`),
          statRow("这批的编号", `${n.seed}（换一片就是另一片）`),
        ];
        if (pal) {
          const hex = pal.map((c) => `#${c.map((v) => Math.round(v).toString(16).padStart(2, "0")).join("")}`).join(" ");
          rows.splice(4, 0, statRow("取到的色", hex));
        }
        info.replaceChildren(...rows);
      }

      function apply() {
        ws.camouflage = { ...pc };
        syncInfo();
        ws.render();
      }

      function onImage() {
        pc = { ...ws.camouflage };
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
          group("小样", sample, hint("小样上跑的是同一套参数。数码样式会整块同色，凑近看就是一块块方格。")),
          group(
            "花样",
            field("强度", amount.input, amount.out),
            styleBox,
            pixelField,
            field("花纹大小", scale.input, scale.out),
            hint("花纹大小是噪声的尺度：调小是碎花，调大是大块。数码样式下再乘上方块，就是一块块方格。"),
          ),
          group(
            "配色",
            paletteBox,
            field("层数", layers.input, layers.out),
            hint("「照片配色」是从这张图自己的亮度里分四段取色，换一张图就是另一套颜色。"),
          ),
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
