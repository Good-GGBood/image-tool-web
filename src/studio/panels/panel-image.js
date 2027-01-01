// 画布类工具的参数面板：裁剪 / 打码 / 水印 / 调色。
// 它们都靠浮层或像素运算改画布，所以面板只负责参数，几何交给 workspace 的浮层。

import { el, debounce } from "../../ui/dom.js";
import { outputSize } from "../../core/transform.js";
import { formatBytes } from "../../core/format.js";
import { PRESETS as WM_PRESETS, COLORS as WM_COLORS, measureWatermark } from "../../core/watermark.js";
import { PRESETS as ADJ_PRESETS, isIdentity } from "../../core/adjust.js";
import { createExifPanel } from "../../ui/exif-panel.js";
import {
  field, group, chips, seg, slider, formatSeg, primaryBtn, ghostBtn, statRow, hint,
} from "../controls.js";

function outputLabel(ws) {
  const { width, height } = outputSize(ws.state);
  return width + " × " + height;
}

const FORMATS = ["jpeg", "png", "webp", "avif"];
// 只有拼版类才给 GIF：真要透明度就别选它
const SAVE_FORMATS = [...FORMATS, "gif"];

/* ---------------- 裁剪 ---------------- */

const CROP_RATIOS = [
  [null, "自由"], [1, "1:1"], [4 / 3, "4:3"], [3 / 2, "3:2"], [16 / 9, "16:9"], [9 / 16, "9:16"],
];

export function cropPanel(ws) {
  return {
    title: "裁剪",
    desc: "拖动画布上的框，或直接选一个比例。双击复位。",
    build() {
      const opts = { format: "png", quality: 0.92 };
      const sizeInfo = el("div.stats");
      const exif = createExifPanel();

      const ratioChips = chips(CROP_RATIOS, null, (ratio) => {
        ws.overlay("crop").setAspect(ratio);
        refresh();
      });

      const rotateBtn = (dir) => ghostBtn(dir === 1 ? "顺时针 90°" : "逆时针 90°", () => {
        ws.state.rotate = ((ws.state.rotate + dir * 90) % 360 + 360) % 360;
        ratioChips.set(null);
        ws.overlay("crop").set(null, null);
        ws.showOverlay("crop");
        ws.render();
        refresh();
      });
      const flipHBtn = ghostBtn("水平翻转", () => { ws.state.flipH = !ws.state.flipH; ws.showOverlay("crop"); ws.render(); refresh(); });
      const flipVBtn = ghostBtn("垂直翻转", () => { ws.state.flipV = !ws.state.flipV; ws.showOverlay("crop"); ws.render(); refresh(); });
      const resetBtn = ghostBtn("整张图", () => {
        ratioChips.set(null);
        ws.overlay("crop").set(null, null);
        ws.state.crop = { x: 0, y: 0, w: ws.doc.width, h: ws.doc.height };
        ws.showOverlay("crop");
        ws.render();
        refresh();
      });

      const q = slider({ min: 30, max: 95, value: 92, format: (v) => `${v}%`, onInput: (v) => { opts.quality = v / 100; } });
      const qualityField = field("质量", q.input, q.out);
      qualityField.hidden = true;

      const fmtSeg = formatSeg(FORMATS, opts.format, (f) => {
        opts.format = f;
        qualityField.hidden = f === "png" || f === "gif";
      });

      function refresh() {
        if (!ws.doc) { sizeInfo.replaceChildren(statRow("提示", "先选一张图片")); return; }
        const c = ws.state.crop;
        sizeInfo.replaceChildren(
          statRow("裁剪区", `${Math.round(c.w)} × ${Math.round(c.h)}`),
          statRow("输出尺寸", outputLabel(ws)),
          statRow("原图", `${ws.doc.width} × ${ws.doc.height}`),
        );
      }

      const exportBtn = primaryBtn("裁剪并下载", () => ws.export({ format: opts.format, quality: opts.quality, suffix: "cropped" }));

      const transforms = el("div.stack", {},
        el("div.btn-row", {}, rotateBtn(-1), rotateBtn(1)),
        el("div.btn-row", {}, flipHBtn, flipVBtn), resetBtn);
      function syncDisabled() {
        for (const button of [...transforms.querySelectorAll("button"), ...ratioChips.children]) {
          button.disabled = !ws.doc;
        }
      }
      syncDisabled();
      const offCrop = ws.on("crop", refresh);
      const onLoad = () => {
        exif.show(ws.doc.file);
        syncDisabled();
        ws.setPreviewMode("full");
        ws.showOverlay("crop");
        ws.overlay("crop").set(null, null);
        ws.render();
        refresh();
      };
      const offLoad = ws.on("load", onLoad);
      const offSelect = ws.on("select", onLoad);

      ws.setPreviewMode("full");
      ws.showOverlay("crop");
      if (ws.doc) onLoad();
      else refresh();

      return {
        nodes: [
          group("文件", exif.node),
          group("比例", ratioChips),
          group("旋转翻转", transforms),
          group("输出格式", fmtSeg, qualityField),
          group("尺寸", sizeInfo, exportBtn),
        ],
        dispose() {
          exif.clear();
          offCrop();
          offLoad();
          offSelect();
          ws.hideOverlays();
          ws.setPreviewMode("output");
        },
      };
    },
  };
}

