// 卷角：把画面的一角翻起来。
//
// 这个面板不需要在画布上拖 —— 折角只有四个方向，尺寸只有一个数，硬拉反而更难对准。
// 侧栏改参数，主画布立刻就是结果；导出按全分辨率重算，折角边长是短边的百分比，两边一致。

import { el } from "../../ui/dom.js";
import { CORNERS, DEFAULT, MAX_SIZE, normalize, foldOf } from "../../core/pagecurl.js";
import { field, group, chips, seg, slider, formatSeg, primaryBtn, ghostBtn, statRow, hint } from "../controls.js";

const PRESETS = [
  ["0", "不折"],
  ["10", "轻轻一角"],
  ["18", "书页卷角"],
  ["34", "大翻角"],
  ["26", "抬起一角"],
];

const BACKS = [
  ["#f7f4ec", "米白"],
  ["#ffffff", "纯白"],
  ["#e8ded0", "旧纸"],
  ["#2a2d33", "深灰"],
  ["#c8b89a", "牛皮"],
  ["#8fa6b8", "冷灰"],
];

/** 当前尺寸落在哪个预设上，没有就都不亮。 */
function presetOf(size) {
  const hit = PRESETS.find(([key]) => Number(key) === size);
  return hit ? hit[0] : "";
}

export function pagecurlPanel(ws) {
  let pc = ws.pagecurl;
  const opts = { format: "jpeg", quality: 0.92 };

  const cornerSeg = seg(CORNERS, pc.corner, (v) => {
    pc = ws.pagecurl;
    pc.corner = v;
    ws.render();
    syncInfo();
  });

  const sizeSlider = slider({
    min: 0, max: MAX_SIZE, step: 1, value: pc.size,
    format: (v) => (v === 0 ? "不折" : `${v}%`),
    onInput: (v) => {
      pc = ws.pagecurl;
      pc.size = v;
      ws.render();
      syncPresets();
      syncInfo();
    },
  });

  const liftSlider = slider({
    min: 0, max: 100, step: 1, value: pc.lift,
    format: (v) => `${v}%`,
    onInput: (v) => {
      pc = ws.pagecurl;
      pc.lift = v;
      ws.render();
      syncInfo();
    },
  });

  const shadeSlider = slider({
    min: 0, max: 100, step: 1, value: pc.shade,
    format: (v) => `${v}%`,
    onInput: (v) => {
      pc = ws.pagecurl;
      pc.shade = v;
      ws.render();
      syncInfo();
    },
  });

  function pickPreset(v) {
    pc = ws.pagecurl;
    if (v === "0") {
      pc.size = 0;
    } else {
      pc.size = Number(v);
      if (pc.lift < 20) pc.lift = 45; // 预设里带上「翻起来」，不然只有一块死板的白角
    }
    sizeSlider.set(pc.size);
    liftSlider.set(pc.lift);
    ws.render();
    syncPresets();
    syncInfo();
  }

  const presetBox = chips(PRESETS, presetOf(pc.size), pickPreset);

  const backInput = el("input", { type: "color", value: /^#[0-9a-f]{6}$/i.test(pc.back) ? pc.back : "#f7f4ec" });
  backInput.addEventListener("input", () => {
    pc = ws.pagecurl;
    pc.back = backInput.value;
    ws.render();
    syncInfo();
  });

  const backBox = chips(BACKS, pc.back, (v) => {
    pc = ws.pagecurl;
    pc.back = v;
    backInput.value = v;
    ws.render();
    syncInfo();
  });

  const formatBox = formatSeg(["jpeg", "png", "webp"], opts.format, (v) => {
    opts.format = v;
    qualityField.hidden = v === "png";
  });
  const qualitySlider = slider({
    min: 60, max: 95, step: 1, value: Math.round(opts.quality * 100),
    format: (v) => `${v}%`,
    onInput: (v) => { opts.quality = v / 100; },
  });
  const qualityField = field("质量", qualitySlider.input, qualitySlider.out);

  const stats = el("div.stats");
  const saveBtn = primaryBtn("折好并导出", () => {
    if (!ws.doc) return;
    ws.export({ format: opts.format, quality: opts.quality, suffix: "pagecurl" });
  });
  const resetBtn = ghostBtn("不折", () => {
    pc = ws.pagecurl;
    Object.assign(pc, normalize({ ...DEFAULT, corner: pc.corner, back: pc.back, size: 0 }));
    sizeSlider.set(pc.size);
    liftSlider.set(pc.lift);
    shadeSlider.set(pc.shade);
    syncPresets();
    ws.render();
    syncInfo();
  });

  function syncPresets() {
    const want = presetOf(pc.size);
    for (const node of presetBox.children) {
      node.setAttribute("aria-pressed", String(node.textContent === (PRESETS.find(([k]) => k === want)?.[1] ?? "")));
    }
  }

  function syncInfo() {
    const w = ws.doc?.width ?? 0;
    const h = ws.doc?.height ?? 0;
    const fold = w && h && pc.size > 0 ? foldOf(w, h, pc) : null;
    stats.replaceChildren(
      statRow("折角", pc.size === 0 ? "不折" : `${CORNERS.find(([k]) => k === pc.corner)?.[1] ?? pc.corner}角`),
      statRow("边长", fold ? `${Math.round(fold.L)} 像素` : "—"),
      statRow("翻起", `${pc.lift}%`),
      statRow("纸背", pc.back),
      statRow("输出尺寸", w ? `${w} × ${h}` : "—"),
    );
    saveBtn.disabled = !ws.doc;
  }

  const offs = [
    ws.on("load", () => {
      pc = ws.pagecurl;
      sizeSlider.set(pc.size);
      liftSlider.set(pc.lift);
      shadeSlider.set(pc.shade);
      syncPresets();
      syncInfo();
    }),
    ws.on("select", () => { pc = ws.pagecurl; syncInfo(); }),
    ws.on("history", () => {
      pc = ws.pagecurl;
      sizeSlider.set(pc.size);
      liftSlider.set(pc.lift);
      shadeSlider.set(pc.shade);
      backInput.value = /^#[0-9a-f]{6}$/i.test(pc.back) ? pc.back : "#f7f4ec";
      syncPresets();
      syncInfo();
    }),
  ];

  return {
    title: "卷角",
    desc: "把一角翻起来，像纸被风掀起一点。折角只动这一块，画面别处一个像素都不改。",
    build() {
      syncInfo();
      return {
        nodes: [
          group("折哪一角", cornerSeg),
          group("折多大", presetBox, field("边长", sizeSlider.input, sizeSlider.out)),
          group("怎么折",
            field("翻起", liftSlider.input, liftSlider.out),
            field("阴影", shadeSlider.input, shadeSlider.out),
            hint("翻起越多，折片只盖住一小截；阴影管的是折片底下那圈暗。")),
          group("纸背", backBox, field("自己挑一个色", backInput)),
          group("结果", stats),
          group("带走", saveBtn, resetBtn, formatBox, qualityField,
            hint("导出按全分辨率重算，跟画布上看到的一致。")),
        ],
        dispose() {
          for (const off of offs) off();
        },
      };
    },
  };
}
