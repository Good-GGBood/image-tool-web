// 色调映射：把高光那一整段按光量收进能用的范围，而不是简单提亮。
// 和色阶、阴影高光的分工：色阶是重拉端点（校准范围），阴影高光是分别救两头
// （救的是「层次被压没了」），色调映射换的是「光量到灰度的分配」——
// 它管的是「这一段光该分到多宽的灰度」，所以后面的曲线、渐变映射都在它定好的分配上做。

import { el } from "../../ui/dom.js";
import { makeCanvas, ctx2d } from "../../core/encode.js";
import { computeHistogram } from "../../core/histogram.js";
import { group, field, chips, slider, formatSeg, primaryBtn, ghostBtn, statRow, hint } from "../controls.js";
import { DEFAULT, OPERATORS, normalize, gainOf, startOf, tonemap } from "../../core/tonemap.js";
import { currentCanvas } from "../workspace.js";

/** 统计与对照用的采样边长。够看清分布，又不至于每拖一下就卡。 */
const SAMPLE_EDGE = 720;
const HIST_W = 256;
const HIST_H = 96;

const labelOfOperator = (key) => {
  const hit = OPERATORS.find(([k]) => k === key);
  return hit ? hit[1] : key;
};

/** 前后两张直方图叠在一张图上：灰的是原样，亮的是映射之后。 */
function histCanvas(before, after) {
  const canvas = el("canvas", { class: "tm-hist", width: HIST_W, height: HIST_H });
  const c = ctx2d(canvas);
  c.fillStyle = "#0e1118";
  c.fillRect(0, 0, HIST_W, HIST_H);

  let peak = 0;
  for (let i = 0; i < 256; i++) peak = Math.max(peak, before[i], after[i]);
  // 对数压一下，一根尖峰才不会把其余柱子全压成一条线
  const scale = Math.log1p(peak) || 1;

  // 原样：实心灰柱
  c.fillStyle = "rgba(126,138,160,.55)";
  for (let i = 0; i < 256; i++) {
    const h = (Math.log1p(before[i]) / scale) * (HIST_H - 3);
    if (h <= 0) continue;
    c.fillRect(i, HIST_H - h, 1, h);
  }

  // 映射之后：亮线。峰被压平、暗部被抬起来，在这张图上是一眼能看出来的
  c.strokeStyle = "rgba(120,200,255,.95)";
  c.lineWidth = 1;
  c.beginPath();
  for (let i = 0; i < 256; i++) {
    const h = (Math.log1p(after[i]) / scale) * (HIST_H - 3);
    const y = HIST_H - h;
    if (i === 0) c.moveTo(i, y);
    else c.lineTo(i, y);
  }
  c.stroke();
  return canvas;
}

