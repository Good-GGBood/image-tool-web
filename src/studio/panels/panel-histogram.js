// 直方图：看这张图暗部、中间调、亮部各压了多少像素。
// 它不是"修图"工具，是"诊断"工具 —— 所以只读不写，除了那个按统计算出来的自动曝光。

import { el } from "../../ui/dom.js";
import { makeCanvas, ctx2d, encodeCanvas } from "../../core/encode.js";
import { computeHistogram, summarize, binHistogram } from "../../core/histogram.js";
import { download, currentCanvas } from "../workspace.js";
import { group, primaryBtn, ghostBtn, statRow, hint } from "../controls.js";

const SAMPLE_EDGE = 900;
const BINS = 128;
const CURVE_H = 132;

/** 三条通道叠在一起画：加色混合，两色重合处自然变白，和相机里的直方图一致 */
function histogramCanvas(hist) {
  const width = BINS * 3;
  const height = CURVE_H + 18;
  const canvas = makeCanvas(width, height);
  const ctx = ctx2d(canvas);
  ctx.fillStyle = "#0e1118";
  ctx.fillRect(0, 0, width, height);

  const channels = [
    [hist.r, "rgba(255,86,86,.72)"],
    [hist.g, "rgba(86,226,140,.72)"],
    [hist.b, "rgba(96,150,255,.72)"],
  ];
  ctx.globalCompositeOperation = "lighter";
  for (const [data, color] of channels) {
    const bins = binHistogram(data, BINS);
    // 用对数压一下：不加的话一根尖峰会把其余所有柱子压成一条线
    let peak = 0;
    for (const v of bins) peak = Math.max(peak, v);
    const scale = Math.log1p(peak) || 1;

    ctx.beginPath();
    ctx.moveTo(0, CURVE_H);
    for (let i = 0; i < BINS; i++) {
      const x = (i + 0.5) * (width / BINS);
      const y = CURVE_H - (Math.log1p(bins[i]) / scale) * (CURVE_H - 6);
      ctx.lineTo(x, y);
    }
    ctx.lineTo(width, CURVE_H);
    ctx.closePath();
    ctx.fillStyle = color;
    ctx.fill();
  }
  ctx.globalCompositeOperation = "source-over";

  // 四条参考线：纯黑、四分之一、四分之三、纯白
  ctx.strokeStyle = "rgba(255,255,255,.16)";
  ctx.lineWidth = 1;
  for (const f of [0, 0.25, 0.75, 1]) {
    const x = Math.min(width - 1, Math.round(f * (width - 1)));
    ctx.beginPath();
    ctx.moveTo(x + 0.5, 0);
    ctx.lineTo(x + 0.5, CURVE_H);
    ctx.stroke();
  }
  return canvas;
}

const pct = (v) => `${(v * 100).toFixed(v < 0.001 && v > 0 ? 2 : 1)}%`;

function verdict(s) {
  if (s.clipped && s.white > s.black) return "亮部有像素压到纯白，细节已经找不回来了 —— 拍的时候欠一点更好。";
  if (s.clipped && s.black > 0) return "暗部有像素压到纯黑。剪影无所谓，普通照片就得留意。";
  if (s.flat) return "整张的亮度范围很窄，看着发灰。拉一下对比度会立刻精神。";
  if (s.range < 180) return "范围还行，但两头都没到位，还能再拉开一点。";
  return "曝光分布正常：两头留了余量，中间调有内容。";
}

export function histogramPanel(ws) {
  return {
    title: "直方图",
    desc: "看亮暗分布和偏色。读的是当前裁剪、打码、调色之后的结果，和导出是同一份像素。",
    build() {
      const holder = el("div.hist-box");
      const stats = el("div.stats");
      let last = null;
      let lastHist = null;

      function render() {
        if (!ws.doc) {
          holder.replaceChildren(statRow("提示", "先选一张图片"));
          stats.replaceChildren();
          last = null;
          lastHist = null;
          return;
        }
        const canvas = currentCanvas(ws, SAMPLE_EDGE);
        const data = ctx2d(canvas).getImageData(0, 0, canvas.width, canvas.height).data;
        const hist = computeHistogram(data, canvas.width, canvas.height);
        const s = summarize(hist);
        last = s;
        lastHist = hist;

        // makeCanvas 给的是 OffscreenCanvas，挂不进 DOM；画完再拷到一张真的画布上
        const off = histogramCanvas(hist);
        const pic = el("canvas.hist-pic", {
          width: off.width,
          height: off.height,
          role: "img",
          "aria-label": `亮度直方图：平均 ${Math.round(s.mean)}，中位数 ${s.median}`,
        });
        ctx2d(pic).drawImage(off, 0, 0);
        holder.replaceChildren(pic);

        const cast = [
          ["R", s.cast.r],
          ["G", s.cast.g],
          ["B", s.cast.b],
        ].sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]))[0];
        const castText = Math.abs(cast[1]) < 0.02
          ? "中性"
          : `偏${cast[0] === "R" ? "红" : cast[0] === "G" ? "绿" : "蓝"} ${(Math.abs(cast[1]) * 100).toFixed(0)}%`;

        stats.replaceChildren(
          statRow("平均亮度", `${Math.round(s.mean)} / 255`),
          statRow("中位数", `${s.median} / 255`),
          statRow("对比范围", `${s.range} 档`),
          statRow("压到纯黑", pct(s.black)),
          statRow("压到纯白", pct(s.white)),
          statRow("偏色", castText),
          statRow("判断", verdict(s)),
        );
      }

      const autoBtn = ghostBtn("按这个分布自动调", () => {
        if (!last) return;
        // 中位数偏暗就提亮、偏亮就压暗；对比度按范围补到 180 档左右
        const gain = Math.min(1.35, Math.max(0.75, 128 / Math.max(1, last.median)));
        const contrast = Math.min(1.6, Math.max(0.9, 180 / Math.max(40, last.range)));
        const before = { ...ws.adjust };
        ws.adjust.brightness = gain;
        ws.adjust.contrast = contrast;
        ws.render();
        render();
        ws.status.done(`亮度 ${(gain * 100).toFixed(0)}% · 对比度 ${(contrast * 100).toFixed(0)}%`);
        if (before.brightness === gain && before.contrast === contrast) {
          ws.toast("这张已经不用调了", { type: "info" });
        }
      });

      const saveBtn = primaryBtn("导出直方图 PNG", async () => {
        if (!lastHist) return;
        const pic = histogramCanvas(lastHist);
        const blob = await encodeCanvas(pic, { format: "png" });
        const base = (ws.doc.file?.name || "image").replace(/\.[^.]+$/, "");
        download(blob, `${base}-histogram.png`);
        ws.status.done("已导出直方图");
      });

      // 面板依赖 ws.adjust（自动调色会改它），所以 preview 也要跟：
      // 但只在调色面板真的动过之后 —— 用 load/select + 手动点刷新即可，避免拖滑杆时反复读全图
      const offLoad = ws.on("load", render);
      const offSelect = ws.on("select", render);
      render();

      return {
        nodes: [
          group("分布", holder, hint("红绿蓝三条通道叠在一起，重合处发白。纵轴用对数压过，否则一根尖峰会把其余柱子压平。")),
          group("统计", stats),
          group("带走", saveBtn, autoBtn, hint("自动调只改亮度与对比度两个值，改完可以切到「调色」继续微调，也可以在那里恢复原图。")),
        ],
        dispose() {
          offLoad();
          offSelect();
        },
      };
    },
  };
}
