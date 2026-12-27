import { chips, field, formatSeg, ghostBtn, group, hint, primaryBtn, slider, statRow } from "../controls.js";
import { el } from "../../ui/dom.js";
import { DEFAULT, MODES, isIdentity, normalize, rubbing } from "../../core/rubbing.js";

const SAMPLE = 236;
const SAMPLE_H = 150;
const DEMO = { ...DEFAULT, ink: 100 };

// 小样要有一块「有刻字的暗面」、一块「粗糙的亮面」和一条中间调的渐变：
// 拓片是拿墨扑在凸起上，暗处（凹下去的笔画）留纸、亮处（凸起的石面）吃墨，
// 一片均匀灰里既看不出方向，也看不出点密度怎么还原灰阶。
function paintSource() {
  const img = new ImageData(SAMPLE, SAMPLE_H);
  const d = img.data;
  for (let y = 0; y < SAMPLE_H; y++) {
    for (let x = 0; x < SAMPLE; x++) {
      const i = (y * SAMPLE + x) * 4;
      const t = y / (SAMPLE_H - 1);
      let r = 196 + t * 40;
      let g = 190 + t * 40;
      let b = 178 + t * 40;
      // 左上角一块暗的「刻痕区」（拓片里留纸，是浅色）
      if (x > 16 && x < 104 && y > 18 && y < 62) {
        r = 26;
        g = 24;
        b = 22;
      }
      // 底部一条中间调渐变带，看排点多密
      if (y > 108) {
        const k = (x - 12) / (SAMPLE - 24);
        const v = Math.round(96 + k * 120);
        r = v;
        g = v - 4;
        b = v - 10;
      }
      // 右侧一块很亮的凸起（吃满墨）
      if (x > 150 && y > 22 && y < 96) {
        r = 248;
        g = 246;
        b = 240;
      }
      d[i] = r;
      d[i + 1] = g;
      d[i + 2] = b;
      d[i + 3] = 255;
    }
  }
  return img;
}

// 左半原图、右半拓完，中间一条深线：一眼看得出暗处留纸、亮处吃墨。
function paintSample(canvas, src, o) {
  const ctx = canvas.getContext("2d");
  if (!ctx || !src) return;
  const half = SAMPLE >> 1;
  const out = new ImageData(new Uint8ClampedArray(src.data), SAMPLE, SAMPLE_H);
  rubbing(out.data, SAMPLE, SAMPLE_H, o);
  const img = new ImageData(new Uint8ClampedArray(src.data), SAMPLE, SAMPLE_H);
  for (let y = 0; y < SAMPLE_H; y++) {
    for (let x = half; x < SAMPLE; x++) {
      const i = (y * SAMPLE + x) * 4;
      img.data[i] = out.data[i];
      img.data[i + 1] = out.data[i + 1];
      img.data[i + 2] = out.data[i + 2];
    }
    const j = (y * SAMPLE + half) * 4;
    img.data[j] = 40;
    img.data[j + 1] = 36;
    img.data[j + 2] = 32;
  }
  ctx.putImageData(img, 0, 0);
}

