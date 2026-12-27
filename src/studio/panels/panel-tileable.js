import { el } from "../../ui/dom.js";
import { group, field, chips, slider, formatSeg, primaryBtn, ghostBtn, statRow, hint } from "../controls.js";
import { ctx2d } from "../../core/encode.js";
import { DEFAULT, MAX_BAND, normalize, bandPx, seamScore, tileable } from "../../core/tileable.js";
import { currentCanvas } from "../workspace.js";

const PRESETS = [
  ["off", "不处理", 18, 0],
  ["light", "轻接", 8, 100],
  ["normal", "标准", 18, 100],
  ["wide", "宽过渡", 32, 100],
];

/** 缩略图短边。量接缝、看效果都够，算起来不心疼。 */
const EDGE = 200;

/** 当前参数命中哪个预设：两个数都对上才算，只看一项会把三个一起点亮。 */
function keyOf(tile) {
  const o = normalize(tile);
  const hit = PRESETS.find(([, , band, strength]) => band === o.band && strength === o.strength);
  return hit ? hit[0] : "";
}

/** 预设的中文名，界面上显示这个而不是键。 */
function labelOf(key) {
  const hit = PRESETS.find(([k]) => k === key);
  return hit ? hit[1] : "自定义";
}

export function tileablePanel(ws) {
  let tile = ws.tileable;
  let fmt = "png";
  let quality = 0.92;

  const grid = el("canvas", { class: "tl-pic" });
  const info = el("div", { class: "stats" });

  const presetBox = chips(
    PRESETS.map(([key, label]) => [key, label]),
    keyOf(tile),
    (key) => {
      const hit = PRESETS.find(([k]) => k === key);
      if (!hit) return;
      tile.band = hit[2];
      tile.strength = hit[3];
      bandSlider.set(tile.band);
      strengthSlider.set(tile.strength);
      refresh();
    },
  );

  const bandSlider = slider({
    min: 0,
    max: MAX_BAND,
    step: 1,
    value: tile.band,
    format: (v) => `${v}%`,
    onInput: (v) => {
      tile.band = v;
      refresh();
    },
  });

  const strengthSlider = slider({
    min: 0,
    max: 100,
    step: 1,
    value: tile.strength,
    format: (v) => (v > 0 ? `${v}%` : "不动"),
    onInput: (v) => {
      tile.strength = v;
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
  qualityField.hidden = true;

  const formatBox = formatSeg(["png", "jpeg", "webp"], fmt, (f) => {
    fmt = f;
    qualityField.hidden = f === "png";
  });

  const saveBtn = primaryBtn("按这个导出", async () => {
    const o = normalize(tile);
    if (!(o.strength > 0.5)) {
      ws.toast("强度是 0，什么都没改，跟直接导出没区别");
      return;
    }
    const label = saveBtn.textContent;
    saveBtn.disabled = true;
    saveBtn.textContent = "正在导出…";
    try {
      await ws.export({ format: fmt, quality, suffix: "tile" });
    } finally {
      saveBtn.disabled = false;
      saveBtn.textContent = label;
    }
  });

  const resetBtn = ghostBtn("清掉", () => {
    tile.band = DEFAULT.band;
    tile.strength = DEFAULT.strength;
    bandSlider.set(tile.band);
    strengthSlider.set(tile.strength);
    refresh();
  });

  /**
   * 不带平铺的缩略图。工作区预览已经把这步算进去了，要拿「原样」得先把它摁住：
   * currentCanvas 是同步的，改回去之前不会有机会渲染，画面上不会闪。
   */
  function rawCanvas() {
    const keep = ws.tileable;
    ws.tileable = { ...DEFAULT, strength: 0 };
    const c = currentCanvas(ws, EDGE);
    ws.tileable = keep;
    return c;
  }

  /** 缩略图像素、过渡带宽度、处理前后的接缝量，一次算完给画面和信息栏共用。 */
  function measure() {
    if (!ws.doc) return null;
    const src = rawCanvas();
    const w = src.width;
    const h = src.height;
    if (!(w > 2) || !(h > 2)) return null;
    const before = ctx2d(src).getImageData(0, 0, w, h);
    const afterData = new Uint8ClampedArray(before.data);
    tileable(afterData, w, h, tile);
    return {
      w,
      h,
      before,
      after: afterData,
      px: bandPx(w, h, tile),
      seamBefore: seamScore(before.data, w, h),
      seamAfter: seamScore(afterData, w, h),
    };
  }

  /** 两块 2×2 拼贴：左原样，右处理过。缩略图上看不出接缝就说明原图本来就接得上。 */
  function paint(m) {
    if (!m) {
      grid.width = 0;
      grid.height = 0;
      return;
    }
    const left = el("canvas", { width: m.w, height: m.h });
    ctx2d(left).putImageData(m.before, 0, 0);
    const right = el("canvas", { width: m.w, height: m.h });
    ctx2d(right).putImageData(new ImageData(m.after, m.w, m.h), 0, 0);

    const gap = Math.max(8, Math.round(m.w * 0.06));
    grid.width = m.w * 4 + gap;
    grid.height = m.h * 2;
    const c = ctx2d(grid);
    c.clearRect(0, 0, grid.width, grid.height);
    for (let row = 0; row < 2; row++) {
      for (let col = 0; col < 2; col++) {
        c.drawImage(left, col * m.w, row * m.h);
        c.drawImage(right, m.w * 2 + gap + col * m.w, row * m.h);
      }
    }
  }

  function syncInfo(m) {
    const o = normalize(tile);
    info.replaceChildren(
      statRow("过渡带", o.band > 0 ? `${o.band}%（缩略图上 ${m ? m.px : 0} 像素）` : "0（不掺）"),
      statRow("强度", o.strength > 0 ? `${Math.round(o.strength)}%` : "不动"),
      statRow("接缝", m ? `${Math.round(m.seamBefore)} → ${Math.round(m.seamAfter)}` : "—"),
      statRow("当前预设", labelOf(keyOf(tile))),
    );
  }

  function refresh() {
    const m = measure();
    paint(m);
    syncInfo(m);
    presetBox.set(keyOf(tile));
    ws.render();
  }

  const offLoad = ws.on("load", () => {
    tile = ws.tileable;
    bandSlider.set(tile.band);
    strengthSlider.set(tile.strength);
    refresh();
  });
  const offSelect = ws.on("select", refresh);
  const offHistory = ws.on("history", () => {
    tile = ws.tileable;
    bandSlider.set(tile.band);
    strengthSlider.set(tile.strength);
    refresh();
  });
  // 别的面板改完效果，这里的拼贴图也得跟着变
  const offPreview = ws.on("preview", () => {
    const m = measure();
    paint(m);
    syncInfo(m);
  });

  return {
    title: "无缝平铺",
    desc: "做成能左右上下接得上的贴图：两边各留一条过渡带，带里往镜像像素上掺，掺到边界时两边掺的是同一对像素。",
    build() {
      refresh();
      return {
        nodes: [
          group("接缝", presetBox, hint("过渡带越宽越看不出对称感，但画面也会更糊；八到二十之间最稳。")),
          group("参数", field("过渡带", bandSlider.input, bandSlider.out), field("强度", strengthSlider.input, strengthSlider.out)),
          group("看效果", grid, info, hint("两块都是 2×2 拼出来的，左原样右处理。缩略图会把接缝缩小，判断对称感得看导出的原图。")),
          group("输出", field("格式", formatBox), qualityField, saveBtn, resetBtn),
        ],
        dispose() {
          offLoad();
          offSelect();
          offHistory();
          offPreview();
        },
      };
    },
  };
}
