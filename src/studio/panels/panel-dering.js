import { field, formatSeg, ghostBtn, group, hint, primaryBtn, slider, statRow } from "../controls.js";
import { el } from "../../ui/dom.js";
import { currentCanvas } from "../workspace.js";
import { DEFAULT, dering, detect, isIdentity, marginOf, normalize, reachOf } from "../../core/dering.js";

const W = 260;
const H = 168;
const DEMO = { ...DEFAULT, amount: 100 };

/**
 * 小样：亮暗两片中间一道硬边，边两侧各挂一圈正负交替的波纹（振铃就长这样）。
 * 左半原样、右半去振铃 —— 两半取同一块源像素，才看得出「只把波纹抹了、边本身没动」。
 */
function paintSample(canvas, o) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  const img = ctx.createImageData(W, H);
  const d = img.data;
  const half = W >> 1;
  const edge = (W >> 2) + 4; // 硬边在左半靠右一点
  const amp = 16;

  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4;
      const dark = x < edge;
      const base = dark ? 58 : 198;
      const dist = Math.abs(x - edge);
      // 紧贴边缘的两三圈抗日正负交替
      const ring = dist <= 4 ? (dist % 2 === 0 ? amp : -amp) * (1 - dist / 6) : 0;
      const tex = ((x * 7 + y * 13) % 5) - 2; // 一点点质感，免得整幅死平
      const v = Math.round(base + ring + tex);
      d[i] = v;
      d[i + 1] = v;
      d[i + 2] = v;
      d[i + 3] = 255;
    }
  }

  const buf = new Uint8ClampedArray(half * H * 4);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < half; x++) {
      const from = (y * W + half + x) * 4;
      const to = (y * half + x) * 4;
      buf[to] = d[from];
      buf[to + 1] = d[from + 1];
      buf[to + 2] = d[from + 2];
      buf[to + 3] = 255;
    }
  }
  const out = dering(buf, half, H, o);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < half; x++) {
      const to = (y * W + half + x) * 4;
      const from = (y * half + x) * 4;
      d[to] = buf[from];
      d[to + 1] = buf[from + 1];
      d[to + 2] = buf[from + 2];
    }
  }
  for (let y = 0; y < H; y++) {
    const i = (y * W + half) * 4;
    d[i] = 250;
    d[i + 1] = 250;
    d[i + 2] = 250;
  }
  ctx.putImageData(img, 0, 0);
  return out;
}

