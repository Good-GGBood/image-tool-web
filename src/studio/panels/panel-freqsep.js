import { field, formatSeg, ghostBtn, group, hint, primaryBtn, slider, statRow } from "../controls.js";
import { el } from "../../ui/dom.js";
import { DEFAULT, TEXTURE_GAIN, isIdentity, normalize, radiusOf, freqsep } from "../../core/freqsep.js";

const SAMPLE = 236;
const SAMPLE_H = 132;
const DEMO = { smooth: 80, texture: 0, radius: 25 };

/**
 * 小样：左半原样、右半拆完再合起来。
 * 画面里放三层东西 —— 慢波（要被抹平的大块明暗）、1 像素棋盘（要被留住的细节）、
 * 底下一条硬边（发际线，抹平之后也必须还在）。
 */
function paintSample(canvas, o) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const img = ctx.createImageData(SAMPLE, SAMPLE_H);
  const d = img.data;
  const half = SAMPLE >> 1;
  const edgeY = Math.round(SAMPLE_H * 0.82);
  for (let y = 0; y < SAMPLE_H; y++) {
    for (let x = 0; x < SAMPLE; x++) {
      const i = (y * SAMPLE + x) * 4;
      // 慢波：两个方向的正弦叠一起，周期 26/30 像素 —— 这是「大块明暗」
      const wave =
        17 * Math.sin((x * Math.PI * 2) / 26) * Math.sin((y * Math.PI * 2) / 30) +
        9 * Math.cos((x * Math.PI * 2) / 44);
      // 细节：1 像素棋盘，幅度 ±5
      const fine = (x + y) % 2 === 0 ? 5 : -5;
      const grain = ((x * 7 + y * 13) % 5) - 2;
      let r = 210 + wave + fine + grain;
      let g = 166 + wave * 0.82 + fine + grain;
      let b = 148 + wave * 0.66 + fine + grain;
      if (y > edgeY) {
        // 头发：一条硬边，抹平之后也必须还在
        r = 46 + grain;
        g = 38 + grain;
        b = 36 + grain;
      }
      d[i] = r;
      d[i + 1] = g;
      d[i + 2] = b;
      d[i + 3] = 255;
    }
  }
  // 右半：把原样抠出来跑一遍，再放回去
  const rightAll = new Uint8ClampedArray(SAMPLE_H * half * 4);
  for (let y = 0; y < SAMPLE_H; y++) {
    for (let x = 0; x < half; x++) {
      const from = (y * SAMPLE + half + x) * 4;
      const to = (y * half + x) * 4;
      rightAll[to] = d[from];
      rightAll[to + 1] = d[from + 1];
      rightAll[to + 2] = d[from + 2];
      rightAll[to + 3] = 255;
    }
  }
  freqsep(rightAll, half, SAMPLE_H, isIdentity(o) ? DEMO : o);
  for (let y = 0; y < SAMPLE_H; y++) {
    for (let x = 0; x < half; x++) {
      const to = (y * SAMPLE + half + x) * 4;
      const from = (y * half + x) * 4;
      // 空态压暗一档：演示但不当真
      const k = isIdentity(o) ? 0.62 : 1;
      d[to] = rightAll[from] * k;
      d[to + 1] = rightAll[from + 1] * k;
      d[to + 2] = rightAll[from + 2] * k;
    }
  }
  for (let y = 0; y < SAMPLE_H; y++) {
    const i = (y * SAMPLE + half) * 4;
    d[i] = 250;
    d[i + 1] = 250;
    d[i + 2] = 250;
  }
  ctx.putImageData(img, 0, 0);
}

