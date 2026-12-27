import { chips, field, formatSeg, ghostBtn, group, hint, primaryBtn, seg, slider, statRow } from "../controls.js";
import { el } from "../../ui/dom.js";
import {
  DEFAULT,
  PRESETS,
  TILES,
  isIdentity,
  normalize,
  presetOf,
  stereogram,
  stripeWidthOf,
  widthAt,
} from "../../core/stereogram.js";

const SAMPLE = 264;
const SAMPLE_H = 176;
const SCALE = 2;
const DEMO = { ...DEFAULT, amount: 100 };

// 小样要有明确的「远近」：一个凸起来的圆盘 + 一条斜着退远的带子。
// 立体画的画面本身是一片花纹，看不出内容 —— 能看的只有深度图，所以再给一张深度缩略图。
function paintSource() {
  const w = SAMPLE * SCALE;
  const h = SAMPLE_H * SCALE;
  const img = new ImageData(w, h);
  const d = img.data;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      // 底：从上往下变亮（越远越亮）
      let v = 40 + 170 * (y / (h - 1));
      const dx = x - w * 0.36;
      const dy = y - h * 0.42;
      const r = Math.hypot(dx, dy);
      if (r < w * 0.16) v = 18 + 30 * (r / (w * 0.16));
      const band = Math.abs(y - (h * 0.78 + Math.sin(x / 26) * 10));
      if (band < 7) v = 12;
      d[i] = v;
      d[i + 1] = v;
      d[i + 2] = v;
      d[i + 3] = 255;
    }
  }
  return img;
}

