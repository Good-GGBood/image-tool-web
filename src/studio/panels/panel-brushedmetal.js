import { chips, field, formatSeg, ghostBtn, group, hint, primaryBtn, slider, statRow } from "../controls.js";
import { el } from "../../ui/dom.js";
import {
  DEFAULT,
  MAX_SCALE,
  MIN_SCALE,
  TINTS,
  brushedMetal,
  isIdentity,
  normalize,
  tintOf,
} from "../../core/brushedmetal.js";

const SAMPLE = 264;
const SAMPLE_H = 176;
const SCALE = 2;
const DEMO = { ...DEFAULT, amount: 100 };

// 小样要能看出高光带和丝的方向，所以画一个斜向渐变加一个亮斑。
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
      const band = Math.exp(-(((v - 0.35) / 0.26) ** 2));
      const base = 0.18 + u * 0.42 + band * 0.34;
      const val = Math.min(1, base);
      d[i] = Math.round(val * 236);
      d[i + 1] = Math.round(val * 228);
      d[i + 2] = Math.round(val * 214);
      d[i + 3] = 255;
    }
  }
  return img;
}

export function brushedMetalPanel(ws) {
  return {
    title: "拉丝金属",
    desc: "把画面压成一块拉过丝的金属板：单向细密条纹、一道高光带、边缘处的各向异性反光。",
    build() {
      let pc = { ...ws.brushedmetal };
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

      const scale = slider({
        min: MIN_SCALE,
        max: MAX_SCALE,
        step: 1,
        value: pc.scale,
        format: (v) => `${v} 像素`,
        onInput: (v) => {
          pc.scale = v;
          apply();
        },
      });

      const streak = slider({
        min: 0,
        max: 100,
        step: 1,
        value: pc.streak,
        format: (v) => (v === 0 ? "光面" : `${v}%`),
        onInput: (v) => {
          pc.streak = v;
          apply();
        },
      });

      const gloss = slider({
        min: 0,
        max: 100,
        step: 1,
        value: pc.gloss,
        format: (v) => (v === 0 ? "没有" : `${v}%`),
        onInput: (v) => {
          pc.gloss = v;
          apply();
        },
      });

      const band = slider({
        min: 0,
        max: 100,
        step: 1,
        value: pc.band,
        format: (v) => `${v}%`,
        onInput: (v) => {
          pc.band = v;
          apply();
        },
      });

      const spread = slider({
        min: 5,
        max: 100,
        step: 1,
        value: pc.spread,
        format: (v) => (v <= 15 ? "很窄" : v >= 85 ? "很宽" : `${v}%`),
        onInput: (v) => {
          pc.spread = v;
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

      const tintBox = chips(
        TINTS.map(([k, label]) => [k, label]),
        pc.tint,
        (k) => {
          pc.tint = k;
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

      const shuffleBtn = ghostBtn("换一块板", () => {
        pc.seed = (pc.seed + 1 + Math.floor(Math.random() * 97)) % 100000;
        ws.brushedmetal = { ...pc };
        apply();
      });

      const exportBtn = primaryBtn("拉好丝并导出", () => {
        if (isIdentity(pc)) {
          ws.toast("强度是 0，还是原来那张");
          return;
        }
        ws.export({ format: fmt, quality, suffix: "brushedmetal" });
      });

      const resetBtn = ghostBtn("换回原图", () => {
        pc = { ...DEFAULT };
        syncSliders();
        ws.brushedmetal = { ...pc };
        apply();
      });

      function syncSliders() {
        amount.set(pc.amount);
        scale.set(pc.scale);
        streak.set(pc.streak);
        gloss.set(pc.gloss);
        band.set(pc.band);
        spread.set(pc.spread);
        angle.set(pc.angle);
        tintBox.set(pc.tint);
      }

      function syncInfo() {
        const n = normalize(pc);
        const run = isIdentity(pc) ? DEMO : n;
        const ctx = sample.getContext("2d");
        let contrast = 0;
        if (ctx) {
          const img = new ImageData(new Uint8ClampedArray(source.data), sample.width, sample.height);
          const r = brushedMetal(img.data, sample.width, sample.height, run);
          contrast = r.contrast;
          ctx.putImageData(img, 0, 0);
        }
        if (!ws.doc) {
          info.replaceChildren(statRow("输出尺寸", "还没有图"));
          return;
        }
        const t = tintOf(n.tint);
        const across = Math.max(1, Math.round(ws.doc.width / n.scale));
        const down = Math.max(1, Math.round(ws.doc.height / n.scale));
        const rows = [
          statRow("状态", isIdentity(pc) ? "未改动" : `强度 ${n.amount}%`),
          statRow("丝的粗细", `${n.scale} 像素`),
          statRow("画面上有多少根", `${across} × ${down} = ${across * down} 根`),
          statRow("条纹对比", n.streak === 0 ? "光面" : `${n.streak}%`),
          statRow("高光", n.gloss === 0 ? "没有" : `${n.gloss}%`),
          statRow("高光带位置", `${n.band}%（${n.band < 34 ? "偏上/左" : n.band > 66 ? "偏下/右" : "居中"}）`),
          statRow("高光带宽度", n.spread <= 15 ? "很窄" : n.spread >= 85 ? "很宽" : `${n.spread}%`),
          statRow("丝的方向", `${n.angle}°`),
          statRow("金属色", `${TINTS.find(([k]) => k === n.tint)?.[1] ?? n.tint}（暗 rgb(${t.lo.join(", ")}) → 亮 rgb(${t.hi.join(", ")})）`),
          statRow("板号", String(n.seed)),
          statRow("小样上的明暗跨度", contrast.toFixed(1)),
          statRow("输出尺寸", `${ws.doc.width} × ${ws.doc.height}`),
        ];
        info.replaceChildren(...rows);
      }

      function apply() {
        ws.brushedmetal = { ...pc };
        syncInfo();
        ws.render();
      }

      function onImage() {
        pc = { ...ws.brushedmetal };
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
          group("小样", sample, hint("小样上跑的是同一套参数。一黑一亮交替的那些细线就是丝，横着的亮带是高光。")),
          group("强度", field("强度", amount.input, amount.out), hint("强度拉满是整块金属板，拉到一半是盖在原图上。")),
          group(
            "丝",
            field("丝的粗细", scale.input, scale.out),
            field("条纹对比", streak.input, streak.out),
            hint("丝的粗细是相邻两根丝的距离；条纹对比决定拉丝的痕迹有多明显，拉到 0 就是一块光面。"),
          ),
          group(
            "高光",
            field("高光", gloss.input, gloss.out),
            field("高光带位置", band.input, band.out),
            field("高光带宽度", spread.input, spread.out),
            hint("金属的高光是各向异性的：它是一道横跨丝的带，不是一个圆点。位置和宽度都按画面比例算。"),
          ),
          group("方向", field("丝的方向", angle.input, angle.out), hint("0° 时丝是竖着的、沿横向密集排列；90° 时整体转过来。")),
          group("金属色", tintBox, hint("原图的颜色会被完全替换成金属色，明暗由丝和手感决定。")),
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
