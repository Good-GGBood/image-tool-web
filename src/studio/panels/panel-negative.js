// 负片转正：把扫描下来的底片翻成正像。
// 和「反相」的区别：反相只是 255-v，橙色片基一点没动，翻出来整片发青；
// 这里逐通道取端点做密度反演，片基的色偏被吸进端点里，翻完是中性灰。

import { el } from "../../ui/dom.js";
import { ctx2d } from "../../core/encode.js";
import { group, field, chips, slider, formatSeg, primaryBtn, ghostBtn, statRow, hint } from "../controls.js";
import { DEFAULT, GAMMA_MIN, GAMMA_MAX, normalize, lutsFor } from "../../core/negative.js";
import { currentCanvas } from "../workspace.js";

/** 曲线预览：三条通道的映射表各画一条，横轴是输入值，纵轴是输出值。
 *  画布边长取 256：一个输入值正好占一个像素，曲线不用插值，也不会在放大时糊掉。 */
const CURVE = 256;
const CURVE_STEPS = [
  ["三个通道分开算", "片基在三个通道上的偏移不一样，共用一个值吸不干净。"],
  ["片基取最亮那头", "未曝光的胶卷最透明、扫出来最亮，橙色也最明显。"],
];

function curveCanvas(luts) {
  const canvas = el("canvas", { class: "ng-curve", width: CURVE, height: CURVE });
  const c = ctx2d(canvas);
  c.fillStyle = "#0e1118";
  c.fillRect(0, 0, CURVE, CURVE);
  // 参考线：对角线就是「原样」
  c.strokeStyle = "rgba(126,138,160,.35)";
  c.lineWidth = 1;
  c.beginPath();
  c.moveTo(0, CURVE);
  c.lineTo(CURVE, 0);
  c.stroke();

  const colors = ["rgba(255,110,110,.95)", "rgba(120,230,140,.95)", "rgba(120,180,255,.95)"];
  luts.forEach((lut, idx) => {
    c.strokeStyle = colors[idx];
    c.lineWidth = 1.4;
    c.beginPath();
    for (let v = 0; v < 256; v++) {
      const x = (v / 255) * (CURVE - 1);
      const y = (1 - lut[v] / 255) * (CURVE - 1);
      if (v === 0) c.moveTo(x, y);
      else c.lineTo(x, y);
    }
    c.stroke();
  });
  return canvas;
}