export function stereogramPanel(ws) {
  return {
    title: "立体画",
    desc: "把照片藏进一片花纹里：看着只是噪点，把眼睛失焦（或者斗鸡眼）看过去，花纹里会浮出一个凸起来的形状。",
    build() {
      let pc = { ...ws.stereogram };
      let fmt = "png";
      let quality = 0.92;
      const source = paintSource();

      const sample = el("canvas.px-pic");
      sample.width = SAMPLE * SCALE;
      sample.height = SAMPLE_H * SCALE;
      sample.style.width = `${SAMPLE}px`;
      sample.style.height = `${SAMPLE_H}px`;

      const depthView = el("canvas.px-pic");
      depthView.width = SAMPLE;
      depthView.height = SAMPLE_H;
      depthView.style.width = `${SAMPLE / 2}px`;
      depthView.style.height = `${SAMPLE_H / 2}px`;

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

      const stripes = slider({
        min: 3,
        max: 24,
        step: 1,
        value: pc.stripes,
        format: (v) => `${v} 条`,
        onInput: (v) => {
          pc.stripes = v;
          apply();
        },
      });

      const depth = slider({
        min: 0,
        max: 100,
        step: 1,
        value: pc.depth,
        format: (v) => (v === 0 ? "全平" : `${v}%`),
        onInput: (v) => {
          pc.depth = v;
          apply();
        },
      });

      const dot = slider({
        min: 1,
        max: 10,
        step: 1,
        value: pc.dot,
        format: (v) => `${v}`,
        onInput: (v) => {
          pc.dot = v;
          apply();
        },
      });

      const tileBox = seg(TILES, pc.tile, (k) => {
        pc.tile = k;
        dotField.hidden = k !== "dots";
        apply();
      });

      const sideBox = seg(
        [
          ["near", "暗处近"],
          ["far", "暗处远"],
        ],
        pc.invert ? "far" : "near",
        (k) => {
          pc.invert = k === "far";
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

      const dotField = field("点大小", dot.input, dot.out);
      dotField.hidden = pc.tile !== "dots";

      const shuffleBtn = ghostBtn("换一批点", () => {
        pc.seed = (pc.seed + 1 + Math.floor(Math.random() * 97)) % 100000;
        ws.stereogram = { ...pc };
        apply();
      });

      const exportBtn = primaryBtn("藏好并导出", () => {
        if (isIdentity(pc)) {
          ws.toast("强度是 0，还是原来那张");
          return;
        }
        ws.export({ format: fmt, quality, suffix: "stereogram" });
      });

      const resetBtn = ghostBtn("换回原图", () => {
        pc = { ...DEFAULT };
        syncSliders();
        ws.stereogram = { ...pc };
        apply();
      });

      function syncSliders() {
        amount.set(pc.amount);
        stripes.set(pc.stripes);
        depth.set(pc.depth);
        dot.set(pc.dot);
        tileBox.set(pc.tile);
        sideBox.set(pc.invert ? "far" : "near");
        dotField.hidden = pc.tile !== "dots";
      }

      function paintSample(o) {
        const ctx = sample.getContext("2d");
        const dctx = depthView.getContext("2d");
        if (!ctx || !dctx) return;
        const img = new ImageData(new Uint8ClampedArray(source.data), sample.width, sample.height);
        stereogram(img.data, sample.width, sample.height, o);
        ctx.putImageData(img, 0, 0);

        // 深度缩略图：暗 = 近，跟效果里用的深度一致
        const dv = dctx.createImageData(depthView.width, depthView.height);
        for (let y = 0; y < depthView.height; y++) {
          const sy = Math.min(sample.height - 1, Math.floor((y * sample.height) / depthView.height));
          for (let x = 0; x < depthView.width; x++) {
            const sx = Math.min(sample.width - 1, Math.floor((x * sample.width) / depthView.width));
            const si = (sy * sample.width + sx) * 4;
            const lum = (source.data[si] * 77 + source.data[si + 1] * 151 + source.data[si + 2] * 28) >> 8;
            const v = o.invert ? lum : 255 - lum;
            const di = (y * depthView.width + x) * 4;
            dv.data[di] = v;
            dv.data[di + 1] = v;
            dv.data[di + 2] = v;
            dv.data[di + 3] = 255;
          }
        }
        dctx.putImageData(dv, 0, 0);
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
        const stripe = stripeWidthOf(w, n.stripes);
        const near = widthAt(n.depth / 100, stripe);
        const far = stripe;
        info.replaceChildren(
          statRow("状态", isIdentity(pc) ? "未改动" : `强度 ${n.amount}%`),
          statRow("条纹", `${n.stripes} 条 × ${stripe.toFixed(0)} 像素`),
          statRow("周期", `${near.toFixed(0)}–${far.toFixed(0)} 像素`),
          statRow("图案", n.tile === "photo" ? "原图花纹" : `随机点（${n.dot} 号大小）`),
          statRow("远近", n.invert ? "暗处远" : "暗处近"),
          statRow("这批的编号", `${n.seed}（换一批就是另一批点）`),
          statRow("输出尺寸", `${w} × ${h}`),
        );
      }

      function apply() {
        ws.stereogram = { ...pc };
        syncInfo();
        ws.render();
      }

      function onImage() {
        pc = { ...ws.stereogram };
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
            hint("看的方法：把屏幕当窗外，眼睛放松别对焦，等画面分成「两份」再合上；或者斗鸡眼把两份并成三份。合上的那一刻会浮出中间那个圆盘。"),
          ),
          group("藏的是什么", depthView, hint("这张是深度图，也是小样里被藏起来的东西：越暗的地方越靠前。")),
          group(
            "花纹",
            field("强度", amount.input, amount.out),
            field("条纹数", stripes.input, stripes.out),
            field("深浅", depth.input, depth.out),
            tileBox,
            dotField,
            hint("条纹越少、条纹越宽，越容易看出来；条纹多到二十几条时，手机上基本合不上。周期那一栏是按最暗的像素算的下限。"),
          ),
          group("远近", sideBox, presetBox, hint("「暗处近」是默认：照片里的阴影往前凸。反相就是亮的地方凸。")),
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