export function freqsepPanel(ws) {
  return {
    title: "频率分离",
    desc: "把画面拆成「这一带平均是什么色」和「细节偏了多少」两层，分开调。磨皮、加质感、做加深减淡都靠这一拆。",
    build() {
      // 面板里存原始数值域（跟滑杆一致），只在显示层调 normalize
      let fs = { ...ws.freqsep };
      let fmt = "jpeg";
      let quality = 0.92;

      const sample = el("canvas.px-pic");
      sample.width = SAMPLE;
      sample.height = SAMPLE_H;

      const smoothSlider = slider({
        min: 0,
        max: 100,
        step: 1,
        value: fs.smooth,
        format: (v) => (v === 0 ? "不抹" : `${v}%`),
        onInput: (v) => {
          fs.smooth = v;
          apply();
        },
      });

      const textureSlider = slider({
        min: -100,
        max: 100,
        step: 1,
        value: fs.texture,
        format: (v) => (v === 0 ? "不动" : v > 0 ? `加 ${v}%` : `减 ${-v}%`),
        onInput: (v) => {
          fs.texture = v;
          apply();
        },
      });

      const radiusSlider = slider({
        min: 1,
        max: 100,
        step: 1,
        value: fs.radius,
        format: (v) => scaleLabel(v),
        onInput: (v) => {
          fs.radius = v;
          apply();
        },
      });

      const qualitySlider = slider({
        min: 30,
        max: 95,
        step: 1,
        value: quality * 100,
        format: (v) => `${v}%`,
        onInput: (v) => {
          quality = v / 100;
          syncInfo();
        },
      });

      const formatBox = formatSeg(["jpeg", "png", "webp"], fmt, (f) => {
        fmt = f;
        qualityField.hidden = f === "png";
      });

      const info = el("div.stats");

      const exportBtn = primaryBtn("这样导出", () => {
        if (isIdentity(fs)) {
          ws.toast("两层都是 0，什么都没拆，跟直接导出没区别");
          return;
        }
        ws.export({ format: fmt, quality, suffix: "freqsep" });
      });

      const resetBtn = ghostBtn("恢复原样", () => {
        Object.assign(fs, DEFAULT);
        syncSliders();
        ws.freqsep = { ...fs };
        apply();
      });

      const qualityField = field("质量", qualitySlider.input, qualitySlider.out);

      function scaleLabel(v) {
        const px = radiusOf(v, ws.doc?.width ?? 1000, ws.doc?.height ?? 1000);
        return px <= 1 ? "最细" : `约 ${px} 像素`;
      }

      function syncSliders() {
        smoothSlider.set(fs.smooth);
        textureSlider.set(fs.texture);
        radiusSlider.set(fs.radius);
      }

      function syncInfo() {
        paintSample(sample, fs);
        const o = normalize(fs);
        // 没有图时也把这两行显出来：它们只跟滑杆有关，正是要先看明白的东西
        const refW = ws.doc?.width ?? 1000;
        const refH = ws.doc?.height ?? 1000;
        const px = radiusOf(o.radius, refW, refH);
        const wide = Math.min(240, Math.round(px * 5));
        info.replaceChildren(
          statRow("状态", isIdentity(fs) ? "未改动" : `抹 ${o.smooth}% · 细节 ${o.texture >= 0 ? "+" : ""}${o.texture}%`),
          statRow("分离尺度", `${px} 像素（抹平 ${px}–${wide} 这一档${ws.doc ? "" : "，按 1000 像素估"}）`),
          statRow("细节倍率", `${(1 + (o.texture / 100) * TEXTURE_GAIN).toFixed(2)} 倍`),
          statRow("输出尺寸", ws.doc ? `${ws.doc.width} × ${ws.doc.height}` : "还没有图"),
        );
      }

      function apply() {
        ws.freqsep = { ...fs };
        syncInfo();
        ws.render();
      }

      function onImage() {
        fs = { ...ws.freqsep };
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
          group("小样", sample, hint("左半原样，右半拆过再合起来：大块的明暗被抹平了，细看那一层颗粒还在，底下那条硬边也还在。")),
          group(
            "抹大块",
            smoothSlider.input,
            smoothSlider.out,
            hint("只动「这一带平均是多少」那一层。细节层原样加回去，所以抹完不会像糊过 —— 毛孔、发丝、文字边缘都还在。"),
          ),
          group(
            "动细节",
            textureSlider.input,
            textureSlider.out,
            hint("往右是加质感（皮肤纹理、布料织纹），往左是抽掉细节。减到底等于整幅变成大色块。"),
          ),
          group(
            "分离尺度",
            radiusSlider.input,
            radiusSlider.out,
            hint("这一档是「多细的东西算大块」：越小，越多东西被当成大块可以抹平；越大，只抹平很大的块，中间那层当细节留着。它按画面短边折算，跟导出尺寸无关。"),
          ),
          group("输出格式", formatBox, qualityField),
          group("结果", info),
          group(
            "带走",
            exportBtn,
            resetBtn,
            hint("拆层的意义在于分开调：想要「磨平但不清爽」就抹大块、把细节加回去；想要「通透」就抹大块、细节略减。"),
          ),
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
