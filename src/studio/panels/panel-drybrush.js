import { chips, field, formatSeg, ghostBtn, group, hint, primaryBtn, slider, statRow } from "../controls.js";
import { el } from "../../ui/dom.js";
import { CANVASES, DEFAULT, canvasOf, dryBrush, isIdentity, normalize } from "../../core/drybrush.js";

const SAMPLE = 264;
const SAMPLE_H = 176;
const SCALE = 2;
// 小样直接拉满强度 —— 强度 0 的时候什么都看不见
const DEMO = { ...DEFAULT, amount: 100 };

// 小样要能看出「笔触把颜色拖开了」：画一条斜向的明暗渐变 + 几个纯色块，
// 拖过之后色块的边界会被拉出方向，渐变会出现平行条纹。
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
      let r = 40 + u * 170;
      let g = 70 + v * 120;
      let b = 150 - u * 70 + v * 40;
      // 一个红圆，一个深色块：用来判断边界有没有被拖开
      const dc = Math.hypot(u - 0.3, v - 0.42);
      if (dc < 0.16) {
        r = 210;
        g = 62;
        b = 48;
      }
      if (u > 0.66 && u < 0.9 && v > 0.55 && v < 0.85) {
        r = 26;
        g = 34;
        b = 46;
      }
      d[i] = Math.min(255, r);
      d[i + 1] = Math.min(255, g);
      d[i + 2] = Math.min(255, b);
      d[i + 3] = 255;
    }
  }
  return img;
}