/* ---------------- 打码 ---------------- */

export function redactPanel(ws) {
  return {
    title: "打码",
    desc: "在画布上拖出一个或多个遮蔽框。点选框后可单独删除，也可按 Delete。",
    build() {
      const opts = { format: "png", quality: 0.92 };
      const info = el("div.stats");
      const exif = createExifPanel();
      const overlay = ws.overlay("redact");

      let mode = ws.regions.at(-1)?.mode || "mosaic";
      const modeSeg = seg([["mosaic", "马赛克"], ["blur", "模糊"], ["solid", "纯黑遮挡"]], mode, (m) => {
        mode = m;
        overlay.setDefaultMode(m);
        intensity.hidden = m === "solid";
      });
      const initial = ws.regions.at(-1)?.strength ?? 1;
      overlay.setDefaults(mode, initial);
      const strength = slider({
        min: 50, max: 300, step: 10, value: initial * 100,
        format: (v) => `${(v / 100).toFixed(1)}×`,
        onInput: (v) => overlay.setStrength(v / 100),
      });

      const intensity = group("强度", field("格子粗细 / 模糊半径", strength.input, strength.out));
      intensity.hidden = mode === "solid";
      const removeBtn = ghostBtn("删除选中框", () => {
        if (overlay.selected >= 0) overlay.remove(overlay.selected);
      });
      removeBtn.hidden = true;
      const clearBtn = ghostBtn("清除全部遮蔽", () => overlay.clear());

      const q = slider({ min: 30, max: 95, value: 92, format: (v) => `${v}%`, onInput: (v) => { opts.quality = v / 100; } });
      const qualityField = field("质量", q.input, q.out);
      qualityField.hidden = true;

      const fmtSeg = formatSeg(FORMATS, opts.format, (f) => {
        opts.format = f;
        qualityField.hidden = f === "png" || f === "gif";
      });

      function refresh() {
        if (!ws.doc) { info.replaceChildren(statRow("提示", "先选一张图片")); return; }
        clearBtn.hidden = ws.regions.length === 0;
        const selected = ws.regions[overlay.selected];
        removeBtn.hidden = !selected;
        if (selected && selected.mode !== mode) {
          mode = selected.mode;
          modeSeg.set(mode);
          intensity.hidden = mode === "solid";
          overlay.setDefaults(mode, Number(strength.input.value) / 100);
        }
        info.replaceChildren(
          statRow("遮蔽区域", `${ws.regions.length} 个`),
          statRow("输出尺寸", outputLabel(ws)),
          statRow("原图", `${ws.doc.width} × ${ws.doc.height}`),
        );
      }

      const exportBtn = primaryBtn("打码并下载", () => ws.export({ format: opts.format, quality: opts.quality, suffix: "redacted" }));

      clearBtn.hidden = !ws.regions.length;
      const offRegions = ws.on("regions", refresh);
      const onLoad = () => {
        exif.show(ws.doc.file);
        ws.showOverlay("redact");
        ws.render();
        refresh();
      };
      const offLoad = ws.on("load", onLoad);
      const offSelect = ws.on("select", onLoad);

      ws.setPreviewMode("output");
      ws.showOverlay("redact");
      if (ws.doc) onLoad();
      else refresh();

      return {
        nodes: [
          group("文件", exif.node),
          group("遮盖方式", modeSeg),
          intensity,
          group("操作", removeBtn, clearBtn, hint("遮挡隐私建议用纯黑。下载后请核对成品。多图工具支持「图片来源」时，选择「各自编辑」可保留遮挡。")),
          group("输出格式", fmtSeg, qualityField),
          group("尺寸", info, exportBtn),
        ],
        dispose() {
          exif.clear();
          offRegions();
          offLoad();
          offSelect();
          ws.hideOverlays();
        },
      };
    },
  };
}

/* ---------------- 水印 ---------------- */