export function tonemapPanel(ws) {
  let tm = ws.tonemap; // 撤销后整体换对象，不能 const
  let fmt = "jpeg";
  let quality = 0.92;

  const head = el("div", { class: "tm-head" });
  const info = el("div", { class: "stats" });

  const opBox = chips(
    OPERATORS.map(([key, label]) => [key, label]),
    normalize(tm).operator,
    (key) => {
      tm.operator = key;
      refresh();
    },
  );

  const strengthSlider = slider({
    min: 0,
    max: 100,
    step: 1,
    value: normalize(tm).strength,
    format: (v) => (v > 0 ? `${v}%` : "不动"),
    onInput: (v) => {
      tm.strength = v;
      refresh();
    },
  });

  const exposureSlider = slider({
    min: -100,
    max: 100,
    step: 1,
    value: normalize(tm).exposure,
    format: (v) => (v === 0 ? "不补" : `${v > 0 ? "+" : ""}${v}`),
    onInput: (v) => {
      tm.exposure = v;
      refresh();
    },
  });

  const whiteSlider = slider({
    min: 10,
    max: 100,
    step: 1,
    value: normalize(tm).whitePoint,
    format: (v) => `${v}%`,
    onInput: (v) => {
      tm.whitePoint = v;
      refresh();
    },
  });

  const detailSlider = slider({
    min: 0,
    max: 100,
    step: 1,
    value: normalize(tm).detail,
    format: (v) => (v > 0 ? `${v}%` : "只按整幅"),
    onInput: (v) => {
      tm.detail = v;
      refresh();
    },
  });

  const qualitySlider = slider({
    min: 40,
    max: 98,
    step: 1,
    value: 92,
    format: (v) => `${v}%`,
    onInput: (v) => {
      quality = v / 100;
    },
  });
  const qualityField = field("质量", qualitySlider.input, qualitySlider.out);

  const formatBox = formatSeg(["jpeg", "png", "webp"], fmt, (f) => {
    fmt = f;
    qualityField.hidden = f === "png";
  });

  const saveBtn = primaryBtn("按这个导出", async () => {
    const o = normalize(tm);
    if (!(o.strength > 0.5)) {
      ws.toast("强度是 0，什么都没改，跟直接导出没区别");
      return;
    }
    const label = saveBtn.textContent;
    saveBtn.disabled = true;
    saveBtn.textContent = "正在导出…";
    try {
      await ws.export({ format: fmt, quality, suffix: "tonemap" });
    } finally {
      saveBtn.disabled = false;
      saveBtn.textContent = label;
    }
  });

  const resetBtn = ghostBtn("恢复原样", () => {
    Object.assign(tm, { ...DEFAULT });
    syncSliders();
    refresh();
  });

  /** 采样：把色调映射本身关掉再统计，否则量到的是「已经被压过一遍」的分布。 */
  function sample() {
    if (!ws.doc) return null;
    const keep = ws.tonemap;
    ws.tonemap = { ...DEFAULT, strength: 0 };
    let canvas;
    try {
      canvas = currentCanvas(ws, SAMPLE_EDGE);
    } finally {
      ws.tonemap = keep;
    }
    const img = ctx2d(canvas).getImageData(0, 0, canvas.width, canvas.height);
    return { data: img.data, width: canvas.width, height: canvas.height };
  }

  /** 采样图上跑一遍，得到「原样」与「映射后」两条亮度分布。 */
  function measure() {
    const s = sample();
    if (!s) return null;
    const before = computeHistogram(s.data, s.width, s.height).lum;
    const afterData = new Uint8ClampedArray(s.data);
    tonemap(afterData, s.width, s.height, tm);
    const after = computeHistogram(afterData, s.width, s.height).lum;
    return { before, after };
  }

  /** 被冲成死白的像素占比。色调映射最直接的价值就写在这个数上。 */
  function clippedRatio(hist, total) {
    return total > 0 ? hist[255] / total : 0;
  }

  function syncSliders() {
    const o = normalize(tm);
    opBox.set(o.operator);
    strengthSlider.set(o.strength);
    exposureSlider.set(o.exposure);
    whiteSlider.set(o.whitePoint);
    detailSlider.set(o.detail);
  }

  function paintHead(m) {
    if (!m) {
      head.replaceChildren(el("p.hint", { text: "先选一张图片，这里会画出它的亮度分布：灰柱是原样，亮线是压过之后。" }));
      return;
    }
    head.replaceChildren(histCanvas(m.before, m.after));
  }

  function syncInfo(m) {
    const o = normalize(tm);
    let total = 0;
    let was = 0;
    let now = 0;
    if (m) {
      for (let i = 0; i < 256; i++) total += m.before[i];
      was = clippedRatio(m.before, total);
      now = clippedRatio(m.after, total);
    }
    info.replaceChildren(
      statRow("算子", labelOfOperator(o.operator)),
      statRow("强度", o.strength > 0 ? `${Math.round(o.strength)}%` : "不动"),
      statRow("曝光", o.exposure === 0 ? "不补" : `${o.exposure > 0 ? "+" : ""}${o.exposure}（×${gainOf(o.exposure).toFixed(2)}）`),
      statRow("白点", `${o.whitePoint}%（光量 ${startOf(o.whitePoint).toFixed(2)} 以上开始压）`),
      statRow("冲白", m ? (was > 0.0005 ? `${(was * 100).toFixed(1)}% → ${(now * 100).toFixed(1)}% 的像素顶在 255` : "没有像素顶在 255") : "—"),
      statRow("输出尺寸", ws.doc ? `${ws.doc.width} × ${ws.doc.height}` : "—"),
    );
  }

  function refresh() {
    const m = measure();
    paintHead(m);
    syncInfo(m);
    ws.render();
  }

  const offLoad = ws.on("load", () => {
    tm = ws.tonemap;
    syncSliders();
    refresh();
  });
  const offSelect = ws.on("select", () => {
    tm = ws.tonemap;
    syncSliders();
    refresh();
  });
  const offHistory = ws.on("history", () => {
    tm = ws.tonemap;
    syncSliders();
    refresh();
  });

  return {
    title: "色调映射",
    desc: "把亮得糊成一片的高光按光量收回来：白点以上那一段压进剩下的灰度，曝光补进去时不再一路冲到白。",
    build() {
      syncSliders();
      refresh();
      return {
        nodes: [
          group("算子", opBox, hint("高光压平最中性，适合大多数照片；电影胶片把暗部压下去一些，观感更厚；对数压缩抬暗部，适合逆光。")),
          group(
            "参数",
            field("强度", strengthSlider.input, strengthSlider.out),
            field("曝光", exposureSlider.input, exposureSlider.out),
            field("白点", whiteSlider.input, whiteSlider.out),
            field("局部细节", detailSlider.input, detailSlider.out),
            hint("曝光是「先补光」，白点决定从哪一格开始压，局部细节按邻域亮度分别压 —— 拉太高会出光晕。"),
          ),
          group("看分布", head, info, hint("灰柱是原样，蓝线是压过之后。高光那段被摊平、尖峰挪到左边，说明亮部重新分到了层次。")),
          group("输出", field("格式", formatBox), qualityField, saveBtn, resetBtn),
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