export function dryBrushPanel(ws) {
  return {
    title: "干刷",
    desc: "把画面重新刷一遍：颜料沿一个方向被拖开，途中在纸齿上断开，断开处露出画布。",
    build() {
      let pc = { ...ws.drybrush };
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

      const angle = slider({
        min: 0,
        max: 179,
        step: 1,
        value: pc.angle,
        format: (v) => `${v}°`,
        onInput: (v) => {
          pc.angle = v;
          apply();
        },
      });

      const length = slider({
        min: 2,
        max: 160,
        step: 1,
        value: pc.length,
        format: (v) => `${v} 像素`,
        onInput: (v) => {
          pc.length = v;
          apply();
        },
      });

      const dry = slider({
        min: 0,
        max: 100,
        step: 1,
        value: pc.dry,
        format: (v) => (v <= 10 ? "很湿" : v >= 85 ? "几乎全干" : `${v}%`),
        onInput: (v) => {
          pc.dry = v;
          apply();
        },
      });

      const load = slider({
        min: 0,
        max: 100,
        step: 1,
        value: pc.load,
        format: (v) => (v <= 10 ? "没墨" : v >= 85 ? "蘸满" : `${v}%`),
        onInput: (v) => {
          pc.load = v;
          apply();
        },
      });

      const bristle = slider({
        min: 0,
        max: 100,
        step: 1,
        value: pc.bristle,
        format: (v) => (v <= 15 ? "一把刷子" : v >= 85 ? "细笔" : `${v}%`),
        onInput: (v) => {
          pc.bristle = v;
          apply();
        },
      });

      const grain = slider({
        min: 0,
        max: 100,
        step: 1,
        value: pc.grain,
        format: (v) => (v === 0 ? "光面" : `${v}%`),
        onInput: (v) => {
          pc.grain = v;
          apply();
        },
      });

      const canvasBox = chips(
        CANVASES.map(([k, label]) => [k, label]),
        pc.canvas,
        (k) => {
          pc.canvas = k;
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

      const shuffleBtn = ghostBtn("再刷一遍", () => {
        pc.seed = (pc.seed + 1 + Math.floor(Math.random() * 97)) % 100000;
        ws.drybrush = { ...pc };
        apply();
      });

      const exportBtn = primaryBtn("刷好并导出", () => {
        if (isIdentity(pc)) {
          ws.toast("强度是 0，还是原来那张");
          return;
        }
        ws.export({ format: fmt, quality, suffix: "drybrush" });
      });

      const resetBtn = ghostBtn("换回原图", () => {
        pc = { ...DEFAULT };
        syncSliders();
        ws.drybrush = { ...pc };
        apply();
      });

      function syncSliders() {
        amount.set(pc.amount);
        angle.set(pc.angle);
        length.set(pc.length);
        dry.set(pc.dry);
        load.set(pc.load);
        bristle.set(pc.bristle);
        grain.set(pc.grain);
        canvasBox.set(pc.canvas);
      }

      function syncInfo() {
        const n = normalize(pc);
        const run = isIdentity(pc) ? DEMO : n;
        const ctx = sample.getContext("2d");
        let res = { coverage: 0, anisotropy: 0 };
        if (ctx) {
          const img = new ImageData(new Uint8ClampedArray(source.data), sample.width, sample.height);
          res = dryBrush(img.data, sample.width, sample.height, run);
          ctx.putImageData(img, 0, 0);
        }
        const cv = canvasOf(n.canvas);
        // 各向异性：沿笔触方向的起伏 / 垂直方向的起伏。越小说明拖得越明显。
        const aniso = res.anisotropy;
        const anisoText =
          aniso <= 0 ? "—" : aniso < 0.45 ? `拖得很明显（${aniso.toFixed(2)}）` : aniso < 0.75 ? `有点方向（${aniso.toFixed(2)}）` : `几乎没拖（${aniso.toFixed(2)}）`;
        const rows = [
          statRow("状态", isIdentity(pc) ? "未改动" : `强度 ${n.amount}%`),
          statRow("颜料挂住多少", `${(res.coverage * 100).toFixed(1)}%（小样）`),
          statRow("其余露画布", `${((1 - res.coverage) * 100).toFixed(1)}%`),
          statRow("拖的方向", `${n.angle}°`),
          statRow("一笔拖多远", `${n.length} 像素`),
          statRow("干湿", n.dry <= 10 ? "很湿（连成片）" : n.dry >= 85 ? "几乎全干" : `${n.dry}%`),
          statRow("载墨量", n.load <= 10 ? "没墨" : n.load >= 85 ? "蘸满" : `${n.load}%`),
          statRow("笔毛", n.bristle <= 15 ? "一把刷子" : n.bristle >= 85 ? "细笔" : `${n.bristle}%`),
          statRow("方向感", anisoText),
          statRow("画布", `${CANVASES.find(([k]) => k === n.canvas)?.[1] ?? n.canvas}（rgb(${cv.join(", ")})）`),
          statRow("次数", String(n.seed)),
          statRow("输出尺寸", ws.doc ? `${ws.doc.width} × ${ws.doc.height}` : "还没有图"),
        ];
        info.replaceChildren(...rows);
      }

      function apply() {
        ws.drybrush = { ...pc };
        syncInfo();
        ws.render();
      }

      function onImage() {
        pc = { ...ws.drybrush };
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
            hint("小样上跑的是同一套参数。沿一个方向被拉长的就是笔触，中间一条条漏空是笔毛分开的缝，露出来的底色是画布。"),
          ),
          group("强度", field("强度", amount.input, amount.out), hint("强度拉满是整幅重刷，拉到一半是盖在原图上。")),
          group(
            "笔触",
            field("拖的方向", angle.input, angle.out),
            field("一笔拖多远", length.input, length.out),
            hint("方向是颜料被拖走的方向；一笔拖多远决定颜色被拉出多长的尾巴。"),
          ),
          group(
            "干湿",
            field("干湿", dry.input, dry.out),
            field("载墨量", load.input, load.out),
            hint("越干断得越多、露出越多画布；载墨量决定一笔能带多少颜料。两者一起决定「刷了多少下」。"),
          ),
          group(
            "笔与纸",
            field("笔毛", bristle.input, bristle.out),
            field("画布纹理", grain.input, grain.out),
            hint("笔毛越密，漏空越细、方向感越强；画布纹理决定断口的边缘有多毛。"),
          ),
          group("画布色", canvasBox, hint("断开的地方露出来的颜色。干刷几乎总是画在有色纸上。")),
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
