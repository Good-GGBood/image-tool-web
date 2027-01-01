// 贴纸描边：沿不透明区域的边缘加一圈纯色，抠完图贴到任何底上都不会"飘"。
// 输出比原图大一圈（描边往外长），所以跟留白填充、镜面倒影一样走 drawCustom 自绘。

import { el } from "../../ui/dom.js";
import { makeCanvas, encodeCanvas } from "../../core/encode.js";
import { formatBytes, stripExt, baseName } from "../../core/format.js";
import {
  DEFAULT,
  MAX_SOFT,
  MAX_WIDTH,
  buildOutline,
  extractMask,
  isIdentity,
  normalize,
  opaqueRatio,
  outlineMask,
  outlineSize,
} from "../../core/outline.js";
import { field, group, slider, formatSeg, chips, primaryBtn, ghostBtn, hint, statRow } from "../controls.js";
import { currentCanvas, download } from "../workspace.js";

const PREVIEW_EDGE = 1200;
const EXT = { png: "png", webp: "webp" };
const COLORS = [
  { key: "white", label: "白边", color: "#ffffff" },
  { key: "black", label: "黑边", color: "#101319" },
  { key: "cream", label: "米边", color: "#f4e9d8" },
  { key: "ink", label: "蓝边", color: "#2f6fed" },
];

/**
 * 按当前尺寸画一层描边 + 原图。scale < 1 时描边宽度、柔化半径一起缩 ——
 * 不然放宽到 20px 时预览里是一条粗黑边，导出却是细白线。
 */
function renderOutline(source, width, height, opts, scale = 1) {
  const scaled = normalize({
    width: Math.max(0, Math.round(opts.width * scale)),
    soft: Math.max(0, Math.round(opts.soft * scale)),
    color: opts.color,
  });
  const pad = scaled.width < 1 ? 0 : scaled.width + scaled.soft;
  const innerW = Math.max(1, Math.round(width - pad * 2));
  const innerH = Math.max(1, Math.round(height - pad * 2));

  const canvas = makeCanvas(Math.max(1, Math.round(width)), Math.max(1, Math.round(height)));
  const ctx = canvas.getContext("2d");
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  if (pad === 0) {
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
    return canvas;
  }

  const body = makeCanvas(innerW, innerH);
  const bctx = body.getContext("2d");
  bctx.imageSmoothingQuality = "high";
  bctx.drawImage(source, 0, 0, innerW, innerH);
  const img = bctx.getImageData(0, 0, innerW, innerH);
  const mask = outlineMask(img.data, innerW, innerH, scaled);
  const layer = buildOutline(mask, innerW, innerH, scaled);

  const ring = makeCanvas(innerW, innerH);
  ring.getContext("2d").putImageData(new ImageData(layer, innerW, innerH), 0, 0);
  // 描边在下、原图在上：外扩的环露出来，主体内侧不会被盖成实心
  ctx.drawImage(ring, pad, pad);
  ctx.drawImage(body, pad, pad);
  return canvas;
}