export function deringPanel(ws) {
  return {
    title: "去振铃",
    desc: "压掉高对比边缘旁那圈波纹，只压真波纹，不动边缘本身",
    build() {
      let dr = { ...ws.dering };
      let quality = 0.9;
      let fmt = "jpeg";
      let stat = null;

      const sample = el("canvas.ck-pic");
      sample.width = W;
      sample.height = H;

      const amountSlider = slider({
        min: 0,
        max: 100,
        step: 1,
        value: dr.amount,
        format: (v) => (v === 0 ? "不动" : `${v}%`),
        onInput: (v) => {
          dr.amount = v;
          apply();
        },
      });

      const bandSlider = slider({
        min: 1,
        max: 6,
        step: 1,
        value: dr.band,
        format: (v) => `${v} 像素（第一圈跳过 ${reachOf(v) - 1} 像素）`,
        onInput: (v) => {
          dr.band = v;
          apply();
        },
      });

      const thresholdSlider = slider({
        min: 1,
        max: 20,
        step: 1,
        value: dr.threshold,
        format: (v) => `${v} 级以上`,
        onInput: (v) => {
          dr.threshold = v;
          apply();
        },
      });

      const limitSlider = slider({
        min: 2,
        max: 48,
        step: 1,
        value: dr.limit,
        format: (v) => `${v} 级以内`,
        onInput: (v) => {
          dr.limit = v;
          apply();
        },
      });

      const flatSlider = slider({
        min: 2,
        max: 40,
        step: 1,
        value: dr.flat,
        format: (v) => `${v} 级`,
        onInput: (v) => {
          dr.flat = v;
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

      const formatBox = formatSeg(["jpeg", "png", "webp"], fmt, (f) => {
        fmt = f;
        qualityField.hidden = f === "png";
      });

      const info = el("div.stats");

      const measureBtn = ghostBtn("量一遍", () => {
        measure();
        syncInfo();
        ws.toast(stat && stat.seen ? `这张图约有 ${stat.seen} 个像素像振铃` : "没找到像振铃的像素");
      });

      const exportBtn = primaryBtn("这样导出", () => {
        if (isIdentity(dr)) {
          ws.toast("强度是 0，一点波纹都没动，跟直接导出没区别");
          return;
        }
        ws.export({ format: fmt, quality, suffix: "dering" });
      });

      const resetBtn = ghostBtn("恢复原样", () => {
        Object.assign(dr, DEFAULT);
        syncSliders();
        ws.dering = { ...dr };
        apply();
      });

      function syncSliders() {
        amountSlider.set(dr.amount);
        bandSlider.set(dr.band);
        thresholdSlider.set(dr.threshold);
        limitSlider.set(dr.limit);
        flatSlider.set(dr.flat);
      }

      /** 在缩图上量一遍：多少像素像振铃、典型幅度多大。 */
      function measure() {
        stat = null;
        if (!ws.doc) return;
        const saved = ws.dering;
        ws.dering = { ...DEFAULT };
        let src = null;
        try {
          src = currentCanvas(ws, 720);
        } catch {
          src = null;
        }
        ws.dering = saved;
        if (!src) return;
        const ctx = src.getContext("2d");
        if (!ctx) return;
        const data = ctx.getImageData(0, 0, src.width, src.height).data;
        stat = detect(data, src.width, src.height, dr);
      }

      function syncInfo() {
        const o = normalize(dr);
        const out = paintSample(sample, isIdentity(dr) ? DEMO : o);
        const margin = marginOf(o);
        const rows = [
          statRow("状态", isIdentity(dr) ? "未改动" : `压 ${o.amount}%`),
          statRow("波纹幅度", `${o.threshold} ~ ${o.limit} 级`),
          statRow("采样距离", `第一圈跳过 ${reachOf(o.band) - 1} 像素，最多外探 ${o.band} 格`),
          statRow("平台容差", `两侧差 ${o.flat} 级以内算平`),
          statRow("这张图", stat ? `约 ${stat.seen} / ${stat.total} 个像素像振铃（典型 ${stat.amp} 级）` : "点「量一遍」看看"),
          statRow("边距", `${margin} 像素以内不动`),
          statRow("输出尺寸", ws.doc ? `${ws.doc.width} × ${ws.doc.height}` : "还没有图"),
        ];
        info.replaceChildren(...rows);
        if (out) sample.hidden = false;
      }

      function apply() {
        ws.dering = { ...dr };
        syncInfo();
        ws.render();
      }

      function onImage() {
        dr = { ...ws.dering };
        syncSliders();
        measure();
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
            hint("左边原样，右边去过。亮暗交界处那圈一深一浅的波纹该被抹平，而那条边本身一像素都不该挪。"),
          ),
          group("强度", amountSlider.input, amountSlider.out),
          group(
            "波纹宽度",
            bandSlider.input,
            bandSlider.out,
            hint("离边缘多远还算「波纹」。JPEG 压缩得越狠，振铃圈越宽；一般 2 像素够用。"),
          ),
          group(
            "起修幅度",
            thresholdSlider.input,
            thresholdSlider.out,
            hint("比这更小的起伏当量化噪声放过 —— 压了也看不出来，反而把颗粒感洗平。"),
          ),
          group(
            "幅度上限",
            limitSlider.input,
            limitSlider.out,
            hint("比这更大的起伏是真内容：眼里的一点高光、金属上的一点反光。压平它们，画面会立刻变塑料。这条比下限重要。"),
          ),
          group(
            "平台容差",
            flatSlider.input,
            flatSlider.out,
            hint("外面这两个采样点差多少以内算「平」。纹理密的图要调大，否则一条毛边都认不出来。"),
          ),
          group("量一遍", measureBtn, hint("按当前参数在缩图上数一遍：有多少像素像振铃、典型幅度多少级。只统计、不改图。")),
          group("输出格式", formatBox, qualityField),
          group("结果", info),
          group(
            "带走",
            exportBtn,
            resetBtn,
            hint("振铃是压缩造出来的，重新存 JPEG 会再造一点；要一次修干净就用 PNG。"),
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
