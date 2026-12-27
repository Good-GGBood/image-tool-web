// 渐变减光：模拟镜头前插的半截灰片。上方那块示意图画的是「镜片盖住哪一块」，
// 参数一动就重画，比看数字直观。

import { el } from "../../ui/dom.js";
import {
  DEFAULT,
  PRESETS,
  MIN_FEATHER,
  normalize,
  isIdentity,
  presetOf,
  weightAt,
} from "../../core/ndgrad.js";
import {
  field,
  group,
  chips,
  slider,
  formatSeg,
  primaryBtn,
  ghostBtn,
  statRow,
  hint,
} from "../controls.js";

const SCHEM_W = 248;
const SCHEM_H = 104;

const fmtFeather = (v) => (v < MIN_FEATHER ? "硬边" : `过渡 ${v}%`);
const fmtDensity = (v) => (v === 0 ? "不压" : `压 ${v}%`);
const fmtTint = (v) => (v === 0 ? "不染" : `染 ${v}%`);

/** 示意图：遮罩按画布分辨率算一遍填上去。压暗为 0 时留四分之一对比，形状还看得见。 */
function paintSchematic(canvas, opts) {
  const ctx = canvas.getContext("2d");
  const w = canvas.width;
  const h = canvas.height;
  const k = 0.25 + 0.75 * Math.min(1, Math.max(opts.density, opts.tintAmount) / 100);
  const img = ctx.createImageData(w, h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const t = weightAt((x + 0.5) / w, (y + 0.5) / h, opts, w, h);
      const v = Math.round(232 - 200 * t * k);
      const i = (y * w + x) * 4;
      img.data[i] = v;
      img.data[i + 1] = v;
      img.data[i + 2] = v;
      img.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
}

/** 用 24×24 抽样估覆盖比例，面板上的数字不用精确到像素。 */
function coverageOf(o) {
  const n = 24;
  let sum = 0;
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) sum += weightAt((x + 0.5) / n, (y + 0.5) / n, o, 3, 2);
  }
  return sum / (n * n);
}

