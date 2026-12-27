import { chips, field, formatSeg, ghostBtn, group, hint, primaryBtn, seg, slider, statRow } from "../controls.js";
import { el } from "../../ui/dom.js";
import { DEFAULT, MAX_SCALE, MIN_SCALE, TINTS, isIdentity, leather, normalize, tintOf } from "../../core/leather.js";

const SAMPLE = 264;
const SAMPLE_H = 176;
const SCALE = 2;
const DEMO = { ...DEFAULT, amount: 100 };

// 小样上得有明暗和颜色，不然「本皮 / 深棕 / 黑 / 酒红」四档看不出区别。
function paintSource() {
  const w = SAMPLE * SCALE;
  const h = SAMPLE_H * SCALE;
  const img = new ImageData(w, h);
  const d = img.data;
  const cx = w * 0.42;
  const cy = h * 0.48;
  const r = Math.min(w, h) * 0.44;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const dx = (x - cx) / r;
      const dy = (y - cy) / r;
      const d2 = Math.min(1, dx * dx + dy * dy);
      const lit = Math.max(0, 1 - d2);
      const light = 0.10 + 0.90 * Math.sqrt(lit) * (dx < 0 ? 0.62 : 1);
      const v = Math.max(0, Math.min(255, Math.round(light * 255)));
      d[i] = Math.min(255, Math.round(v * 1.02));
      d[i + 1] = Math.round(v * 0.82);
      d[i + 2] = Math.round(v * 0.62);
      d[i + 3] = 255;
    }
  }
  return img;
}

export function leatherPanel(ws) {
  return {
    title: "皮革",
    desc: "把画面压成一张鞣过的皮：细胞状的多边形粒面、毛孔、折痕处发亮；纹理会顺着一个方向拉长。",
    build() {
      let pc = { ...ws.leather };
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

      const depth = slider({
        min: 0,
        max: 100,
        step: 1,
        value: pc.depth,
        format: (v) => (v === 0 ? "压平" : `${v}%`),
        onInput: (v) => {
          pc.depth = v;
          apply();
        },
      });

      const pores = slider({
        min: 0,
        max: 100,
        step: 1,
        value: pc.pores,
        format: (v) => (v === 0 ? "无" : `${v}%`),
        onInput: (v) => {
          pc.pores = v;
          apply();
        },
      });

      const grain = slider({
        min: 0,
        max: 100,
        step: 1,
        value: pc.grain,
        format: (v) => (v === 0 ? "光滑" : `${v}%`),
        onInput: (v) => {
          pc.grain = v;
          apply();
        },
      });

      const stretch = slider({
        min: 0,
        max: 100,
        step: 1,
        value: pc.stretch,
        format: (v) => (v === 0 ? "各向同性" : `${v}%`),
        onInput: (v) => {
          pc.stretch = v;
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

      const shuffleBtn = ghostBtn("换一张皮", () => {
        pc.seed = (pc.seed + 1 + Math.floor(Math.random() * 97)) % 100000;
        ws.leather = { ...pc };
        apply();
      });

      const exportBtn = primaryBtn("鞣好并导出", () => {
        if (isIdentity(pc)) {
          ws.toast("强度是 0，还是原来那张");
          return;
        }
        ws.export({ format: fmt, quality, suffix: "leather" });
      });

      const resetBtn = ghostBtn("换回原图", () => {
        pc = { ...DEFAULT };
        syncSliders();
        ws.leather = { ...pc };
        apply();
      });

      function syncSliders() {
        amount.set(pc.amount);
        scale.set(pc.scale);
        depth.set(pc.depth);
        pores.set(pc.pores);
        grain.set(pc.grain);
        stretch.set(pc.stretch);
        angle.set(pc.angle);
        tintBox.set(pc.tint);
      }

      function syncInfo() {
        const n = normalize(pc);
        const run = isIdentity(pc) ? DEMO : n;
        const ctx = sample.getContext("2d");
        let fill = 0;
        let cells = 0;
        if (ctx) {
          const img = new ImageData(new Uint8ClampedArray(source.data), sample.width, sample.height);
          const r = leather(img.data, sample.width, sample.height, run);
          fill = r.fill;
          cells = r.cells;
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
          statRow("细胞大小", `${n.scale} 像素`),
          statRow("画面上有多少块", `${across} × ${down} = ${across * down} 块`),
          statRow("粒面深浅", n.depth === 0 ? "压平" : `${n.depth}%`),
          statRow("毛孔", n.pores === 0 ? "没有" : `${n.pores}%`),
          statRow("磨砂", n.grain === 0 ? "光滑" : `${n.grain}%`),
          statRow("拉长", n.stretch === 0 ? "各向同性" : `${n.stretch}% · ${n.angle}°`),
          statRow("皮色", `${TINTS.find(([k]) => k === n.tint)?.[1] ?? n.tint}（暗 rgb(${t.lo.join(", ")}) → 亮 rgb(${t.hi.join(", ")})）`),
          statRow("皮号", String(n.seed)),
          statRow("小样上的折痕占比", `${(fill * 100).toFixed(1)}%`),
          statRow("小样上的块数", `${cells} 块`),
          statRow("输出尺寸", `${ws.doc.width} × ${ws.doc.height}`),
        ];
        info.replaceChildren(...rows);
      }

      function apply() {
        ws.leather = { ...pc };
        syncInfo();
        ws.render();
      }

      function onImage() {
        pc = { ...ws.leather };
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
          group("小样", sample, hint("小样上跑的是同一套参数。细胞边界是折痕，细胞中心那一小点是毛孔。")),
          group("强度", field("强度", amount.input, amount.out), hint("强度拉满是整张皮，拉到一半是盖在原图上。")),
          group(
            "粒面",
            field("细胞大小", scale.input, scale.out),
            field("深浅", depth.input, depth.out),
            field("毛孔", pores.input, pores.out),
            hint("细胞大小是相邻两个折痕之间的距离；深浅决定折痕有多明显，毛孔是细胞中心那几个小凹点。"),
          ),
          group(
            "纹理方向",
            field("拉长", stretch.input, stretch.out),
            field("方向", angle.input, angle.out),
            hint("皮的粒面不是各向同性的：拉长会把细胞沿一个方向压扁，纹路就顺着那个方向排。"),
          ),
          group("皮面", field("磨砂", grain.input, grain.out), hint("细颗粒，模拟皮面磨过的绒感。")),
          group("皮色", tintBox, hint("原图的颜色会被完全替换成皮色，深浅由粒面决定。")),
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
