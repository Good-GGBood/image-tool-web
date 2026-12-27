// 字中画：把画面裁成文字的形状。
// 预览走 drawCustom —— 它要按蒙版合成画布（destination-in），走不了逐像素的通用管线。

import {
  ALIGNS,
  DEFAULT,
  MAX_DIM,
  MAX_SIZE,
  MAX_STROKE,
  MAX_TRACKING,
  MAX_ZOOM,
  MIN_DIM,
  MIN_SIZE,
  MIN_STROKE,
  MIN_TRACKING,
  MIN_ZOOM,
  OUTSIDES,
  isIdentity,
  layoutMask,
  normalize,
  paintTextMask,
} from "../../core/textmask.js";
import { makeCanvas, ctx2d, encodeCanvas } from "../../core/encode.js";
import { formatBytes, stripExt, baseName } from "../../core/format.js";
import { el } from "../../ui/dom.js";
import { field, group, chips, slider, formatSeg, primaryBtn, ghostBtn, hint, statRow } from "../controls.js";
import { download, currentCanvas } from "../workspace.js";

/** 预览只用这么大的源图 —— 与装裱、样机同一个理由 */
const PREVIEW_EDGE = 1000;

const OUTSIDE_NOTE = {
  solid: "笔画外面铺一层纯色，最像海报。",
  dim: "笔画外面留着原图，压暗一档 —— 还看得出背景是什么。",
  clear: "笔画外面透明，导 PNG 再叠到别的东西上。要透明就别选 JPEG。",
};

const EXT = { png: "png", jpeg: "jpg", webp: "webp" };

