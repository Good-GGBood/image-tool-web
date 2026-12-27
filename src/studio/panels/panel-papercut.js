import { chips, field, formatSeg, ghostBtn, group, hint, primaryBtn, seg, slider, statRow } from "../controls.js";
import { el } from "../../ui/dom.js";
import { DEFAULT, KINDS, PRESETS, isIdentity, normalize, presetOf, papercut, shadowLength } from "../../core/papercut.js";

const SAMPLE = 240;
const SAMPLE_H = 152;
const DEMO = { ...DEFAULT, amount: 100 };

// 小样要一眼看出「这是纸」：左边墙、中间一扇亮窗（孤岛）、右边一根暗柱子、下面一条桌面。
// 亮窗是孤岛 —— 它四周背光侧必须有影子，否则就是色调分离。
function paintSource() {
  const img = new ImageData(SAMPLE, SAMPLE_H);
  const d = img.data;
  for (let y = 0; y < SAMPLE_H; y++) {
    for (let x = 0; x < SAMPLE; x++) {
      const i = (y * SAMPLE + x) * 4;
      const u = x / (SAMPLE - 1);
      const v = y / (SAMPLE_H - 1);
      // 墙：左上亮、右下暗的斜向渐变
      let r = 176 - 26 * (u * 0.6 + v * 0.4);
      let g = 172 - 26 * (u * 0.6 + v * 0.4);
      let b = 164 - 24 * (u * 0.6 + v * 0.4);
      // 桌面：下面三分之一，深一档
      if (v > 0.66) {
        r = 96;
        g = 84;
        b = 70;
      }
      // 亮窗：一块孤岛
      if (u > 0.16 && u < 0.44 && v > 0.14 && v < 0.46) {
        r = 244;
        g = 238;
        b = 216;
        if (u > 0.29 && u < 0.31) {
          r = 208;
          g = 200;
          b = 182;
        }
        if (v > 0.29 && v < 0.31) {
          r = 208;
          g = 200;
          b = 182;
        }
      }
      // 暗柱：右侧一条
      if (u > 0.72 && u < 0.86 && v > 0.1 && v < 0.66) {
        r = 62;
        g = 56;
        b = 52;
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
  const half = SAMPLE >> 1;
  const out = new ImageData(new Uint8ClampedArray(src.data), SAMPLE, SAMPLE_H);
  last = papercut(out.data, SAMPLE, SAMPLE_H, o);
  const img = new ImageData(new Uint8ClampedArray(src.data), SAMPLE, SAMPLE_H);
  for (let y = 0; y < SAMPLE_H; y++) {
    for (let x = half; x < SAMPLE; x++) {
      const i = (y * SAMPLE + x) * 4;
      img.data[i] = out.data[i];
      img.data[i + 1] = out.data[i + 1];
      img.data[i + 2] = out.data[i + 2];
    }
    const j = (y * SAMPLE + half) * 4;
    img.data[j] = 96;
    img.data[j + 1] = 92;
    img.data[j + 2] = 88;
  }
  ctx.putImageData(img, 0, 0);
}

export function papercutPanel(ws) {
  return {
    title: "剪纸",
    desc: "把画面剪成几层纸叠起来：按亮度分层，每层一张平色的纸，上层的切口在下一层上投一道短影子。层数、层厚、光向、纸面都能调。",
    build() {
      let pc = { ...ws.papercut };
      let fmt = "png";
      let quality = 0.92;
      const source = paintSource();

      const sample = el("canvas.px-pic");
      sample.width = SAMPLE;
      sample.height = SAMPLE_H;

      const kindBox = seg(KINDS, pc.kind, (k) => {
        pc.kind = k;
        apply();
      });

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

      const layers = slider({
        min: 2,
        max: 8,
        step: 1,
        value: pc.layers,
        format: (v) => `${v} 层`,
        onInput: (v) => {
          pc.layers = v;
          apply();
        },
      });

      const depth = slider({
        min: 0,
        max: 100,
        step: 1,
        value: pc.depth,
        format: (v) => (v === 0 ? "贴死" : `${v}%`),
        onInput: (v) => {
          pc.depth = v;
          apply();
        },
      });

      const light = slider({
        min: 0,
        max: 360,
        step: 5,
        value: pc.light,
        format: (v) => {
          const name = v === 0 || v === 360 ? "上" : v === 90 ? "右" : v === 180 ? "下" : v === 270 ? "左" : v === 315 ? "左上" : v === 225 ? "右上" : v === 135 ? "右下" : v === 45 ? "左下" : "";
          return name ? `光从${name}来` : `${v}°`;
        },
        onInput: (v) => {
          pc.light = v;
          apply();
        },
      });

      const soft = slider({
        min: 0,
        max: 100,
        step: 1,
        value: pc.soft,
        format: (v) => (v === 0 ? "硬边" : `${v}%`),
        onInput: (v) => {
          pc.soft = v;
          apply();
        },
      });

      const fiber = slider({
        min: 0,
        max: 100,
        step: 1,
        value: pc.fiber,
        format: (v) => (v === 0 ? "光面" : `${v}%`),
        onInput: (v) => {
          pc.fiber = v;
          apply();
        },
      });

      const seed = slider({
        min: 1,
        max: 99,
        step: 1,
        value: pc.seed,
        format: (v) => `第 ${v} 张`,
        onInput: (v) => {
          pc.seed = v;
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

      const exportBtn = primaryBtn("剪好并导出", () => {
        if (isIdentity(pc)) {
          ws.toast("强度是 0，还是原来那张，跟直接导出没区别");
          return;
        }
        ws.export({ format: fmt, quality, suffix: "papercut" });
      });

      const resetBtn = ghostBtn("换回原图", () => {
        pc = { ...DEFAULT };
        syncSliders();
        ws.papercut = { ...pc };
        apply();
      });

      function syncSliders() {
        kindBox.set(pc.kind);
        amount.set(pc.amount);
        layers.set(pc.layers);
        depth.set(pc.depth);
        light.set(pc.light);
        soft.set(pc.soft);
        fiber.set(pc.fiber);
        seed.set(pc.seed);
      }

      function syncInfo() {
        paintSample(sample, source, isIdentity(pc) ? DEMO : normalize(pc));
        const n = normalize(pc);
        if (!ws.doc) {
          info.replaceChildren(statRow("输出尺寸", "还没有图"));
          return;
        }
        const w = ws.doc.width;
        const h = ws.doc.height;
        const kind = KINDS.find((k) => k[0] === n.kind);
        info.replaceChildren(
          statRow("状态", isIdentity(pc) ? "未改动" : `强度 ${n.amount}%`),
          statRow("纸", kind ? kind[1] : n.kind),
          statRow("层数", `${n.layers} 层${last ? `（这张图上用满 ${last.sheets} 层）` : ""}`),
          statRow("影子长度", `约 ${shadowLength(n.depth, w, h)} 像素`),
          statRow("影子 / 切口", last ? `${last.shadowed} / ${last.edges} 像素（小样）` : "—"),
          statRow("光向", `${n.light}°`),
          statRow("纸面", n.fiber === 0 ? "光面" : `纤维 ${n.fiber}%`),
          statRow("输出尺寸", `${w} × ${h}`),
        );
      }

      function apply() {
        ws.papercut = { ...pc };
        syncInfo();
        ws.render();
      }

      function onImage() {
        pc = { ...ws.papercut };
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
            hint("左半原图、右半剪开。看那扇亮窗：它的右下必须有一道影子 —— 没有影子的亮块是色调分离，不是剪纸。"),
          ),
          group(
            "纸",
            kindBox,
            hint("彩纸是每层一个平均色，白卡是整幅一张纸、全靠影子分出层次（像纸雕照片）。"),
          ),
          group(
            "层",
            field("强度", amount.input, amount.out),
            field("层数", layers.input, layers.out),
            field("层厚", depth.input, depth.out),
            hint("层数决定这叠纸有多厚：层多则色阶细、每层薄，影子也短；层少则大块分明，像海报。"),
          ),
          group(
            "光",
            field("光向", light.input, light.out),
            field("影子软硬", soft.input, soft.out),
            hint("影子只落在下一层上，方向永远背着光；软硬只改它淡得多快，不改方向。"),
          ),
          group(
            "纸面",
            field("纤维", fiber.input, fiber.out),
            field("纸号", seed.input, seed.out),
            presetBox,
            hint("纤维是纸自己的纹理，很细；同一号每次一样，预览和导出对得上。"),
          ),
          group("输出格式", formatBox, qualityField, hint("平色块最怕 JPEG：层与层之间会出现一圈脏边，切口也不干净。要留纸感就选 PNG。")),
          group("结果", info),
          group(
            "带走",
            exportBtn,
            resetBtn,
            hint("它排在整条链的最后：剪的是印好的成品，前面所有效果（网点、颗粒、打样）都印在这张纸上；卷角在它后面，折的是剪好的纸。"),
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