export function negativePanel(ws) {
  let ng = ws.negative; // 撤销后整体换对象，不能 const
  let fmt = "jpeg";
  let quality = 0.92;

  const head = el("div", { class: "ng-head" });
  const info = el("div", { class: "stats" });

  const strengthSlider = slider({
    min: 0,
    max: 100,
    step: 1,
    value: normalize(ng).strength,
    format: (v) => (v > 0 ? `${v}%` : "不动"),
    onInput: (v) => {
      ng.strength = v;
      refresh();
    },
  });

  const gammaSlider = slider({
    min: GAMMA_MIN,
    max: GAMMA_MAX,
    step: 1,
    value: normalize(ng).gamma,
    format: (v) => (v === 100 ? "中间" : v > 100 ? `亮 ${v}` : `暗 ${v}`),
    onInput: (v) => {
      ng.gamma = v;
      refresh();
    },
  });

  const contrastSlider = slider({
    min: 0,
    max: 100,
    step: 1,
    value: normalize(ng).contrast,
    format: (v) => (v === 50 ? "中间" : v > 50 ? `强 ${v}` : `弱 ${v}`),
    onInput: (v) => {
      ng.contrast = v;
      refresh();
    },
  });

  const balanceSlider = slider({
    min: -100,
    max: 100,
    step: 1,
    value: normalize(ng).balance,
    format: (v) => (v === 0 ? "中性" : v > 0 ? `偏暖 ${v}` : `偏冷 ${-v}`),
    onInput: (v) => {
      ng.balance = v;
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
    const o = normalize(ng);
    if (!(o.strength > 0.5)) {
      ws.toast("强度是 0，什么都没翻，跟直接导出没区别");
      return;
    }
    const label = saveBtn.textContent;
    saveBtn.disabled = true;
    saveBtn.textContent = "正在导出…";
    try {
      await ws.export({ format: fmt, quality, suffix: "negative" });
    } finally {
      saveBtn.disabled = false;
      saveBtn.textContent = label;
    }
  });

  const resetBtn = ghostBtn("恢复原样", () => {
    Object.assign(ng, { ...DEFAULT });
    syncSliders();
    refresh();
  });

  /**
   * 采样：先把这一步关掉再取图，否则量到的端点已经是翻过一遍的。
   * 片基/最暗必须从「原始负片」上取，翻过之后那两个数就没意义了。
   */
  function sample() {
    if (!ws.doc) return null;
    const keep = ws.negative;
    ws.negative = { ...DEFAULT, strength: 0 };
    let canvas;
    try {
      canvas = currentCanvas(ws, 720);
    } finally {
      ws.negative = keep;
    }
    const img = ctx2d(canvas).getImageData(0, 0, canvas.width, canvas.height);
    return { data: img.data, width: canvas.width, height: canvas.height };
  }

  function measure() {
    const s = sample();
    if (!s) return null;
    const { stats, luts } = lutsFor(s.data, s.width, s.height, ng);
    return { stats, luts };
  }

  function syncSliders() {
    const o = normalize(ng);
    strengthSlider.set(o.strength);
    gammaSlider.set(o.gamma);
    contrastSlider.set(o.contrast);
    balanceSlider.set(o.balance);
  }

  function paintHead(m) {
    if (!m) {
      head.replaceChildren(el("p.hint", { text: "先选一张底片扫描图，这里会画出三条通道的映射曲线。" }));
      return;
    }
    head.replaceChildren(curveCanvas(m.luts));
  }

  const hex = (triple) =>
    `#${triple.map((v) => Math.round(v).toString(16).padStart(2, "0")).join("")}`;

  function syncInfo(m) {
    const o = normalize(ng);
    info.replaceChildren(
      statRow("强度", o.strength > 0 ? `${Math.round(o.strength)}%` : "不动"),
      statRow("片基", m ? hex(m.stats.base) : "—"),
      statRow("最暗", m ? hex(m.stats.floor) : "—"),
      statRow("伽马", o.gamma === 100 ? "中间" : o.gamma > 100 ? `提亮 ${o.gamma}` : `压暗 ${o.gamma}`),
      statRow("反差", o.contrast === 50 ? "中间" : o.contrast > 50 ? `拉强 ${o.contrast}` : `放软 ${o.contrast}`),
      statRow("偏色", o.balance === 0 ? "中性" : o.balance > 0 ? `偏暖 ${o.balance}` : `偏冷 ${-o.balance}`),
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
    ng = ws.negative;
    syncSliders();
    refresh();
  });
  const offSelect = ws.on("select", () => {
    ng = ws.negative;
    syncSliders();
    refresh();
  });
  const offHistory = ws.on("history", () => {
    ng = ws.negative;
    syncSliders();
    refresh();
  });

  return {
    title: "负片转正",
    desc: "把扫描下来的底片翻成正像：逐通道吸掉橙色片基，不是简单反相。",
    build() {
      syncSliders();
      refresh();
      return {
        nodes: [
          group(
            "翻正",
            field("强度", strengthSlider.input, strengthSlider.out),
            hint("留八成强度能压住翻过头的感觉；六成以下等于只翻了一半，颜色会发灰。"),
          ),
          group(
            "调子",
            field("伽马", gammaSlider.input, gammaSlider.out),
            field("反差", contrastSlider.input, contrastSlider.out),
            field("偏色", balanceSlider.input, balanceSlider.out),
            hint("伽马数字越大中间调越亮；反差拉高两端更陡；偏色是翻完之后整体再偏一点暖或冷。"),
          ),
          group(
            "曲线",
            head,
            info,
            hint("三条线分别是红绿蓝的映射。理想情况是三条几乎重合 —— 那是片基色偏被吸干净的标志；岔得越开，翻出来越偏色。"),
          ),
          ...CURVE_STEPS.map(([t, d]) => hint(`${t}：${d}`)),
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
