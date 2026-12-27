import { chips, field, formatSeg, ghostBtn, group, hint, primaryBtn, seg, slider, statRow } from "../controls.js";
import { el } from "../../ui/dom.js";
import {
  DEFAULT,
  PALETTES,
  SETTS,
  isIdentity,
  normalize,
  parseSett,
  mirrorRuns,
  sequenceOf,
  tartan,
} from "../../core/tartan.js";

const SAMPLE = 264;
const SAMPLE_H = 176;
const SCALE = 2;
const DEMO = { ...DEFAULT, amount: 100, thread: 6 };

// 小样得有点亮度层次，不然「照片配色」这一档取出来的几种颜色几乎一样。
function paintSource() {
  const w = SAMPLE * SCALE;
  const h = SAMPLE_H * SCALE;
  const img = new ImageData(w, h);
  const d = img.data;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const t = y / (h - 1);
      const s = x / (w - 1);
      d[i] = 90 + 130 * t + 20 * s;
      d[i + 1] = 96 + 105 * t;
      d[i + 2] = 70 + 80 * t - 20 * s;
      d[i + 3] = 255;
    }
  }
  return img;
}

export function tartanPanel(ws) {
  return {
    title: "格子呢",
    desc: "把照片换成一块苏格兰格子呢：配方只写一半，另一半照着对称轴翻过来；经线纬线按平纹或斜纹压上压下。",
    build() {
      let pc = { ...ws.tartan };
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

      const settBox = chips(SETTS.map(([k, label]) => [k, label]), pc.sett, (k) => {
        pc.sett = k;
        pc.seed = DEFAULT.seed;
        apply();
      });

      const paletteBox = seg(PALETTES, pc.palette, (k) => {
        pc.palette = k;
        apply();
      });

      const weaveBox = seg(
        [
          ["serge", "斜纹"],
          ["plain", "平纹"],
        ],
        pc.weave,
        (k) => {
          pc.weave = k;
          apply();
        },
      );

      const thread = slider({
        min: 2,
        max: 32,
        step: 1,
        value: pc.thread,
        format: (v) => `${v} 像素`,
        onInput: (v) => {
          pc.thread = v;
          apply();
        },
      });

      const ridge = slider({
        min: 0,
        max: 100,
        step: 1,
        value: pc.ridge,
        format: (v) => (v === 0 ? "平" : `${v}%`),
        onInput: (v) => {
          pc.ridge = v;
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

      const info = el("div.stats");

      const shuffleBtn = ghostBtn("换一种排法", () => {
        pc.seed = (pc.seed + 1 + Math.floor(Math.random() * 97)) % 100000;
        ws.tartan = { ...pc };
        apply();
      });

      const exportBtn = primaryBtn("织好并导出", () => {
        if (isIdentity(pc)) {
          ws.toast("强度是 0，还是原来那张");
          return;
        }
        ws.export({ format: fmt, quality, suffix: "tartan" });
      });

      const resetBtn = ghostBtn("换回原图", () => {
        pc = { ...DEFAULT };
        syncSliders();
        ws.tartan = { ...pc };
        apply();
      });

      function syncSliders() {
        amount.set(pc.amount);
        thread.set(pc.thread);
        ridge.set(pc.ridge);
        settBox.set(pc.sett);
        paletteBox.set(pc.palette);
        weaveBox.set(pc.weave);
      }

      function paintSample(o) {
        const ctx = sample.getContext("2d");
        if (!ctx) return;
        const img = new ImageData(new Uint8ClampedArray(source.data), sample.width, sample.height);
        tartan(img.data, sample.width, sample.height, o);
        ctx.putImageData(img, 0, 0);
      }

      function syncInfo() {
        const n = normalize(pc);
        paintSample(isIdentity(pc) ? DEMO : n);
        if (!ws.doc) {
          info.replaceChildren(statRow("输出尺寸", "还没有图"));
          return;
        }
        const sett = SETTS.find(([k]) => k === n.sett);
        const runs = parseSett(sett ? sett[2] : "");
        const seq = sequenceOf(mirrorRuns(runs));
        const rows = [
          statRow("状态", isIdentity(pc) ? "未改动" : `强度 ${n.amount}%`),
          statRow("配方", sett ? sett[1] : n.sett),
          statRow("半个周期", runs.map(([k, c]) => `${k}${c}`).join(" ") || "—"),
          statRow("一个周期", `${seq.length} 根线 × ${n.thread} 像素 = ${seq.length * n.thread} 像素`),
          statRow("织法", n.weave === "serge" ? "斜纹 2/2" : "平纹 1/1"),
          statRow("配色", n.palette === "photo" ? "这张图自己的颜色" : n.palette === "muted" ? "灰调" : "配方原色"),
          statRow("线感", n.ridge === 0 ? "平（只有色块）" : `${n.ridge}%`),
          statRow("输出尺寸", `${ws.doc.width} × ${ws.doc.height}`),
          statRow("这批的编号", `${n.seed}（换一种就是另一段）`),
        ];
        info.replaceChildren(...rows);
      }

      function apply() {
        ws.tartan = { ...pc };
        syncInfo();
        ws.render();
      }

      function onImage() {
        pc = { ...ws.tartan };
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
          group("小样", sample, hint("小样上跑的是同一套参数。斜纹那道斜线一层层往上走，平纹是一个个棋盘格。")),
          group(
            "强度",
            field("强度", amount.input, amount.out),
            hint("强度拉满是纯色块；拉到一半，原来的明暗还在，格子是盖上去的。"),
          ),
          group(
            "配方",
            settBox,
            paletteBox,
            hint("配方里只写了半个周期，后半是照着最后一根线翻过来的 —— 这才是格子呢，不是条纹布。"),
          ),
          group(
            "织法",
            weaveBox,
            field("线宽", thread.input, thread.out),
            field("线感", ridge.input, ridge.out),
            hint("线宽乘上周期线数就是一个周期占多少像素。线感是竖线压横线时压出的那道暗边。"),
          ),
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
