// 标题卡：主标题 + 副标题，自动换行，压在照片上。
// 与「文字水印」（一行半透明版权标记、可平铺）和「图片水印」（贴 logo）的区别：
// 这一页的字是**要被人读的** —— 所以能换行、能描边、能垫底板、能选对齐。
//
// 不走 drawCustom：预览本来就是 renderToCanvas 画出来的，typeset 参数一传就带上，
// 这里只需要在画布上接一个拖拽，改 x/y。

import { ALIGNS, MAX_SIZE, MIN_SIZE, fontOf } from "../../core/typeset.js";
import { encodeCanvas } from "../../core/encode.js";
import { baseName, formatBytes, stripExt } from "../../core/format.js";
import { currentCanvas, download } from "../workspace.js";
import { el } from "../../ui/dom.js";
import { field, group, seg, slider, formatSeg, primaryBtn, hint, statRow } from "../controls.js";

const EXT = { jpeg: "jpg", png: "png", webp: "webp" };
const HIT_HALF_W = 0.12; // 起手的横向容差（归一化）
const HIT_HALF_H = 0.2;

export function typesetPanel(ws) {
  return {
    title: "标题卡",
    desc: "把主标题和副标题排成一块压在照片上：按实测宽度自动换行，可描边、可垫底板。字是单独一层，画面本身不动。",
    build() {
      // 不能 const：撤销会把 ws.typeset 整个换成新对象
      let ts = ws.typeset;
      let fmt = "jpeg";
      let quality = 0.92;
      let drag = null;

      const stats = el("div.stats");

      const titleInput = el("textarea.text-input", {
        rows: 2,
        value: ts.title,
        placeholder: "主标题：比如 山海之间",
        oninput: () => {
          ts.title = titleInput.value;
          syncInfo();
          ws.renderSoon();
        },
      });

      const subInput = el("textarea.text-input", {
        rows: 2,
        value: ts.sub,
        placeholder: "副标题（可留空）：2026 年秋 · 闽东",
        oninput: () => {
          ts.sub = subInput.value;
          syncInfo();
          ws.renderSoon();
        },
      });

      const sizeSlider = slider({
        min: Math.round(MIN_SIZE * 1000),
        max: Math.round(MAX_SIZE * 1000),
        step: 1,
        value: Math.round(ts.size * 1000),
        format: (v) => `${(v / 10).toFixed(1)}% 短边`,
        onInput: (v) => {
          ts.size = v / 1000;
          syncInfo();
          ws.renderSoon();
        },
      });

      const ratioSlider = slider({
        min: 20,
        max: 120,
        step: 1,
        value: Math.round(ts.subRatio * 100),
        format: (v) => `副标题 ${v}%`,
        onInput: (v) => {
          ts.subRatio = v / 100;
          ws.renderSoon();
        },
      });

      const lineGapSlider = slider({
        min: 100,
        max: 240,
        step: 1,
        value: Math.round(ts.lineGap * 100),
        format: (v) => `行高 ${(v / 100).toFixed(2)}`,
        onInput: (v) => {
          ts.lineGap = v / 100;
          ws.renderSoon();
        },
      });

      const gapSlider = slider({
        min: 0,
        max: 200,
        step: 1,
        value: Math.round(ts.gap * 100),
        format: (v) => `主副间距 ${(v / 100).toFixed(2)}`,
        onInput: (v) => {
          ts.gap = v / 100;
          ws.renderSoon();
        },
      });

      const widthSlider = slider({
        min: 20,
        max: 100,
        step: 1,
        value: Math.round(ts.width * 100),
        format: (v) => `占宽 ${v}%`,
        onInput: (v) => {
          ts.width = v / 100;
          syncInfo();
          ws.renderSoon();
        },
      });

      const alignSeg = seg(ALIGNS, ts.align, (v) => {
        ts.align = v;
        syncInfo();
        ws.renderSoon();
      });

      const colorInput = el("input.color-input", {
        type: "color",
        value: ts.color,
        oninput: () => {
          ts.color = colorInput.value;
          ws.renderSoon();
        },
      });

      const strokeSlider = slider({
        min: 0,
        max: 20,
        step: 1,
        value: Math.round(ts.stroke * 200),
        format: (v) => (v === 0 ? "不描边" : `${(v / 10).toFixed(1)}% 字高`),
        onInput: (v) => {
          ts.stroke = v / 200;
          ws.renderSoon();
        },
      });

      const strokeColor = el("input.color-input", {
        type: "color",
        value: ts.strokeColor,
        oninput: () => {
          ts.strokeColor = strokeColor.value;
          ws.renderSoon();
        },
      });

      const shadowSlider = slider({
        min: 0,
        max: 100,
        step: 1,
        value: Math.round(ts.shadow),
        format: (v) => (v === 0 ? "不投影" : `${v}%`),
        onInput: (v) => {
          ts.shadow = v;
          ws.renderSoon();
        },
      });

      const barSlider = slider({
        min: 0,
        max: 100,
        step: 1,
        value: Math.round(ts.bar),
        format: (v) => (v === 0 ? "不垫底板" : `底板 ${v}%`),
        onInput: (v) => {
          ts.bar = v;
          ws.renderSoon();
        },
      });

      const barColor = el("input.color-input", {
        type: "color",
        value: ts.barColor,
        oninput: () => {
          ts.barColor = barColor.value;
          ws.renderSoon();
        },
      });

      const fmtSeg = formatSeg(["jpeg", "png", "webp"], fmt, (v) => {
        fmt = v;
        qualityField.hidden = v === "png";
        syncInfo();
      });

      const qualitySlider = slider({
        min: 60,
        max: 95,
        step: 1,
        value: Math.round(quality * 100),
        format: (v) => `${v}%`,
        onInput: (v) => {
          quality = v / 100;
        },
      });
      const qualityField = field("质量", qualitySlider.input, qualitySlider.out);

      const saveBtn = primaryBtn("导出这张带标题的图", () => save());
      const resetBtn = el("button.btn.btn-ghost", {
        type: "button",
        text: "回到正中",
        onclick: () => {
          ts.x = 0.5;
          ts.y = 0.5;
          apply();
        },
      });

      function apply() {
        ws.typeset = { ...ts };
        syncInfo();
        ws.render();
      }

      function syncInfo() {
        const w = ws.doc?.width ?? 0;
        const h = ws.doc?.height ?? 0;
        const empty = !ts.title.trim() && !ts.sub.trim();
        if (!ws.doc) {
          stats.replaceChildren(statRow("提示", "先选一张图片"));
          saveBtn.disabled = true;
          resetBtn.hidden = true;
          return;
        }
        saveBtn.disabled = false;
        resetBtn.hidden = ts.x === 0.5 && ts.y === 0.5;
        const px = fontOf(ts.size, w, h);
        if (empty) {
          stats.replaceChildren(
            statRow("状态", "还没写字，导出就是原样"),
            statRow("字号", `标题约 ${px} 像素（按短边折算）`),
            statRow("输出尺寸", `${w} × ${h}`),
          );
          return;
        }
        const shown = [ts.title.trim(), ts.sub.trim()].filter(Boolean).join(" / ");
        stats.replaceChildren(
          statRow("状态", "已排好字块"),
          statRow("文字", shown.length > 26 ? `${shown.slice(0, 26)}…` : shown),
          statRow("字号", `标题约 ${px} 像素（副标题 ${Math.round(px * ts.subRatio)}）`),
          statRow("对齐", ALIGNS.find(([k]) => k === ts.align)?.[1] ?? ts.align),
          statRow("位置", `左 ${Math.round(ts.x * 100)}% · 上 ${Math.round(ts.y * 100)}%`),
          statRow("输出尺寸", `${w} × ${h}`),
        );
      }

      async function save() {
        if (!ws.doc || saveBtn.disabled) return;
        if (!ts.title.trim() && !ts.sub.trim()) {
          ws.toast("一个字都没写，导出跟直接下载没区别");
          return;
        }
        const label = saveBtn.textContent;
        saveBtn.disabled = true;
        saveBtn.textContent = "正在导出…";
        try {
          const canvas = currentCanvas(ws);
          const blob = await encodeCanvas(canvas, { format: fmt, quality });
          const base = stripExt(baseName(ws.doc.file?.name || "image")) || "image";
          download(blob, `${base}-typeset.${EXT[fmt] ?? "jpg"}`);
          ws.toast(`已导出 ${formatBytes(blob.size)}`, { type: "ok", ttl: 3000 });
        } catch (err) {
          ws.toast(String(err.message || err), { type: "error", ttl: 5000 });
        } finally {
          saveBtn.textContent = label;
          saveBtn.disabled = false;
          syncInfo();
        }
      }

      /** 重读工作区状态（撤销 / 换图后必须重读，别攥着旧对象） */
      function pull() {
        ts = ws.typeset;
        titleInput.value = ts.title;
        subInput.value = ts.sub;
        sizeSlider.set(Math.round(ts.size * 1000));
        ratioSlider.set(Math.round(ts.subRatio * 100));
        lineGapSlider.set(Math.round(ts.lineGap * 100));
        gapSlider.set(Math.round(ts.gap * 100));
        widthSlider.set(Math.round(ts.width * 100));
        alignSeg.set(ts.align);
        colorInput.value = ts.color;
        strokeSlider.set(Math.round(ts.stroke * 200));
        strokeColor.value = ts.strokeColor;
        shadowSlider.set(Math.round(ts.shadow));
        barSlider.set(Math.round(ts.bar));
        barColor.value = ts.barColor;
        syncInfo();
      }

      /* ── 拖位置 ───────────────────────────────────────── */

      function onDown(e) {
        if (!ws.doc) return;
        const r = ws.canvas.getBoundingClientRect();
        if (!r.width || !r.height) return;
        const px = (e.clientX - r.left) / r.width;
        const py = (e.clientY - r.top) / r.height;
        // 只在字块附近起手，免得点哪都能把字拽走
        const hw = Math.max(ts.width / 2, HIT_HALF_W);
        if (Math.abs(px - ts.x) > hw || Math.abs(py - ts.y) > HIT_HALF_H) return;
        drag = { dx: px - ts.x, dy: py - ts.y };
        ws.canvas.setPointerCapture?.(e.pointerId);
        e.preventDefault();
      }

      function onMove(e) {
        if (!drag) return;
        const r = ws.canvas.getBoundingClientRect();
        if (!r.width || !r.height) return;
        const px = (e.clientX - r.left) / r.width;
        const py = (e.clientY - r.top) / r.height;
        ts.x = Math.round(Math.min(1, Math.max(0, px - drag.dx)) * 1000) / 1000;
        ts.y = Math.round(Math.min(1, Math.max(0, py - drag.dy)) * 1000) / 1000;
        ws.typeset = { ...ts };
        syncInfo();
        ws.renderSoon();
      }

      function onUp(e) {
        if (!drag) return;
        drag = null;
        ws.canvas.releasePointerCapture?.(e.pointerId);
        apply();
      }

      ws.canvas.addEventListener("pointerdown", onDown);
      ws.canvas.addEventListener("pointermove", onMove);
      ws.canvas.addEventListener("pointerup", onUp);
      ws.canvas.addEventListener("pointercancel", onUp);

      const offLoad = ws.on("load", pull);
      const offSelect = ws.on("select", pull);
      const offHistory = ws.on("history", pull);

      const root = el("div", {},
        group("文字", titleInput, subInput),
        group("排版",
          field("字号（短边）", sizeSlider.input, sizeSlider.out),
          field("副标题比例", ratioSlider.input, ratioSlider.out),
          field("行高", lineGapSlider.input, lineGapSlider.out),
          field("主副间距", gapSlider.input, gapSlider.out),
          field("文本框宽", widthSlider.input, widthSlider.out),
          field("对齐", alignSeg),
        ),
        group("样式",
          field("字色", colorInput),
          field("描边宽度", strokeSlider.input, strokeSlider.out),
          field("描边色", strokeColor),
          field("阴影", shadowSlider.input, shadowSlider.out),
          field("底板", barSlider.input, barSlider.out),
          field("底板色", barColor),
        ),
        group("位置", hint("在预览里直接拖字块；这块字永远以拖到的点为中心。"), resetBtn),
        group("导出", field("格式", fmtSeg), qualityField, saveBtn),
        stats,
      );

      pull();

      return {
        nodes: [root],
        dispose() {
          offLoad();
          offSelect();
          offHistory();
          ws.canvas.removeEventListener("pointerdown", onDown);
          ws.canvas.removeEventListener("pointermove", onMove);
          ws.canvas.removeEventListener("pointerup", onUp);
          ws.canvas.removeEventListener("pointercancel", onUp);
        },
      };
    },
  };
}
