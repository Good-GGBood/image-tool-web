import { chips, field, formatSeg, ghostBtn, group, hint, primaryBtn, slider, statRow } from "../controls.js";
import { el } from "../../ui/dom.js";
import { DEFAULT, PRESETS, isIdentity, leadPxOf, normalize, presetOf, stainedGlass } from "../../core/stainedglass.js";

const SAMPLE = 240;
const SAMPLE_H = 152;
const DEMO = { ...DEFAULT, amount: 100 };

// 小样要有大块色、有渐变、有几条细线：
// 面是按距离切的，纯色看不出片与片的界线；渐变能看出每片取的是平均色；
// 细线能看出铅条把细节盖住了多少、片心比片边亮多少。
function paintSource() {
  const img = new ImageData(SAMPLE, SAMPLE_H);
  const d = img.data;
  for (let y = 0; y < SAMPLE_H; y++) {
    for (let x = 0; x < SAMPLE; x++) {
      const i = (y * SAMPLE + x) * 4;
      const t = x / (SAMPLE - 1);
      const u = y / (SAMPLE_H - 1);
      let r = 40 + t * 190;
      let g = 90 + u * 120;
      let b = 200 - t * 90;
      // 左上角一块深红（暗处要看得出铅条压上去之后还留一点色）
      if (x < 70 && y < 44) {
        r = 168;
        g = 38;
        b = 44;
      }
      // 右下角一块亮黄
      if (x > 168 && y > 104) {
        r = 244;
        g = 214;
        b = 96;
      }
      // 三条细斜线（看铅条吃掉多少细节）
      if (Math.abs((x + y) % 46 - 23) < 1.2) {
        r = 24;
        g = 22;
        b = 28;
      }
      d[i] = r;
      d[i + 1] = g;
      d[i + 2] = b;
      d[i + 3] = 255;
    }
  }
  return img;
}

// 左半原图、右半烧成玻璃，中间一条窗框灰缝：片有多大、铅条多宽，一眼看清。
function paintSample(canvas, src, o) {
  const ctx = canvas.getContext("2d");
  if (!ctx || !src) return;
  const half = SAMPLE >> 1;
  const out = new ImageData(new Uint8ClampedArray(src.data), SAMPLE, SAMPLE_H);
  stainedGlass(out.data, SAMPLE, SAMPLE_H, o);
  const img = new ImageData(new Uint8ClampedArray(src.data), SAMPLE, SAMPLE_H);
  for (let y = 0; y < SAMPLE_H; y++) {
    for (let x = half; x < SAMPLE; x++) {
      const i = (y * SAMPLE + x) * 4;
      img.data[i] = out.data[i];
      img.data[i + 1] = out.data[i + 1];
      img.data[i + 2] = out.data[i + 2];
    }
    const j = (y * SAMPLE + half) * 4;
    img.data[j] = 42;
    img.data[j + 1] = 40;
    img.data[j + 2] = 46;
  }
  ctx.putImageData(img, 0, 0);
}