export function rubbingPanel(ws) {
  return {
    title: "拓片",
    desc: "把墨扑在画面凸起的地方：亮处吃墨、暗处留纸，灰阶靠点的疏密还原 —— 拓碑、拓硬币、拓树皮都是这个做法。",
    build() {
      let rb = { ...ws.rubbing };
      let fmt = "png";
      let quality = 0.92;
      const source = paintSource();

      const sample = el("canvas.px-pic");
      sample.width = SAMPLE;
      sample.height = SAMPLE_H;

      const modeBox = chips(
        MODES.map((m) => [m[0], m[1].replace(/（.*）$/, "")]),
        rb.mode,
        (key) => {
          rb.mode = key;
          apply();
        },
      );

      const ink = slider({
        min: 0,
        max: 100,
        step: 1,
        value: rb.ink,
        format: (v) => (v === 0 ? "不动" : `${v}%`),
        onInput: (v) => {
          rb.ink = v;
          apply();
        },
      });

      const contrast = slider({
        min: 0,
        max: 100,
        step: 1,
        value: rb.contrast,
        format: (v) => (v === 0 ? "很淡" : v > 70 ? "很硬" : `${v}%`),
        onInput: (v) => {
          rb.contrast = v;
          apply();
        },
      });

      const dot = slider({
        min: 0,
        max: 100,
        step: 1,
        value: rb.dot,
        format: (v) => `${v}%`,
        onInput: (v) => {
          rb.dot = v;
          apply();
        },
      });

      const grain = slider({
        min: 0,
        max: 100,
        step: 1,
        value: rb.grain,
        format: (v) => (v === 0 ? "光洁" : `纸齿 ${v}%`),
        onInput: (v) => {
          rb.grain = v;
          apply();
        },
      });

      const bleed = slider({
        min: 0,
        max: 100,
        step: 1,
        value: rb.bleed,
        format: (v) => (v === 0 ? "不晕" : `墨晕 ${v}%`),
        onInput: (v) => {
          rb.bleed = v;
          apply();
        },
      });

      const seed = slider({
        min: 1,
        max: 99,
        step: 1,
        value: rb.seed,
        format: (v) => `第 ${v} 张`,
        onInput: (v) => {
          rb.seed = v;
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

      const qualityField = field("质量", qualitySlider.input, qualitySlider.out);

      const formatBox = formatSeg(["png", "jpeg", "webp"], fmt, (f) => {
        fmt = f;
        qualityField.hidden = f === "png";
      });

      const info = el("div.stats");

      const exportBtn = primaryBtn("拓下来导出", () => {
        if (isIdentity(rb)) {
          ws.toast("墨量是 0，整幅还是原图，跟直接导出没区别");
          return;
        }
        ws.export({ format: fmt, quality, suffix: "rubbing" });
      });

      const resetBtn = ghostBtn("不拓", () => {
        rb = { ...DEFAULT };
        syncSliders();
        ws.rubbing = { ...rb };
        apply();
      });

      function syncSliders() {
        modeBox.set(rb.mode);
        ink.set(rb.ink);
        contrast.set(rb.contrast);
        dot.set(rb.dot);
        grain.set(rb.grain);
        bleed.set(rb.bleed);
        seed.set(rb.seed);
      }

      function syncInfo() {
        paintSample(sample, source, isIdentity(rb) ? DEMO : normalize(rb));
        const n = normalize(rb);
        if (!ws.doc) {
          info.replaceChildren(statRow("输出尺寸", "还没有图"));
          return;
        }
        info.replaceChildren(
          statRow("状态", isIdentity(rb) ? "未改动" : `墨量 ${n.ink}%`),
          statRow("方向", n.mode === "stele" ? "亮处吃墨（碑刻）" : "暗处吃墨（剪影）"),
          statRow("纸齿", n.grain === 0 ? "光洁无纸纹" : `${n.grain}%`),
          statRow("点", n.dot < 30 ? "细点" : n.dot > 72 ? "粗点" : "中点"),
          statRow("墨晕", n.bleed === 0 ? "不晕" : `${n.bleed}%`),
          statRow("输出尺寸", `${ws.doc.width} × ${ws.doc.height}`),
        );
      }

      function apply() {
        ws.rubbing = { ...rb };
        syncInfo();
        ws.render();
      }

      function onImage() {
        rb = { ...ws.rubbing };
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
            hint("左半原图、右半拓完：左边那块暗的刻痕区会留成纸色，右边那块亮的石面会被墨吃满。"),
          ),
          group(
            "方向",
            modeBox,
            hint("碑刻是墨扑在凸起的石面上，所以亮处吃墨；剪影正好相反，是暗处留下。先想清楚要哪一种，别把字看不见了。"),
          ),
          group(
            "墨",
            field("墨量", ink.input, ink.out),
            hint("墨是黑白两层，不是把画面调暗：灰阶全靠点有多密还原回来。"),
            field("反差", contrast.input, contrast.out),
            hint("反差把明暗差拉开再二值化：原图本来就灰的时候往大调，不然拓出来一团糊。"),
          ),
          group(
            "点",
            field("点大小", dot.input, dot.out),
            hint("点越小越像宣纸上的飞白，越大越像粗糙的瓦当拓；同一格子里点的大小不改变着墨比例。"),
            field("纸齿", grain.input, grain.out),
            hint("纸面的纤维起伏，以中间值为中心上下抖 —— 否则整幅会平白暗一档。"),
          ),
          group(
            "墨晕",
            field("晕开", bleed.input, bleed.out),
            hint("墨在纸纤维里洇出去一点，交界处会发闷；要干净的硬边就拉到 0。"),
          ),
          group(
            "随机",
            field("纹理号", seed.input, seed.out),
            hint("点阵的排布、纸齿的抖动全靠这个号算出来：同一号预览和导出对得上，换号就是另一张拓片。"),
          ),
          group("输出格式", formatBox, qualityField, hint("拓片是硬边黑白，JPEG 会在点的四周渗出灰雾；要干净就选 PNG。")),
          group("结果", info),
          group(
            "带走",
            exportBtn,
            resetBtn,
            hint("它会把整幅换成黑白两层 —— 只拓画面中间那块，先用局部蒙版圈出来。"),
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
