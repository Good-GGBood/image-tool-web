import { chips, field, formatSeg, ghostBtn, group, hint, primaryBtn, slider, statRow } from "../controls.js";
import { el } from "../../ui/dom.js";
import { PRESETS, isIdentity, normalize, presetOf, weave } from "../../core/weave.js";

const SAMPLE = 236;
const SAMPLE_H = 150;
const DEMO = { amount: 100, strips: 12, gap: 18, depth: 45, sway: 30, seed: 7 };

// 小样要有横竖两个方向都能认出来的东西：编织是把画面切成条再一上一下压起来，
// 一片平的地方编完还是平的，只有格子线。所以这里画左亮右暗的一块底，
// 中间放一个圆和一条横杠，编完能看出「条子还是根条子，但被切断又错开了」。
function paintSource() {
  const img = new ImageData(SAMPLE, SAMPLE_H);
  const d = img.data;
  for (let y = 0; y < SAMPLE_H; y++) {
    for (let x = 0; x < SAMPLE; x++) {
      const i = (y * SAMPLE + x) * 4;
      const t = x / (SAMPLE - 1);
      let r = 214 - t * 116;
      let g = 196 - t * 96;
      let b = 160 - t * 70;
      const sx = (x - 156) / 34;
      const sy = (y - 44) / 26;
      if (sx * sx + sy * sy < 1) {
        r = 56;
        g = 92;
        b = 148;
      }
      if (y > 104 && y < 124 && x > 24 && x < 208) {
        r = 238;
        g = 212;
        b = 96;
      }
      const noise = ((x * 37 + y * 61) % 11) - 5;
      d[i] = r + noise;
      d[i + 1] = g + noise;
      d[i + 2] = b + noise;
      d[i + 3] = 255;
    }
  }
  return img;
}

// 左半原图、右半编完，中间一条白线：一眼看得出条子被切开、一上一下压着、
// 缝里露出纸色，以及被压下去那根条子整体让开的那一点错位。
function paintSample(canvas, src, o) {
  const ctx = canvas.getContext("2d");
  if (!ctx || !src) return;
  const half = SAMPLE >> 1;
  const out = new ImageData(new Uint8ClampedArray(src.data), SAMPLE, SAMPLE_H);
  weave(out.data, SAMPLE, SAMPLE_H, o);
  const img = new ImageData(new Uint8ClampedArray(src.data), SAMPLE, SAMPLE_H);
  for (let y = 0; y < SAMPLE_H; y++) {
    for (let x = half; x < SAMPLE; x++) {
      const i = (y * SAMPLE + x) * 4;
      img.data[i] = out.data[i];
      img.data[i + 1] = out.data[i + 1];
      img.data[i + 2] = out.data[i + 2];
    }
    const j = (y * SAMPLE + half) * 4;
    img.data[j] = 250;
    img.data[j + 1] = 250;
    img.data[j + 2] = 250;
  }
  ctx.putImageData(img, 0, 0);
}