export function watermarkPanel(ws) {
  return {
    title: "水印",
    desc: "文字水印，字号按图宽比例算 —— 大图小图观感一致。",
    build() {
      const opts = { format: "jpeg", quality: 0.9 };
      const mark = ws.watermark;
      const meter = document.createElement("canvas").getContext("2d");
      const info = el("div.stats");
      const exif = createExifPanel();

      const textInput = el("input", {
        type: "text",
        maxlength: "60",
        placeholder: "输入水印文字，例如 © 你的名字",
        value: mark.text,
        oninput: () => { mark.text = textInput.value; ws.render(); refresh(); },
      });

      const presetBox = chips(WM_PRESETS.map((p) => [p.key, p.label]), null, (key) => {
        const p = WM_PRESETS.find((x) => x.key === key);
        mark.u = p.u;
        mark.v = p.v;
        mark.tile = p.tile;
        ws.render();
        syncPresets();
        refresh();
      });

      function syncPresets() {
        // WM_PRESETS 是对象数组，不是 [key, label] 元组；命中最像的那个，只 set 一次
        const hit = WM_PRESETS.find((p) => mark.tile === p.tile
          && Math.abs(mark.u - p.u) < 1e-6
          && Math.abs(mark.v - p.v) < 1e-6);
        presetBox.set(hit ? hit.key : null);
      }

      const size = slider({
        min: 1, max: 20, step: 0.5, value: mark.size * 100,
        format: (v) => `${v}%`,
        onInput: (v) => { mark.size = v / 100; ws.render(); refresh(); },
      });
      const alpha = slider({
        min: 5, max: 100, value: mark.opacity * 100,
        format: (v) => `${v}%`,
        onInput: (v) => { mark.opacity = v / 100; ws.render(); },
      });
      const angle = slider({
        min: -90, max: 90, step: 5, value: mark.rotate,
        format: (v) => `${v}°`,
        onInput: (v) => { mark.rotate = v; ws.render(); refresh(); },
      });

      const colorBox = el("div.chips");
      const colorNodes = WM_COLORS.map((c) => {
        const b = el("button.chip.chip-color", { type: "button", "aria-label": `颜色 ${c}`, "aria-pressed": String(mark.color === c), style: { background: c } });
        b.addEventListener("click", () => {
          mark.color = c;
          for (const n of colorNodes) n.setAttribute("aria-pressed", String(n === b));
          ws.render();
        });
        colorBox.append(b);
        return b;
      });

      const q = slider({ min: 30, max: 95, value: 90, format: (v) => `${v}%`, onInput: (v) => { opts.quality = v / 100; } });
      const qualityField = field("质量", q.input, q.out);

      const fmtSeg = formatSeg(FORMATS, opts.format, (f) => {
        opts.format = f;
        qualityField.hidden = f === "png" || f === "gif";
      });

      function refresh() {
        if (!ws.doc) { info.replaceChildren(statRow("提示", "先选一张图片")); return; }
        const { width, height } = outputSize(ws.state);
        const box = measureWatermark(meter, mark, width, height);
        const px = box ? box.fontSize * box.scale : Math.max(9, Math.round(width * mark.size));
        info.replaceChildren(
          statRow("输出尺寸", outputLabel(ws)),
          statRow("原图", `${ws.doc.width} × ${ws.doc.height}`),
          statRow("字号", `${Math.round(px * 10) / 10} px`),
          ...(box?.scale < 1 ? [statRow("适配", "已等比缩小以显示全文，请检查清晰度或缩短文字。")] : []),
        );
      }

      const exportBtn = primaryBtn("加水印并下载", () => {
        if (!mark.text.trim()) {
          ws.toast("先输入水印文字", { type: "error" });
          textInput.focus();
          return;
        }
        ws.export({ format: opts.format, quality: opts.quality, suffix: "watermark" });
      });

      const onLoad = () => { exif.show(ws.doc.file); refresh(); };
      const offLoad = ws.on("load", onLoad);
      const offSelect = ws.on("select", onLoad);

      if (ws.doc) onLoad();
      else refresh();

      return {
        nodes: [
          group("文件", exif.node),
          group("文字", field("内容", textInput)),
          group("位置", presetBox, hint("单处水印会自动避开边缘，过长时等比缩小。平铺会覆盖整张图。")),
          group("样式",
            field("字号", size.input, size.out),
            field("透明度", alpha.input, alpha.out),
            field("角度", angle.input, angle.out),
            field("颜色", colorBox),
          ),
          group("输出格式", fmtSeg, qualityField),
          group("尺寸", info, exportBtn),
        ],
        dispose() {
          exif.clear();
          offLoad();
          offSelect();
        },
      };
    },
  };
}

/* ---------------- 调色 ---------------- */