export function textmaskPanel(ws) {
  return {
    title: "字中画",
    desc: "把照片裁进一行字的笔画里：笔画里是原图的像素，笔画外是纯色、压暗的原图或者透明。",
    build() {
      let tm = { ...DEFAULT };
      let format = "png";
      let quality = 0.92;

      const stats = el("div.stats");
      const noteEl = el("p.muted");

      // 参数只活在这个面板里，不进 workspace 状态
      const keep = (patch) => {
        tm = { ...tm, ...patch };
      };

      const textInput = el("textarea.text-input", {
        rows: 2,
        value: tm.text,
        placeholder: "要裁成的字：比如 山海",
        oninput: () => {
          keep({ text: textInput.value });
          refresh();
        },
      });

      const outsideBox = chips(
        OUTSIDES,
        tm.outside,
        (key) => {
          keep({ outside: key });
          syncOutside();
          refresh();
        }
      );

      const alignBox = chips(
        ALIGNS,
        tm.align,
        (key) => {
          keep({ align: key });
          refresh();
        }
      );

      const colorInput = el("input.color-input", {
        type: "color",
        value: tm.color,
        oninput: () => {
          keep({ color: colorInput.value });
          refresh();
        },
      });

      const strokeColorInput = el("input.color-input", {
        type: "color",
        value: tm.strokeColor,
        oninput: () => {
          keep({ strokeColor: strokeColorInput.value });
          refresh();
        },
      });

      const size = slider({
        min: MIN_SIZE,
        max: MAX_SIZE,
        step: 0.01,
        value: tm.size,
        format: (v) => `短边的 ${Math.round(v * 100)}%`,
        onInput: (v) => {
          keep({ size: v });
          refresh();
        },
      });

      const tracking = slider({
        min: MIN_TRACKING,
        max: MAX_TRACKING,
        step: 0.01,
        value: tm.tracking,
        format: (v) => (Math.abs(v) < 0.005 ? "正常" : `${v > 0 ? "+" : ""}${Math.round(v * 100)}%`),
        onInput: (v) => {
          keep({ tracking: v });
          refresh();
        },
      });

      const lineGap = slider({
        min: 0.8,
        max: 2.4,
        step: 0.02,
        value: tm.lineGap,
        format: (v) => `${v.toFixed(2)} 倍行高`,
        onInput: (v) => {
          keep({ lineGap: v });
          refresh();
        },
      });

      const width = slider({
        min: 0.2,
        max: 1,
        step: 0.01,
        value: tm.width,
        format: (v) => `画宽的 ${Math.round(v * 100)}%`,
        onInput: (v) => {
          keep({ width: v });
          refresh();
        },
      });

      const dim = slider({
        min: MIN_DIM,
        max: MAX_DIM,
        step: 1,
        value: tm.dim,
        format: (v) => (v === 0 ? "不压暗" : `压暗 ${v}%`),
        onInput: (v) => {
          keep({ dim: v });
          refresh();
        },
      });

      const stroke = slider({
        min: MIN_STROKE,
        max: MAX_STROKE,
        step: 1,
        value: tm.stroke,
        format: (v) => (v === 0 ? "不描" : `描边 ${v}%`),
        onInput: (v) => {
          keep({ stroke: v });
          syncStroke();
          refresh();
        },
      });

      const zoom = slider({
        min: MIN_ZOOM,
        max: MAX_ZOOM,
        step: 0.05,
        value: tm.zoom,
        format: (v) => (v <= 1.001 ? "整幅" : `放大 ${v.toFixed(2)} 倍`),
        onInput: (v) => {
          keep({ zoom: v });
          refresh();
        },
      });

      const qualitySlider = slider({
        min: 60,
        max: 95,
        value: Math.round(quality * 100),
        format: (v) => `${v}%`,
        onInput: (v) => {
          quality = v / 100;
        },
      });

      const colorField = field("字外底色", colorInput);
      const dimField = field("压暗程度", dim.input, dim.out);
      const strokeField = field("笔画描边", stroke.input, stroke.out);
      const strokeColorField = field("描边色", strokeColorInput);
      const qualityField = field("质量", qualitySlider.input, qualitySlider.out);

      const fmtSeg = formatSeg(["png", "jpeg", "webp"], format, (f) => {
        format = f;
        qualityField.hidden = f === "png";
      });
      qualityField.hidden = format === "png";

      function syncOutside() {
        noteEl.textContent = OUTSIDE_NOTE[tm.outside] || "";
        colorField.hidden = tm.outside !== "solid";
        dimField.hidden = tm.outside !== "dim";
      }

      function syncStroke() {
        strokeColorField.hidden = tm.stroke === 0;
      }

      const env = { makeCanvas, ctx2d };

      function refresh() {
        if (!ws.doc) {
          stats.replaceChildren(statRow("提示", "先选一张图片"));
          ws.render();
          return;
        }
        const src = currentCanvas(ws, PREVIEW_EDGE);
        const o = normalize(tm);
        // 只量版面，不做合成 —— 统计行不需要三张整幅画布
        const probe = ctx2d(makeCanvas(1, 1));
        const plan = isIdentity(o) ? null : layoutMask(probe, o, src.width, src.height);
        const rows = [
          statRow("原尺寸", `${src.width} × ${src.height}`),
          statRow("内容", plan ? `${plan.rows.length} 行 · 字高 ${plan.px} 像素` : "还没填字，先跟原图一样"),
          statRow("字外", labelOf(OUTSIDES, o.outside)),
          statRow("对齐", labelOf(ALIGNS, o.align)),
        ];
        if (o.zoom > 1.001) rows.push(statRow("取景", `放大 ${o.zoom.toFixed(2)} 倍`));
        if (o.stroke > 0) rows.push(statRow("描边", `${o.stroke}%`));
        stats.replaceChildren(...rows);
        ws.render();
      }

      function labelOf(list, key) {
        const hit = list.find(([k]) => k === key);
        return hit ? hit[1] : key;
      }

      ws.drawCustom = () => {
        if (!ws.doc) return;
        const src = currentCanvas(ws, PREVIEW_EDGE);
        const o = normalize(tm);
        const shot = isIdentity(o) ? null : paintTextMask(env, src, src.width, src.height, o);
        const outW = src.width;
        const outH = src.height;
        const boxW = Math.max(80, ws.stage.clientWidth - 40);
        const boxH = Math.max(80, ws.stage.clientHeight - 40);
        const k = Math.min(1, boxW / outW, boxH / outH);

        const c = ws.canvas;
        c.width = Math.max(1, Math.round(outW * k));
        c.height = Math.max(1, Math.round(outH * k));
        c.style.width = `${c.width}px`;
        c.style.height = `${c.height}px`;

        const ctx = c.getContext("2d");
        ctx.clearRect(0, 0, c.width, c.height);
        if (shot) {
          ctx.drawImage(shot.canvas, 0, 0, c.width, c.height);
        } else {
          // 没填字就跟原图一样 —— 面板不是「关不掉的效果」，是「还没开始」
          ctx.drawImage(src, 0, 0, c.width, c.height);
        }
        ws.preview = {
          width: c.width,
          height: c.height,
          out: { width: outW, height: outH },
          scale: k,
        };
      };

      const saveBtn = primaryBtn("裁成文字并下载", async () => {
        if (!ws.doc) return;
        const o = normalize(tm);
        if (isIdentity(o)) {
          ws.toast("还没填要裁成的字", { type: "error" });
          return;
        }
        saveBtn.disabled = true;
        ws.status.show("正在把画面裁进文字…");
        try {
          const src = currentCanvas(ws);
          const shot = paintTextMask(env, src, src.width, src.height, o);
          const blob = await encodeCanvas(shot.canvas, { format, quality });
          const base = stripExt(baseName(ws.doc.file?.name || "image")) || "image";
          download(blob, `${base}-textmask.${EXT[format]}`);
          ws.status.done(`已导出 ${shot.canvas.width} × ${shot.canvas.height} · ${formatBytes(blob.size)}`);
        } catch (err) {
          ws.toast(`裁字失败：${err.message}`, { type: "error" });
          ws.status.error("裁字失败");
        } finally {
          saveBtn.disabled = false;
        }
      });

      const resetBtn = ghostBtn("换个字", () => {
        keep({ text: DEFAULT.text, size: DEFAULT.size, tracking: DEFAULT.tracking, outside: "solid" });
        textInput.value = DEFAULT.text;
        size.set(DEFAULT.size);
        tracking.set(DEFAULT.tracking);
        outsideBox.set("solid");
        alignBox.set(DEFAULT.align);
        syncOutside();
        refresh();
      });

      const onImage = () => refresh();
      const off1 = ws.on("load", onImage);
      const off2 = ws.on("select", onImage);

      syncOutside();
      syncStroke();
      refresh();

      return {
        nodes: [
          group("写什么", textInput, noteEl),
          group("字外", outsideBox, colorField, dimField),
          group("字号与字距", field("字号", size.input, size.out), field("字距", tracking.input, tracking.out), field("行距", lineGap.input, lineGap.out)),
          group("版面", alignBox, field("行宽", width.input, width.out), field("取景", zoom.input, zoom.out)),
          group("描边", strokeField, strokeColorField),
          group("输出", fmtSeg, qualityField),
          group("尺寸", stats),
          group("带走", saveBtn, resetBtn, hint("笔画里是原图那个位置的像素，不缩放。字外选「透明」时导出选 PNG。")),
        ],
        dispose() {
          off1();
          off2();
          ws.drawCustom = null;
          ws.render();
        },
      };
    },
  };
}