export function weavePanel(ws) {
  return {
    title: "编织",
    desc: "把画面切成条，横竖一上一下压起来：被压下去的条子往里让一线，缝里露出底下的纸。",
    build() {
      let wv = { ...ws.weave };
      let fmt = "jpeg";
      let quality = 0.92;
      const source = paintSource();

      const sample = el("canvas.px-pic");
      sample.width = SAMPLE;
      sample.height = SAMPLE_H;

      const amount = slider({
        min: 0,
        max: 100,
        step: 1,
        value: wv.amount,
        format: (v) => (v === 0 ? "不动" : `${v}%`),
        onInput: (v) => {
          wv.amount = v;
          apply();
        },
      });

      const strips = slider({
        min: 3,
        max: 30,
        step: 1,
        value: wv.strips,
        format: (v) => `${v} 条`,
        onInput: (v) => {
          wv.strips = v;
          apply();
        },
      });

      const gap = slider({
        min: 0,
        max: 60,
        step: 1,
        value: wv.gap,
        format: (v) => (v === 0 ? "不留缝" : `${v}%`),
        onInput: (v) => {
          wv.gap = v;
          apply();
        },
      });

      const depth = slider({
        min: 0,
        max: 100,
        step: 1,
        value: wv.depth,
        format: (v) => (v === 0 ? "没厚薄" : `${v}%`),
        onInput: (v) => {
          wv.depth = v;
          apply();
        },
      });

      const sway = slider({
        min: 0,
        max: 100,
        step: 1,
        value: wv.sway,
        format: (v) => (v === 0 ? "不挪" : `${v}%`),
        onInput: (v) => {
          wv.sway = v;
          apply();
        },
      });

      const seed = slider({
        min: 1,
        max: 99,
        step: 1,
        value: wv.seed,
        format: (v) => `第 ${v} 张`,
        onInput: (v) => {
          wv.seed = v;
          apply();
        },
      });

      const presetBox = chips(
        PRESETS.map((p) => [p.key, p.label]),
        isIdentity(ws.weave) ? "none" : "",
        (key) => {
          const preset = presetOf(key);
          if (!preset) return;
          Object.assign(wv, preset);
          syncSliders();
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
          syncInfo();
        },
      });

      const qualityField = field("质量", qualitySlider.input, qualitySlider.out);

      const formatBox = formatSeg(["jpeg", "png", "webp"], fmt, (f) => {
        fmt = f;
        qualityField.hidden = f === "png";
      });

      const info = el("div.stats");

      const exportBtn = primaryBtn("这样导出", () => {
        if (isIdentity(wv)) {
          ws.toast("强度是 0，一根条子都没编，跟直接导出没区别");
          return;
        }
        ws.export({ format: fmt, quality, suffix: "weave" });
      });

      const resetBtn = ghostBtn("不编", () => {
        Object.assign(wv, { amount: 0 });
        syncSliders();
        ws.weave = { ...wv };
        apply();
      });

      function syncSliders() {
        amount.set(wv.amount);
        strips.set(wv.strips);
        gap.set(wv.gap);
        depth.set(wv.depth);
        sway.set(wv.sway);
        seed.set(wv.seed);
      }

      function syncPresets() {
        const hit = PRESETS.find(
          (p) =>
            p.amount === wv.amount &&
            p.strips === wv.strips &&
            p.gap === wv.gap &&
            p.depth === wv.depth &&
            p.sway === wv.sway &&
            p.seed === wv.seed,
        );
        presetBox.set(hit ? hit.key : "");
      }

      function syncInfo() {
        paintSample(sample, source, isIdentity(wv) ? DEMO : normalize(wv));
        if (!ws.doc) {
          info.replaceChildren(statRow("输出尺寸", "还没有图"));
          return;
        }
        const n = normalize(wv);
        info.replaceChildren(
          statRow("状态", isIdentity(wv) ? "未改动" : `编到 ${n.amount}%`),
          statRow("条子", `${n.strips} × ${n.strips} 根`),
          statRow("缝宽", n.gap === 0 ? "紧贴，不留缝" : `${n.gap}% 短边`),
          statRow("错位", n.sway === 0 ? "每根都在正中" : `${n.sway}%`),
          statRow("厚薄", n.depth === 0 ? "平的" : `斜面 ${n.depth}%`),
          statRow("输出尺寸", `${ws.doc.width} × ${ws.doc.height}`),
        );
      }

      function apply() {
        ws.weave = { ...wv };
        syncPresets();
        syncInfo();
        ws.render();
      }

      function onImage() {
        wv = { ...ws.weave };
        syncSliders();
        syncPresets();
        syncInfo();
      }

      const offLoad = ws.on("load", onImage);
      const offSelect = ws.on("select", onImage);
      const offHistory = ws.on("history", onImage);

      syncPresets();
      syncInfo();

      return {
        nodes: [
          group(
            "小样",
            sample,
            hint("左半原图、右半编完：看条子怎么一上一下压着、缝里露出的纸色，以及被压下去那根整体让开的一点。"),
          ),
          group("预设", presetBox, hint("「草席」最平常；「缎带」条少缝细、错位大；「粗篾」条最粗缝最宽；「细锦」条最多，适合小图。")),
          group(
            "编多少",
            field("强度", amount.input, amount.out),
            hint("强度是和原图混合，不是替换：拉到中间能同时看见照片和席子两层。"),
          ),
          group(
            "条子",
            field("条数", strips.input, strips.out),
            field("缝隙", gap.input, gap.out),
            hint("条数决定一格有多细；缝隙是按短边的像素算的，条子再多缝也不会细到看不见。"),
          ),
          group(
            "压感",
            field("厚薄", depth.input, depth.out),
            field("错位", sway.input, sway.out),
            hint("厚薄给每根条子两侧加光加暗，看着像有厚度；错位是被压下去那根整体让开一线，缝因此不是等宽的。"),
          ),
          group(
            "随机",
            field("纹理号", seed.input, seed.out),
            hint("哪根压哪根、让开多少全靠这个号算出来：同一号每次一样（预览和导出对得上），换号就是另一张席子。"),
          ),
          group("输出格式", formatBox, qualityField, hint("条子边缘是一圈硬边，JPEG 容易在缝上出块；想留住那道缝就选 PNG。")),
          group("结果", info),
          group(
            "带走",
            exportBtn,
            resetBtn,
            hint("它会把画面切成条、再也拼不回原样 —— 想留住某块内容，先用局部蒙版避开。"),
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