const ADJ_SLIDERS = [
  { key: "brightness", label: "亮度", min: 40, max: 180, def: 100, fmt: (v) => `${v}%`, to: (v) => v / 100, from: (v) => v * 100 },
  { key: "contrast", label: "对比度", min: 40, max: 200, def: 100, fmt: (v) => `${v}%`, to: (v) => v / 100, from: (v) => v * 100 },
  { key: "saturation", label: "饱和度", min: 0, max: 200, def: 100, fmt: (v) => `${v}%`, to: (v) => v / 100, from: (v) => v * 100 },
  { key: "warmth", label: "色温", min: -100, max: 100, def: 0, fmt: (v) => (v > 0 ? `偏暖 ${v}` : v < 0 ? `偏冷 ${-v}` : "中性"), to: (v) => v / 100, from: (v) => v * 100 },
  { key: "vignette", label: "暗角", min: 0, max: 100, def: 0, fmt: (v) => `${v}%`, to: (v) => v / 100, from: (v) => v * 100 },
];

export function adjustPanel(ws) {
  return {
    title: "调色",
    desc: "五个滑杆按原图分辨率重算，预览里什么样，导出就是什么样。",
    build() {
      const opts = { format: "jpeg", quality: 0.9 };
      const adj = ws.adjust;
      const info = el("div.stats");
      const exif = createExifPanel();
      const controls = {};

      for (const cfg of ADJ_SLIDERS) {
        const s = slider({
          min: cfg.min, max: cfg.max, value: cfg.from(adj[cfg.key]),
          format: cfg.fmt,
          onInput: (v) => {
            adj[cfg.key] = cfg.to(v);
            ws.render();
            syncState();
            syncPresets();
          },
        });
        controls[cfg.key] = { cfg, ...s };
      }

      const presetBox = chips(ADJ_PRESETS.map((p) => [p.key, p.label]), "none", (key) => {
        const p = ADJ_PRESETS.find((x) => x.key === key);
        for (const k of Object.keys(adj)) adj[k] = p[k];
        syncSliders();
        ws.render();
        syncState();
        syncPresets();
      });

      function syncSliders() {
        for (const { cfg, set } of Object.values(controls)) set(cfg.from(adj[cfg.key]));
      }

      function syncPresets() {
        const hit = ADJ_PRESETS.find((p) => Object.keys(adj).every((k) => Math.abs(adj[k] - p[k]) < 0.005));
        presetBox.set(hit ? hit.key : null);
      }

      const resetBtn = ghostBtn("恢复原图", () => {
        const none = ADJ_PRESETS.find((p) => p.key === "none");
        for (const k of Object.keys(adj)) adj[k] = none[k];
        syncSliders();
        ws.render();
        syncState();
        syncPresets();
      });

      const q = slider({ min: 30, max: 95, value: 90, format: (v) => `${v}%`, onInput: (v) => { opts.quality = v / 100; } });
      const qualityField = field("质量", q.input, q.out);

      const fmtSeg = formatSeg(SAVE_FORMATS, opts.format, (f) => {
        opts.format = f;
        qualityField.hidden = f === "png" || f === "gif";
      });

      let stateNode = null;
      function syncState() {
        if (stateNode) stateNode.textContent = isIdentity(adj) ? "未改动" : "已改动";
      }

      function refresh() {
        if (!ws.doc) { info.replaceChildren(statRow("提示", "先选一张图片")); return; }
        const row = statRow("调色", isIdentity(adj) ? "未改动" : "已改动");
        stateNode = row.querySelector("b");
        info.replaceChildren(
          statRow("输出尺寸", outputLabel(ws)),
          statRow("原图", `${ws.doc.width} × ${ws.doc.height}`),
          row,
        );
      }

      const exportBtn = primaryBtn("调色并下载", () => ws.export({ format: opts.format, quality: opts.quality, suffix: "adjusted" }));

      const onLoad = () => {
        exif.show(ws.doc.file);
        refresh();
        syncState();
      };
      const offLoad = ws.on("load", onLoad);
      const offSelect = ws.on("select", onLoad);

      if (ws.doc) onLoad();
      else refresh();
      syncPresets();

      return {
        nodes: [
          group("文件", exif.node),
          group("预设", presetBox, resetBtn),
          group("调整", ...ADJ_SLIDERS.map((c) => field(c.label, controls[c.key].input, controls[c.key].out))),
          group("输出格式", fmtSeg, qualityField),
          group("尺寸", info, hint("调色夹在打码之后、水印之前 —— 遮掉的地方跟着一起调，水印不受影响。"), exportBtn),
        ],
        dispose() {
          exif.clear();
          offLoad();
          offSelect();
        },
      };
    },
  };
}
