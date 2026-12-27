import { field, formatSeg, ghostBtn, group, hint, primaryBtn, seg, slider, statRow } from "../controls.js";
import { el } from "../../ui/dom.js";
import {
  DEFAULT,
  IRE_BANDS,
  MODES,
  bandOf,
  isIdentity,
  normalize,
  falsecolor,
} from "../../core/falsecolor.js";

const SAMPLE = 236;
const SAMPLE_H = 132;

/**
 * 小样：一条从纯黑到纯白的灰阶（带几处明确的过曝与死黑块），
 * 左半原样、右半按当前模式上色 —— 一眼就能看出哪一档落在哪块。
 */
function paintSample(canvas, o) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const img = ctx.createImageData(SAMPLE, SAMPLE_H);
  const d = img.data;
  const half = SAMPLE >> 1;
  for (let y = 0; y < SAMPLE_H; y++) {
    for (let x = 0; x < SAMPLE; x++) {
      const i = (y * SAMPLE + x) * 4;
      // 横向渐变的灰阶
      let v = (x / (SAMPLE - 1)) * 255;
      // 下三分之一放几块定值块：死黑、中灰、高光、死白各一格
      if (y > SAMPLE_H * 0.66) {
        const col = Math.floor(x / (half / 4));
        v = [0, 88, 178, 255][Math.min(3, col)];
      }
      d[i] = v;
      d[i + 1] = v;
      d[i + 2] = v;
      d[i + 3] = 255;
    }
  }
  // 右半：拷出来跑一遍
  const buf = new Uint8ClampedArray(half * SAMPLE_H * 4);
  for (let y = 0; y < SAMPLE_H; y++) {
    for (let x = 0; x < half; x++) {
      const from = (y * SAMPLE + half + x) * 4;
      const to = (y * half + x) * 4;
      buf[to] = d[from];
      buf[to + 1] = d[from + 1];
      buf[to + 2] = d[from + 2];
      buf[to + 3] = 255;
    }
  }
  falsecolor(buf, half, SAMPLE_H, o);
  for (let y = 0; y < SAMPLE_H; y++) {
    for (let x = 0; x < half; x++) {
      const to = (y * SAMPLE + half + x) * 4;
      const from = (y * half + x) * 4;
      d[to] = buf[from];
      d[to + 1] = buf[from + 1];
      d[to + 2] = buf[from + 2];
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

/** 曝光分区图例：八个小色块 + 档位说明 */
function legend() {
  const box = el("div.fc-legend");
  for (let i = 0; i < IRE_BANDS.length; i++) {
    const [r, g, b] = IRE_BANDS[i];
    const cell = el("span.fc-swatch", {
      style: `background:rgb(${r},${g},${b})`,
      title: `第 ${i} 档`,
    });
    box.append(cell);
  }
  return box;
}

export function falsecolorPanel(ws) {
  return {
    title: "伪彩色",
    desc: "把亮度换成一套颜色：哪块过曝、哪块闷在暗部，一眼就能看出来。也能直接当热成像、夜视这类风格用。",
    build() {
      // 面板里存原始数值域（跟滑杆一致），只在显示层调 normalize
      let fc = { ...ws.falsecolor };
      let fmt = "jpeg";
      let quality = 0.92;

      const sample = el("canvas.px-pic");
      sample.width = SAMPLE;
      sample.height = SAMPLE_H;

      const modeBox = seg(MODES, fc.mode, (m) => {
        fc.mode = m;
        apply();
      });

      const strengthSlider = slider({
        min: 0,
        max: 100,
        step: 1,
        value: fc.strength,
        format: (v) => (v === 0 ? "不动" : `${v}%`),
        onInput: (v) => {
          fc.strength = v;
          apply();
        },
      });

      const gammaSlider = slider({
        min: 40,
        max: 220,
        step: 1,
        value: fc.gamma,
        format: (v) => (v === 100 ? "线性" : v < 100 ? `压暗 ${v}` : `提亮 ${v}`),
        onInput: (v) => {
          fc.gamma = v;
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
      const legendBox = legend();

      const exportBtn = primaryBtn("这样导出", () => {
        if (isIdentity(fc)) {
          ws.toast("强度是 0，还是原图，跟直接导出没区别");
          return;
        }
        ws.export({ format: fmt, quality, suffix: "falsecolor" });
      });

      const resetBtn = ghostBtn("恢复原样", () => {
        Object.assign(fc, DEFAULT);
        modeBox.set(fc.mode);
        syncSliders();
        ws.falsecolor = { ...fc };
        apply();
      });

      const qualityField = field("质量", qualitySlider.input, qualitySlider.out);

      function syncSliders() {
        strengthSlider.set(fc.strength);
        gammaSlider.set(fc.gamma);
      }

      function syncInfo() {
        paintSample(sample, normalize(fc));
        const o = normalize(fc);
        legendBox.hidden = o.mode !== "ire";
        const rows = [
          statRow("状态", isIdentity(fc) ? "未改动" : `${MODES.find(([m]) => m === o.mode)?.[1] ?? o.mode} · ${o.strength}%`),
          statRow("亮度曲线", o.gamma === 100 ? "线性" : `${o.gamma}（${o.gamma < 100 ? "暗部更早换色" : "亮部更晚换色"}）`),
          statRow("输出尺寸", ws.doc ? `${ws.doc.width} × ${ws.doc.height}` : "还没有图"),
        ];
        if (o.mode === "ire") {
          // 把死黑 / 中间 / 死白三处的档位点出来，这是检查曝光时最常看的三处
          rows.splice(2, 0, statRow("黑 / 中 / 白", `${bandOf(0, o.gamma)} / ${bandOf(128 / 255, o.gamma)} / ${bandOf(1, o.gamma)} 档`));
        }
        info.replaceChildren(...rows);
      }

      function apply() {
        ws.falsecolor = { ...fc };
        syncInfo();
        ws.render();
      }

      function onImage() {
        fc = { ...ws.falsecolor };
        modeBox.set(fc.mode);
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
            hint("左边是原灰阶，右边是上色之后。下半截那四块是定值：死黑、暗部、高光、死白 —— 一眼能对上哪一档落在哪。"),
          ),
          group("模式", modeBox),
          group("图例", legendBox, hint("紫是死黑（0–32 级）、蓝是欠曝、青绿是中间调、黄橙是还有细节的高光、白是死白。看不清层次就先看有没有大片紫和白 —— 那是数据已经没了的地方。")),
          group(
            "强度",
            strengthSlider.input,
            strengthSlider.out,
            hint("100% 是纯伪彩色（画面内容全靠形状认）；调到三四十就是「在原图上叠一层提示色」，一边看颜色一边还认得出是什么东西。"),
          ),
          group(
            "亮度曲线",
            gammaSlider.input,
            gammaSlider.out,
            hint("往小压是让暗部更早换色（暗部占的档更多），往大提是把档位往亮部挪。要看清暗部细节就压，要看高光切在哪就提。"),
          ),
          group("输出格式", formatBox, qualityField),
          group("结果", info),
          group(
            "带走",
            exportBtn,
            resetBtn,
            hint("它读的只有亮度，所以跟调色、饱和度都无关 —— 换一张图、换一种颜色，档位还是那八档。"),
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