export function outlinePanel(ws) {
  return {
    title: "贴纸描边",
    desc: "给抠出来的主体沿边加一圈纯色，贴到哪都不会糊在背景里。先抠图再描边，不然描的是画布边。",
    build() {
      // 撤销会用快照里的新对象整体替换 ws.outline，缓存成常量就一直在改旧对象，
      // 表现是"按了撤销、滑杆也回去了，但画布纹丝不动"
      let o = ws.outline;
      const stats = el("div.stats");
      let format = "png";
      let quality = 0.92;

      const widthSlider = slider({
        min: 0,
        max: MAX_WIDTH,
        step: 1,
        value: o.width,
        format: (v) => (v ? `${v}px` : "不描边"),
        onInput: (v) => { o.width = v; syncPresets(); refresh(); },
      });
      const softSlider = slider({
        min: 0,
        max: MAX_SOFT,
        step: 1,
        value: o.soft,
        format: (v) => (v ? `柔化 ${v}px` : "硬边"),
        onInput: (v) => { o.soft = v; refresh(); },
      });
      const colorInput = el("input.color-input", {
        type: "color", "aria-label": "自定义描边颜色",
        value: o.color,
        oninput: () => { o.color = colorInput.value; presetBox.set(null); refresh(); },
      });
      const presetBox = chips(
        COLORS.map((c) => [c.key, c.label]),
        COLORS.find((c) => c.color === o.color)?.key ?? null,
        (key) => {
          const p = COLORS.find((c) => c.key === key);
          if (!p) return;
          o.color = p.color;
          colorInput.value = p.color;
          refresh();
        },
      );
      const qualitySlider = slider({
        min: 60,
        max: 95,
        step: 1,
        value: Math.round(quality * 100),
        format: (v) => `${v}%`,
        onInput: (v) => { quality = v / 100; },
      });
      const qualityField = field("质量", qualitySlider.input, qualitySlider.out);
      const formatBox = formatSeg(["png", "webp"], format, (f) => {
        format = f;
        qualityField.hidden = f === "png";
      });
      qualityField.hidden = true;

      function syncPresets() {
        presetBox.set(COLORS.find((c) => c.color === o.color)?.key ?? null);
      }

      function refresh() {
        // 面板参数就是工作区状态，撤销/重做靠它
        ws.outline.width = o.width;
        ws.outline.soft = o.soft;
        ws.outline.color = o.color;

        if (!ws.doc) {
          stats.replaceChildren(statRow("提示", "先选一张图片"));
          ws.render();
          return;
        }
        const src = currentCanvas(ws);
        const size = outlineSize(src.width, src.height, o);
        // 全不透明的图（没抠过）描边只会在四条画布边上出现，先提醒一句。缩到 360px 判就够
        const w = Math.min(360, src.width);
        const h = Math.max(1, Math.round((w * src.height) / src.width));
        const probe = makeCanvas(w, h);
        probe.getContext("2d").drawImage(src, 0, 0, w, h);
        const solids = opaqueRatio(extractMask(probe.getContext("2d").getImageData(0, 0, w, h).data, w, h));
        stats.replaceChildren(
          statRow("输出尺寸", `${size.width} × ${size.height}`),
          statRow("描边宽度", o.width ? `${o.width}px（外扩一圈）` : "不描边"),
          statRow("透明区域", `${Math.round((1 - solids) * 100)}%`),
          statRow("提示", solids > 0.995 ? "整张不透明，描的是画布边" : "边缘透明，可以描"),
        );
        ws.render();
      }

      ws.drawCustom = () => {
        if (!ws.doc) return;
        const src = currentCanvas(ws, PREVIEW_EDGE);
        const full = outlineSize(src.width, src.height, o);
        const boxW = Math.max(80, ws.stage.clientWidth - 40);
        const boxH = Math.max(80, ws.stage.clientHeight - 40);
        const k = Math.min(1, boxW / full.width, boxH / full.height);
        const c = ws.canvas;
        c.width = Math.max(1, Math.round(full.width * k));
        c.height = Math.max(1, Math.round(full.height * k));
        c.style.width = `${c.width}px`;
        c.style.height = `${c.height}px`;
        // 描边宽度按预览比例缩，否则宽 20px 时预览是一条粗黑边、导出却是细白线
        const drawn = renderOutline(src, c.width, c.height, o, c.width / full.width);
        const ctx = c.getContext("2d");
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.clearRect(0, 0, c.width, c.height);
        ctx.drawImage(drawn, 0, 0);
        ws.preview = {
          width: c.width,
          height: c.height,
          out: { width: full.width, height: full.height },
          scale: c.width / full.width,
        };
      };

      const saveBtn = primaryBtn("描边并下载", async () => {
        if (!ws.doc) return;
        if (isIdentity(o)) {
          ws.toast("描边宽度是 0，跟直接导出没区别", { type: "error", ttl: 4000 });
          return;
        }
        const was = saveBtn.textContent;
        saveBtn.disabled = true;
        saveBtn.textContent = "正在描边…";
        ws.status.show("正在沿边缘描边…");
        try {
          const src = currentCanvas(ws);
          const size = outlineSize(src.width, src.height, o);
          const canvas = renderOutline(src, size.width, size.height, o, 1);
          const blob = await encodeCanvas(canvas, { format, quality });
          const base = stripExt(baseName(ws.doc.file?.name || "image")) || "image";
          download(blob, `${base}-outline.${EXT[format]}`);
          ws.status.done(`已导出 ${size.width} × ${size.height} · ${formatBytes(blob.size)}`);
        } catch (err) {
          ws.toast(`描边失败：${err.message}`, { type: "error" });
          ws.status.error("描边失败");
        } finally {
          saveBtn.textContent = was;
          saveBtn.disabled = false;
        }
      });

      const resetBtn = ghostBtn("去掉描边", () => {
        o.width = DEFAULT.width;
        o.soft = DEFAULT.soft;
        o.color = DEFAULT.color;
        widthSlider.set(o.width);
        softSlider.set(o.soft);
        colorInput.value = o.color;
        syncPresets();
        refresh();
      });

      const onImage = () => refresh();
      const off1 = ws.on("load", onImage);
      const off2 = ws.on("select", onImage);
      const off3 = ws.on("history", () => {
        o = ws.outline;
        widthSlider.set(o.width);
        softSlider.set(o.soft);
        colorInput.value = o.color;
        syncPresets();
        refresh();
      });
      refresh();

      return {
        nodes: [
          group("描边", field("宽度", widthSlider.input, widthSlider.out), field("柔化", softSlider.input, softSlider.out), hint("宽度是往外扩的像素数。柔化把边缘抹开，太大会糊成一圈光晕。")),
          group("颜色", colorInput, presetBox),
          group("输出", formatBox, qualityField, hint("描边要保留透明度，所以只给 PNG 和 WebP。")),
          group("结果", stats),
          group("带走", saveBtn, resetBtn, hint("先抠图再描边：整张不透明的图描出来是画布的四条边。")),
        ],
        dispose() {
          off1();
          off2();
          off3();
          ws.drawCustom = null;
          ws.render();
        },
      };
    },
  };
}
