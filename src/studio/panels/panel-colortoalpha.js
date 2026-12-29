// 颜色转透明：把背景那个颜色从每个像素里减掉，剩下的当不透明度。
// 白底 logo、白纸上的印章、扫描件的纸色 —— 这些底色没有色度，色键那套方向判据做不了。

import { el } from "../../ui/dom.js";
import { ctx2d } from "../../core/encode.js";
import { paintCheckerboard } from "../../core/transform.js";
import { group, field, slider, formatSeg, primaryBtn, ghostBtn, statRow, hint } from "../controls.js";
import { DEFAULT, normalize, cornerColor, colorToAlpha } from "../../core/colortoalpha.js";
import { currentCanvas } from "../workspace.js";

const PREVIEW_W = 460;

const hex = (triple) => `#${triple.map((v) => Math.round(v).toString(16).padStart(2, "0")).join("")}`;

export function colortoalphaPanel(ws) {
  let ca = ws.colortoalpha; // 撤销后整体换对象，不能 const
  let fmt = "png";
  let quality = 0.92;

  const head = el("div", { class: "ck-head" });
  const info = el("div", { class: "stats" });

  const colorInput = el("input", {
    type: "text",
    class: "ck-color",
    value: normalize(ca).color || "",
    placeholder: "留空 = 自动取四角",
    oninput: () => {
      ca.color = colorInput.value.trim();
      refresh();
    },
  });

  const amountSlider = slider({
    min: 0,
    max: 100,
    step: 1,
    value: normalize(ca).amount,
    format: (v) => (v > 0 ? `${v}%` : "不动"),
    onInput: (v) => {
      ca.amount = v;
      refresh();
    },
  });

  const clearSlider = slider({
    min: 0,
    max: 99,
    step: 1,
    value: Math.round(normalize(ca).transparent * 100),
    format: (v) => `${v}%`,
    onInput: (v) => {
      ca.transparent = v;
      refresh();
    },
  });

  const solidSlider = slider({
    min: 1,
    max: 100,
    step: 1,
    value: Math.round(normalize(ca).opaque * 100),
    format: (v) => `${v}%`,
    onInput: (v) => {
      ca.opaque = v;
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

  const formatBox = formatSeg(["png", "webp", "jpeg"], fmt, (f) => {
    fmt = f;
    qualityField.hidden = f === "png";
  });
  qualityField.hidden = true;

  const saveBtn = primaryBtn("按这个导出", async () => {
    const o = normalize(ca);
    if (!(o.amount > 0.5)) {
      ws.toast("强度是 0，一个像素都没动，跟直接导出没区别");
      return;
    }
    const label = saveBtn.textContent;
    saveBtn.disabled = true;
    saveBtn.textContent = "正在导出…";
    try {
      await ws.export({ format: fmt, quality, suffix: "colortoalpha" });
    } finally {
      saveBtn.disabled = false;
      saveBtn.textContent = label;
    }
  });

  const resetBtn = ghostBtn("恢复原样", () => {
    Object.assign(ca, { ...DEFAULT });
    colorInput.value = "";
    syncSliders();
    refresh();
  });

  const pickBtn = ghostBtn("从四角取底色", () => {
    const src = sample();
    if (!src) return;
    const { w, h, data } = draw(src);
    const key = cornerColor(data, w, h);
    ca.color = hex(key);
    colorInput.value = ca.color;
    refresh();
  });

  /** 取一张「没动之前」的图：先把这一步关掉，否则量到的已经是转过的。 */
  function sample() {
    if (!ws.doc) return null;
    const keep = ws.colortoalpha;
    ws.colortoalpha = { ...DEFAULT, amount: 0 };
    try {
      return currentCanvas(ws, PREVIEW_W * 2);
    } finally {
      ws.colortoalpha = keep;
    }
  }

  /** 缩到预览宽度并取出像素 —— 预览和统计都在这份数据上跑。 */
  function draw(src) {
    const w = Math.max(1, Math.min(PREVIEW_W, src.width));
    const h = Math.max(1, Math.round((src.height / src.width) * w));
    const temp = el("canvas", { width: w, height: h });
    const tc = ctx2d(temp);
    tc.drawImage(src, 0, 0, w, h);
    return { w, h, data: tc.getImageData(0, 0, w, h).data };
  }

  function measure() {
    const src = sample();
    if (!src) return null;
    const { w, h, data } = draw(src);
    const res = colorToAlpha(data, w, h, ca);
    return { w, h, data, key: res.key, cleared: res.cleared, soft: res.soft, total: w * h };
  }

  function paintHead(m) {
    if (!m) {
      head.replaceChildren(el("p.hint", { text: "先选一张白底或单色底的图，这里会显示转完的样子。" }));
      return;
    }
    const out = el("canvas", { class: "ck-pic", width: m.w, height: m.h });
    const c = ctx2d(out);
    paintCheckerboard(c, m.w, m.h, 10);
    const layer = el("canvas", { width: m.w, height: m.h });
    const lc = ctx2d(layer);
    lc.putImageData(new ImageData(m.data, m.w, m.h), 0, 0);
    c.drawImage(layer, 0, 0);
    head.replaceChildren(out);
  }

  function syncSliders() {
    const o = normalize(ca);
    amountSlider.set(o.amount);
    clearSlider.set(Math.round(o.transparent * 100));
    solidSlider.set(Math.round(o.opaque * 100));
    colorInput.value = o.color;
  }

  function syncInfo(m) {
    const o = normalize(ca);
    info.replaceChildren(
      statRow("底色", m ? hex(m.key) : o.color || "取四角"),
      statRow("强度", o.amount > 0 ? `${Math.round(o.amount)}%` : "不动"),
      statRow("清掉", m ? `${((m.cleared / m.total) * 100).toFixed(1)}%` : "—"),
      statRow("半透明", m ? `${((m.soft / m.total) * 100).toFixed(1)}%` : "—"),
      statRow("门限", `${Math.round(o.transparent * 100)}% → ${Math.round(o.opaque * 100)}%`),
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
    ca = ws.colortoalpha;
    syncSliders();
    refresh();
  });
  const offSelect = ws.on("select", () => {
    ca = ws.colortoalpha;
    syncSliders();
    refresh();
  });
  const offHistory = ws.on("history", () => {
    ca = ws.colortoalpha;
    syncSliders();
    refresh();
  });

  return {
    title: "颜色转透明",
    desc: "把白纸、纯色底那种「背景色」从每个像素里减掉，剩下的当不透明度 —— 白底 logo 和扫描件专用。",
    build() {
      syncSliders();
      refresh();
      return {
        nodes: [
          group(
            "底色",
            field("底色", colorInput),
            pickBtn,
            hint("留空就自动从四角取（中位数，一个杂点带不歪）。底色偏得离谱时，把实测值填进来更准。"),
          ),
          group(
            "抠",
            field("强度", amountSlider.input, amountSlider.out),
            field("透明阈值", clearSlider.input, clearSlider.out),
            field("不透明阈值", solidSlider.input, solidSlider.out),
            hint(
              "透明阈值以内一律清成透明，不透明阈值以外一律不透明，中间按离底色的远近给 alpha。白底上的饱和红绿蓝离白纸只有 88%，默认门限下主体会停在 88% 不透明 —— 想要实心就把不透明阈值压到这个数以下，代价是边缘那圈一起变实。",
            ),
          ),
          group("预览", head, info),
          group(
            "输出",
            field("格式", formatBox),
            qualityField,
            saveBtn,
            resetBtn,
            hint("JPG 会把透明区域填成白色。如需保留透明，请选 PNG 或 WebP。"),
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
