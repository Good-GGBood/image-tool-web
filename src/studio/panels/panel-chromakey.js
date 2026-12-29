// 色键抠像：绿幕 / 蓝幕。
// 判据不是「离幕布色多远」，而是「沿幕布色那个方向走了多远」——
// 中灰离纯绿 127、青色离纯绿也 127，只比距离会把灰背景一起抠掉。

import { el } from "../../ui/dom.js";
import { ctx2d } from "../../core/encode.js";
import { group, field, chips, slider, formatSeg, primaryBtn, ghostBtn, statRow, hint } from "../controls.js";
import { KEYS, DEFAULT, normalize, colorOf, gatesOf, chromakey } from "../../core/chromakey.js";
import { currentCanvas } from "../workspace.js";

const PREVIEW_W = 460;

/** 棋盘底：透明的地方要看得出来是透明的，不然用户以为抠漏了。 */
function paintCheck(c, w, h) {
  const cell = 10;
  for (let y = 0; y < h; y += cell) {
    for (let x = 0; x < w; x += cell) {
      const on = ((x / cell) | 0) % 2 === ((y / cell) | 0) % 2;
      c.fillStyle = on ? "#1b2030" : "#141822";
      c.fillRect(x, y, cell, cell);
    }
  }
}

export function chromakeyPanel(ws) {
  let ck = ws.chromakey; // 撤销后整体换对象，不能 const
  let fmt = "png";
  let quality = 0.92;

  const head = el("div", { class: "ck-head" });
  const info = el("div", { class: "stats" });

  const colorInput = el("input", {
    type: "text",
    class: "ck-color",
    value: normalize(ck).color || "",
    placeholder: "留空用上面的预设",
    oninput: () => {
      ck.color = colorInput.value.trim();
      refresh();
    },
  });

  const keyBox = chips(
    [["green", "绿幕"], ["blue", "蓝幕"]],
    normalize(ck).key,
    (k) => {
      ck.key = k;
      refresh();
    },
  );

  const strengthSlider = slider({
    min: 0,
    max: 100,
    step: 1,
    value: normalize(ck).strength,
    format: (v) => (v > 0 ? `${v}%` : "不动"),
    onInput: (v) => {
      ck.strength = v;
      refresh();
    },
  });

  const toleranceSlider = slider({
    min: 0,
    max: 100,
    step: 1,
    value: normalize(ck).tolerance,
    format: (v) => `${v}%`,
    onInput: (v) => {
      ck.tolerance = v;
      refresh();
    },
  });

  const softnessSlider = slider({
    min: 0,
    max: 100,
    step: 1,
    value: normalize(ck).softness,
    format: (v) => (v === 0 ? "硬边" : `${v}%`),
    onInput: (v) => {
      ck.softness = v;
      refresh();
    },
  });

  const despillSlider = slider({
    min: 0,
    max: 100,
    step: 1,
    value: normalize(ck).despill,
    format: (v) => (v === 0 ? "不压" : `${v}%`),
    onInput: (v) => {
      ck.despill = v;
      refresh();
    },
  });

  const shrinkSlider = slider({
    min: 0,
    max: 100,
    step: 1,
    value: normalize(ck).shrink,
    format: (v) => (v === 0 ? "不削" : `${v}%`),
    onInput: (v) => {
      ck.shrink = v;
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
    const o = normalize(ck);
    if (!(o.strength > 0.5)) {
      ws.toast("强度是 0，一个像素都没抠，跟直接导出没区别");
      return;
    }
    const label = saveBtn.textContent;
    saveBtn.disabled = true;
    saveBtn.textContent = "正在导出…";
    try {
      await ws.export({ format: fmt, quality, suffix: "chromakey" });
    } finally {
      saveBtn.disabled = false;
      saveBtn.textContent = label;
    }
  });

  const resetBtn = ghostBtn("恢复原样", () => {
    Object.assign(ck, { ...DEFAULT });
    colorInput.value = "";
    syncSliders();
    refresh();
  });

  /** 取一张「没抠之前」的图：先把这一步关掉，否则量到的已经是抠过一遍的。 */
  function sample() {
    if (!ws.doc) return null;
    const keep = ws.chromakey;
    ws.chromakey = { ...DEFAULT, strength: 0 };
    let canvas;
    try {
      canvas = currentCanvas(ws, PREVIEW_W * 2);
    } finally {
      ws.chromakey = keep;
    }
    return canvas;
  }

  function measure() {
    const src = sample();
    if (!src) return null;
    const w = Math.max(1, Math.min(PREVIEW_W, src.width));
    const h = Math.max(1, Math.round((src.height / src.width) * w));
    const temp = el("canvas", { width: w, height: h });
    const tc = ctx2d(temp);
    tc.drawImage(src, 0, 0, w, h);
    const img = tc.getImageData(0, 0, w, h);
    const res = chromakey(img.data, w, h, ck);
    const total = w * h;
    return {
      w,
      h,
      data: img.data,
      cleared: res.cleared,
      soft: res.soft,
      total,
      gates: gatesOf(normalize(ck)),
    };
  }

  function paintHead(m) {
    if (!m) {
      head.replaceChildren(el("p.hint", { text: "先选一张绿幕或蓝幕拍的图，这里会显示抠完的样子。" }));
      return;
    }
    const out = el("canvas", { class: "ck-pic", width: m.w, height: m.h });
    const c = ctx2d(out);
    paintCheck(c, m.w, m.h);
    const layer = el("canvas", { width: m.w, height: m.h });
    const lc = ctx2d(layer);
    lc.putImageData(new ImageData(m.data, m.w, m.h), 0, 0);
    c.drawImage(layer, 0, 0);
    head.replaceChildren(out);
  }

  function syncSliders() {
    const o = normalize(ck);
    keyBox.set(o.key);
    strengthSlider.set(o.strength);
    toleranceSlider.set(o.tolerance);
    softnessSlider.set(o.softness);
    despillSlider.set(o.despill);
    shrinkSlider.set(o.shrink);
  }

  const hex = (triple) =>
    `#${triple.map((v) => Math.round(v).toString(16).padStart(2, "0")).join("")}`;

  function syncInfo(m) {
    const o = normalize(ck);
    const chName = o.key === "blue" ? "蓝" : o.key === "green" ? "绿" : "自定义通道";
    info.replaceChildren(
      statRow("幕布色", hex(colorOf(o))),
      statRow("强度", o.strength > 0 ? `${Math.round(o.strength)}%` : "不动"),
      statRow("抠掉", m ? `${((m.cleared / m.total) * 100).toFixed(1)}%` : "—"),
      statRow("半透明", m ? `${((m.soft / m.total) * 100).toFixed(1)}%` : "—"),
      statRow("过渡带", m ? `${Math.round(m.gates.band)} 像素（缩略图上）` : "—"),
      statRow("溢色", o.despill > 0 ? `压${chName} ${Math.round(o.despill)}%` : "不压"),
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
    ck = ws.chromakey;
    syncSliders();
    refresh();
  });
  const offSelect = ws.on("select", () => {
    ck = ws.chromakey;
    syncSliders();
    refresh();
  });
  const offHistory = ws.on("history", () => {
    ck = ws.chromakey;
    syncSliders();
    refresh();
  });

  return {
    title: "色键抠像",
    desc: "把绿幕或蓝幕拍下来的背景抠掉：判的是「沿这块布的颜色走了多远」，不是离它多远。",
    build() {
      syncSliders();
      refresh();
      return {
        nodes: [
          group(
            "幕布",
            keyBox,
            field("自定义色", colorInput),
            hint("布的颜色和预设差得多时，把实测值填进来（吸管量一下更准）。填了自定义色就按它算。"),
          ),
          group(
            "抠像",
            field("强度", strengthSlider.input, strengthSlider.out),
            field("容差", toleranceSlider.input, toleranceSlider.out),
            field("柔化", softnessSlider.input, softnessSlider.out),
            hint("容差越大，越偏离幕布色的像素也会被抠掉；柔化只影响边缘那一圈 —— 头发、纱这类半透明的边靠它。"),
          ),
          group(
            "溢色",
            field("压溢色", despillSlider.input, despillSlider.out),
            field("收缩", shrinkSlider.input, shrinkSlider.out),
            hint("幕布会把绿光反到主体边上形成绿边，压溢色只按「有多像幕布」加权，不会把草地一起洗灰。收缩是把留白再削一圈，代价是主体边缘变薄。"),
          ),
          group("预览", head, info),
          group("输出", field("格式", formatBox), qualityField, saveBtn, resetBtn, hint("JPG 会把透明区域填成白色。如需保留透明，请选 PNG 或 WebP。")),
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