export function ndgradPanel(ws) {
  return {
    title: "渐变减光",
    desc: "像镜头前插半截灰片：一侧压暗、一侧透光，过渡带可宽可窄。救过曝的天空，或者把视线压到画面一侧。",
    build() {
      const opts = { format: "jpeg", quality: 0.92 };
      const info = el("div.stats");
      const schem = el("canvas.schem-pic", { width: SCHEM_W, height: SCHEM_H });

      const angle = slider({
        min: 0, max: 355, step: 5, value: DEFAULT.angle, format: (v) => `${v}°`,
        onInput: (v) => { ws.ndgrad.angle = v; apply(); },
      });
      const position = slider({
        min: 0, max: 100, value: DEFAULT.position, format: (v) => `${v}%`,
        onInput: (v) => { ws.ndgrad.position = v; apply(); },
      });
      const feather = slider({
        min: 0, max: 100, value: DEFAULT.feather, format: fmtFeather,
        onInput: (v) => { ws.ndgrad.feather = v; apply(); },
      });
      const density = slider({
        min: 0, max: 100, value: DEFAULT.density, format: fmtDensity,
        onInput: (v) => { ws.ndgrad.density = v; apply(); },
      });
      const tintAmount = slider({
        min: 0, max: 100, value: DEFAULT.tintAmount, format: fmtTint,
        onInput: (v) => { ws.ndgrad.tintAmount = v; apply(); },
      });

      const tintBox = chips(
        [["#0a3b6b", "天蓝"], ["#1b2a4a", "夜蓝"], ["#000000", "中性"], ["#3a2a12", "暖褐"]],
        DEFAULT.tint,
        (hex) => {
          ws.ndgrad.tint = hex;
          apply();
        },
      );

      const presetBox = chips(
        PRESETS.map((p) => [p.key, p.label]),
        "none",
        (key) => {
          Object.assign(ws.ndgrad, presetOf(key));
          syncAll();
        },
      );

      const quality = slider({
        min: 30, max: 95, value: 92, format: (v) => `${v}%`,
        onInput: (v) => { opts.quality = v / 100; },
      });
      const formatBox = formatSeg(["jpeg", "png", "webp"], "jpeg", (f) => {
        opts.format = f;
        qualityField.hidden = f === "png";
      });
      const qualityField = field("质量", quality.input, quality.out);

      const exportBtn = primaryBtn("带减光导出", async () => {
        if (isIdentity(ws.ndgrad)) {
          ws.toast("压暗和染色都是 0，跟直接导出没区别");
          return;
        }
        await ws.export({ format: opts.format, quality: opts.quality, suffix: "nd" });
      });

      const resetBtn = ghostBtn("不压", () => {
        Object.assign(ws.ndgrad, DEFAULT);
        syncAll();
      });

      function apply() {
        syncSliders();
        ws.render();
        syncPresets();
        syncInfo();
      }

      function syncAll() {
        syncSliders();
        tintBox.set(ws.ndgrad.tint);
        ws.render();
        syncPresets();
        syncInfo();
      }

      function syncSliders() {
        const o = normalize(ws.ndgrad);
        angle.set(o.angle);
        position.set(o.position);
        feather.set(o.feather);
        density.set(o.density);
        tintAmount.set(o.tintAmount);
      }

      function syncPresets() {
        const o = normalize(ws.ndgrad);
        const hit = PRESETS.find((p) => {
          const q = normalize(p);
          return (
            q.angle === o.angle &&
            q.position === o.position &&
            q.feather === o.feather &&
            q.density === o.density &&
            q.tintAmount === o.tintAmount &&
            q.tint === o.tint
          );
        });
        presetBox.set(hit ? hit.key : null);
      }

      function syncInfo() {
        const o = normalize(ws.ndgrad);
        const doc = ws.doc;
        const kind = isIdentity(o)
          ? "—"
          : o.density === 0
            ? "只染色"
            : o.feather < MIN_FEATHER
              ? "硬边分割"
              : "有过渡";
        info.replaceChildren(
          statRow("状态", isIdentity(o) ? "未改动" : `${o.angle}° · ${kind}`),
          statRow("过渡", o.feather < MIN_FEATHER ? "硬边（会有一条可见直边）" : `占轴向 ${o.feather}%`),
          statRow("覆盖", isIdentity(o) ? "—" : `约 ${Math.round(coverageOf(o) * 100)}% 的画面`),
          statRow("原图", doc ? `${doc.width} × ${doc.height}` : "还没有图"),
        );
        paintSchematic(schem, o);
      }

      const nodes = [
        group("方向示意", schem),
        group("预设", presetBox),
        group(
          "位置",
          field("方向", angle.input, angle.out),
          field("分界", position.input, position.out),
          field("过渡", feather.input, feather.out),
          hint("灰片盖的是「方向的反面」：90° 盖上面、0° 盖左边。过渡压到 0 就成了硬边，适合地平线笔直的风光。"),
        ),
        group(
          "强度",
          field("压暗", density.input, density.out),
          field("染色", tintAmount.input, tintAmount.out),
          tintBox,
          hint("先染色再减光，所以染料再深也不会被压成黑；只染色不压暗就是纯加滤镜。"),
        ),
        group("输出格式", formatBox, qualityField),
        group("结果", info),
        group("带走", exportBtn, resetBtn),
      ];

      function onLoad() {
        syncAll();
      }

      syncInfo();
      const offLoad = ws.on("load", onLoad);
      const offSelect = ws.on("select", onLoad);
      const offHistory = ws.on("history", onLoad);

      return {
        nodes,
        dispose() {
          offLoad();
          offSelect();
          offHistory();
        },
      };
    },
  };
}