export function stainedglassPanel(ws) {
  return {
    title: "彩绘玻璃",
    desc: "把画面切成一块块不规则的多边形玻璃，每片取它盖住的那块颜色，片与片之间留一条真有宽度的铅条。",
    build() {
      let sg = { ...ws.stainedglass };
      let fmt = "png";
      let quality = 0.92;
      const source = paintSource();

      const sample = el("canvas.px-pic");
      sample.width = SAMPLE;
      sample.height = SAMPLE_H;

      const amount = slider({
        min: 0,
        max: 100,
        step: 1,
        value: sg.amount,
        format: (v) => (v === 0 ? "不动" : `${v}%`),
        onInput: (v) => {
          sg.amount = v;
          apply();
        },
      });

      const cell = slider({
        min: 6,
        max: 120,
        step: 1,
        value: sg.cell,
        format: (v) => `${v} 像素一片`,
        onInput: (v) => {
          sg.cell = v;
          apply();
        },
      });

      const jitter = slider({
        min: 0,
        max: 90,
        step: 1,
        value: sg.jitter,
        format: (v) => (v === 0 ? "方格" : `${v}%`),
        onInput: (v) => {
          sg.jitter = v;
          apply();
        },
      });

      const lead = slider({
        min: 4,
        max: 100,
        step: 1,
        value: sg.lead,
        format: (v) => (v === 4 ? "最细" : `${v}%`),
        onInput: (v) => {
          sg.lead = v;
          apply();
        },
      });

      const depth = slider({
        min: 0,
        max: 100,
        step: 1,
        value: sg.depth,
        format: (v) => (v === 0 ? "平" : `${v}%`),
        onInput: (v) => {
          sg.depth = v;
          apply();
        },
      });

      const light = slider({
        min: 0,
        max: 100,
        step: 1,
        value: sg.light,
        format: (v) => (v === 0 ? "不发光" : `${v}%`),
        onInput: (v) => {
          sg.light = v;
          apply();
        },
      });

      const seed = slider({
        min: 1,
        max: 99,
        step: 1,
        value: sg.seed,
        format: (v) => `第 ${v} 张`,
        onInput: (v) => {
          sg.seed = v;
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

      const presetBox = chips(
        PRESETS.map((p) => [p.key, p.label]),
        "",
        (key) => {
          const next = presetOf(key);
          sg = { ...sg, ...next };
          syncSliders();
          ws.toast(`换成了「${PRESETS.find((p) => p.key === key).label}」`);
          apply();
        },
      );

      const info = el("div.stats");

      const exportBtn = primaryBtn("烧成玻璃导出", () => {
        if (isIdentity(sg)) {
          ws.toast("强度是 0，画面还没切，跟直接导出没区别");
          return;
        }
        ws.export({ format: fmt, quality, suffix: "stainedglass" });
      });

      const resetBtn = ghostBtn("还原成照片", () => {
        sg = { ...DEFAULT };
        syncSliders();
        ws.stainedglass = { ...sg };
        apply();
      });

      function syncSliders() {
        amount.set(sg.amount);
        cell.set(sg.cell);
        jitter.set(sg.jitter);
        lead.set(sg.lead);
        depth.set(sg.depth);
        light.set(sg.light);
        seed.set(sg.seed);
      }

      function syncInfo() {
        paintSample(sample, source, isIdentity(sg) ? DEMO : normalize(sg));
        const n = normalize(sg);
        if (!ws.doc) {
          info.replaceChildren(statRow("输出尺寸", "还没有图"));
          return;
        }
        const w = ws.doc.width;
        const h = ws.doc.height;
        const kind = PRESETS.find((p) => p.key === sg.preset);
        info.replaceChildren(
          statRow("状态", isIdentity(sg) ? "未改动" : `强度 ${n.amount}%`),
          statRow("格子", `${n.cell} 像素一片 · 抖动 ${n.jitter}%`),
          statRow("铅条", `约 ${leadPxOf(n.lead, w, h).toFixed(1)} 像素${n.lead === 4 ? "（最细）" : ""}`),
          statRow("玻璃", `厚薄 ${n.depth}% · 透光 ${n.light}%`),
          statRow("图样号", `第 ${n.seed} 张${kind ? ` · ${kind.label}` : ""}`),
          statRow("输出尺寸", `${w} × ${h}`),
        );
      }

      function apply() {
        ws.stainedglass = { ...sg };
        syncInfo();
        ws.render();
      }

      function onImage() {
        sg = { ...ws.stainedglass };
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
            hint("左半原图、右半烧成玻璃：三条细斜线最能看出铅条盖掉了多少细节，红块与黄块能看出每片取的是它盖住那片的平均色。"),
          ),
          group(
            "切法",
            field("强度", amount.input, amount.out),
            field("格子大小", cell.input, cell.out),
            field("格点抖动", jitter.input, jitter.out),
            hint("片不是按格子切的，是按「离哪个格点最近」切的：抖动拉到 0 就是标准方格，拉高格点就错开，切出来的片大小不一。"),
          ),
          group(
            "铅条",
            field("铅条宽度", lead.input, lead.out),
            hint("铅条宽度按短边折算，小图上最细就是一像素。它来自「到次近格点减到最近格点」这个量，两侧天然对称，不用另外描边。"),
          ),
          group(
            "玻璃",
            field("厚薄", depth.input, depth.out),
            field("透光", light.input, light.out),
            hint("厚薄是片心亮、片边薄一圈；透光是亮的片更透。真正的彩绘玻璃靠背后的光，照片里没有光，这两根就是在补那点光。"),
          ),
          group(
            "随机",
            field("图样号", seed.input, seed.out),
            presetBox,
            hint("格点位置由这个号算出来：同一号预览和导出对得上，换号就是另一扇窗。"),
          ),
          group("输出格式", formatBox, qualityField, hint("铅条是细线，JPEG 会把它啃成脏边；要留铅条就选 PNG。")),
          group("结果", info),
          group(
            "带走",
            exportBtn,
            resetBtn,
            hint("它排在低多边形之后、所有调色之后：铅条是成品的一部分，白平衡和曲线不该再去染它。"),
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
