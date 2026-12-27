import { chips, field, formatSeg, ghostBtn, group, hint, primaryBtn, slider, statRow } from "../controls.js";
import { el } from "../../ui/dom.js";
import { DEFAULT, MAX_REACH, MIN_REACH, TINTS, frost, isIdentity, normalize, tintOf } from "../../core/frost.js";

const SAMPLE = 264;
const SAMPLE_H = 176;
const SCALE = 2;
// 小样上直接跑满强度 —— 强度 0 的时候什么也看不见，看不出这功能是干什么的
const DEMO = { ...DEFAULT, amount: 100 };

// 小样要能衬出霜的白枝：画一个暗的冷色渐变，右下角压一块暖色斑，
// 这样「霜盖在图上」这件事在小样上一眼可见（白枝跨过明暗两种底色）。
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
      const warm = Math.exp(-(((u - 0.72) / 0.28) ** 2) - (((v - 0.7) / 0.34) ** 2));
      // 底：冷色渐变
      let r = 26 + u * 30;
      let g = 44 + v * 26;
      let b = 68 + (1 - v) * 22;
      // 暖斑
      r += warm * 150;
      g += warm * 84;
      b += warm * 20;
      d[i] = Math.min(255, r);
      d[i + 1] = Math.min(255, g);
      d[i + 2] = Math.min(255, b);
      d[i + 3] = 255;
    }
  }
  return img;
}

export function frostPanel(ws) {
  return {
    title: "冰纹",
    desc: "把画面冻上一层霜：从边缘往里长出枝晶，越靠近边缘越密，画面中间还清着。",
    build() {
      let pc = { ...ws.frost };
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

      const reach = slider({
        min: MIN_REACH,
        max: MAX_REACH,
        step: 1,
        value: pc.reach,
        format: (v) => `${v}%`,
        onInput: (v) => {
          pc.reach = v;
          apply();
        },
      });

      const density = slider({
        min: 0,
        max: 100,
        step: 1,
        value: pc.density,
        format: (v) => (v === 0 ? "不结霜" : `${v}%`),
        onInput: (v) => {
          pc.density = v;
          apply();
        },
      });

      const branch = slider({
        min: 0,
        max: 100,
        step: 1,
        value: pc.branch,
        format: (v) => (v <= 15 ? "一团毛" : v >= 85 ? "放射枝" : `${v}%`),
        onInput: (v) => {
          pc.branch = v;
          apply();
        },
      });

      const thickness = slider({
        min: 0,
        max: 100,
        step: 1,
        value: pc.thickness,
        format: (v) => (v === 0 ? "极细" : v >= 85 ? "厚冰壳" : `${v}%`),
        onInput: (v) => {
          pc.thickness = v;
          apply();
        },
      });

      const glow = slider({
        min: 0,
        max: 100,
        step: 1,
        value: pc.glow,
        format: (v) => (v <= 15 ? "透明冰" : v >= 85 ? "白霜" : `${v}%`),
        onInput: (v) => {
          pc.glow = v;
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

      const shuffleBtn = ghostBtn("换一层霜", () => {
        pc.seed = (pc.seed + 1 + Math.floor(Math.random() * 97)) % 100000;
        ws.frost = { ...pc };
        apply();
      });

      const exportBtn = primaryBtn("冻好并导出", () => {
        if (isIdentity(pc)) {
          ws.toast("强度是 0，还是原来那张");
          return;
        }
        ws.export({ format: fmt, quality, suffix: "frost" });
      });

      const resetBtn = ghostBtn("换回原图", () => {
        pc = { ...DEFAULT };
        syncSliders();
        ws.frost = { ...pc };
        apply();
      });

      function syncSliders() {
        amount.set(pc.amount);
        reach.set(pc.reach);
        density.set(pc.density);
        branch.set(pc.branch);
        thickness.set(pc.thickness);
        glow.set(pc.glow);
        tintBox.set(pc.tint);
      }

      function syncInfo() {
        const n = normalize(pc);
        const run = isIdentity(pc) ? DEMO : n;
        const ctx = sample.getContext("2d");
        let res = { coverage: 0, stuck: 0, reachedPct: 0, depth: 0 };
        if (ctx) {
          const img = new ImageData(new Uint8ClampedArray(source.data), sample.width, sample.height);
          res = frost(img.data, sample.width, sample.height, run);
          ctx.putImageData(img, 0, 0);
        }
        const t = tintOf(n.tint);
        const rows = [
          statRow("状态", isIdentity(pc) ? "未改动" : `强度 ${n.amount}%`),
          statRow("霜盖住多少", `${(res.coverage * 100).toFixed(1)}%（小样）`),
          statRow("伸长到多深", `${(res.reachedPct * 100).toFixed(0)}% 的画面短边`),
          statRow("枝的疏密", n.density === 0 ? "不结霜" : `${n.density}%`),
          statRow("枝的形态", n.branch <= 15 ? "一团毛" : n.branch >= 85 ? "放射枝" : "自然枝"),
          statRow("霜壳粗细", n.thickness === 0 ? "极细" : n.thickness >= 85 ? "厚冰壳" : `${n.thickness}%`),
          statRow("霜的亮度", n.glow <= 15 ? "透明冰" : n.glow >= 85 ? "白霜" : `${n.glow}%`),
          statRow("霜的颜色", `${TINTS.find(([k]) => k === n.tint)?.[1] ?? n.tint}（暗 rgb(${t.lo.join(", ")}) → 亮 rgb(${t.hi.join(", ")})）`),
          statRow("层号", String(n.seed)),
          statRow("输出尺寸", ws.doc ? `${ws.doc.width} × ${ws.doc.height}` : "还没有图"),
        ];
        info.replaceChildren(...rows);
      }

      function apply() {
        ws.frost = { ...pc };
        syncInfo();
        ws.render();
      }

      function onImage() {
        pc = { ...ws.frost };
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
            hint("小样上跑的是同一套参数。白色的是霜枝，它们从四个边往里长，中间那一块是还清着的地方。"),
          ),
          group("强度", field("强度", amount.input, amount.out), hint("强度拉满是整层霜，拉到一半是盖在原图上。")),
          group(
            "霜的范围",
            field("伸到多深", reach.input, reach.out),
            field("枝的疏密", density.input, density.out),
            hint("伸到多深决定霜往里长多远；枝的疏密决定同时有多少丛霜在长。疏密拉到 0 就完全不结霜。"),
          ),
          group(
            "枝的形态",
            field("分枝倾向", branch.input, branch.out),
            field("霜壳粗细", thickness.input, thickness.out),
            hint("分枝倾向低的时候枝是各向同性的一团毛，高的时候朝画面外放射；霜壳粗细决定每根枝盖住多宽。"),
          ),
          group(
            "霜本身",
            field("霜的亮度", glow.input, glow.out),
            hint("亮度低是透明冰（底图还看得清楚），高是白霜（几乎盖住原图）。"),
          ),
          group("霜色", tintBox, hint("霜只负责结构与明暗，颜色换的是霜层本身，不换底图。")),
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
