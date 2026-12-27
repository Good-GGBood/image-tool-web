// 等距投影：把画面斜放到台面上，做成一块有厚度的板。
// 预览走 drawCustom —— 输出尺寸和原图不一样，通用预览装不下。

import { outputSize } from "../../core/transform.js";
import {
  DEFAULT,
  MAX_ANGLE,
  MAX_DEPTH,
  MAX_PAD,
  MAX_SHADE,
  MAX_SHADOW,
  MAX_SQUASH,
  MIN_ANGLE,
  MIN_DEPTH,
  MIN_PAD,
  MIN_SHADE,
  MIN_SHADOW,
  MIN_SQUASH,
  PRESETS,
  geometry,
  isIdentity,
  isometric,
  normalize,
  presetOf,
} from "../../core/isometric.js";
import { makeCanvas, encodeCanvas } from "../../core/encode.js";
import { formatBytes, stripExt, baseName } from "../../core/format.js";
import { el } from "../../ui/dom.js";
import { field, group, chips, slider, formatSeg, primaryBtn, hint, statRow } from "../controls.js";
import { download, currentCanvas } from "../workspace.js";

/** 预览只用这么大的源图 —— 与圆角卡片、装裱同一个理由 */
const PREVIEW_EDGE = 1000;

const EXT = { png: "png", jpeg: "jpg", webp: "webp" };

/** 把一张 canvas 按等距参数重画成新画布，返回 { canvas, width, height } */
function render(source, opts) {
  const sw = source.width;
  const sh = source.height;
  const src = source.getContext("2d").getImageData(0, 0, sw, sh).data;
  const r = isometric(src, sw, sh, opts);
  const canvas = makeCanvas(r.width, r.height);
  canvas.getContext("2d").putImageData(new ImageData(r.data, r.width, r.height), 0, 0);
  return { canvas, width: r.width, height: r.height };
}

export function isometricPanel(ws) {
  return {
    title: "等距投影",
    desc: "把画面斜放到台面上，做成一块有厚度的板：先转 45°、再把纵向压扁，底部再印一份暗的当侧面。",
    build() {
      // 和装裱一样，参数只活在这个面板里，不进 workspace 状态
      let iso = { ...DEFAULT };
      let format = "png";
      let quality = 0.92;

      const stats = el("div.stats");
      const noteEl = el("p.muted");

      const keep = (patch) => {
        iso = { ...iso, ...patch };
      };

      const presetBox = chips(
        PRESETS.map((p) => [p.key, p.label]),
        "desk",
        (key) => {
          const p = presetOf(key);
          keep({ angle: p.angle, squash: p.squash, depth: p.depth, shade: p.shade, shadow: p.shadow, pad: p.pad });
          syncSliders();
          refresh();
        },
      );

      const angle = slider({
        min: MIN_ANGLE,
        max: MAX_ANGLE,
        step: 1,
        value: iso.angle,
        format: (v) => (v === 0 ? "不转" : `转 ${v}°`),
        onInput: (v) => {
          keep({ angle: v });
          refresh();
        },
      });

      const squash = slider({
        min: MIN_SQUASH,
        max: MAX_SQUASH,
        step: 1,
        value: iso.squash,
        format: (v) => (v === 100 ? "不压" : `压到 ${v}%`),
        onInput: (v) => {
          keep({ squash: v });
          refresh();
        },
      });

      const depth = slider({
        min: MIN_DEPTH,
        max: MAX_DEPTH,
        step: 1,
        value: iso.depth,
        format: (v) => (v === 0 ? "没有厚度" : `短边的 ${v}%`),
        onInput: (v) => {
          keep({ depth: v });
          refresh();
        },
      });

      const shade = slider({
        min: MIN_SHADE,
        max: MAX_SHADE,
        step: 1,
        value: iso.shade,
        format: (v) => (v === 0 ? "侧面不压暗" : `压暗 ${v}%`),
        onInput: (v) => {
          keep({ shade: v });
          refresh();
        },
      });

      const shadow = slider({
        min: MIN_SHADOW,
        max: MAX_SHADOW,
        step: 1,
        value: iso.shadow,
        format: (v) => (v === 0 ? "不投影" : `${v}%`),
        onInput: (v) => {
          keep({ shadow: v });
          refresh();
        },
      });

      const pad = slider({
        min: MIN_PAD,
        max: MAX_PAD,
        step: 1,
        value: iso.pad,
        format: (v) => (v === 0 ? "贴边" : `留 ${v}%`),
        onInput: (v) => {
          keep({ pad: v });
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

      const qualityField = field("质量", qualitySlider.input, qualitySlider.out);

      const fmtSeg = formatSeg(["png", "jpeg", "webp"], format, (f) => {
        format = f;
        qualityField.hidden = f === "png";
      });
      qualityField.hidden = format === "png";

      function syncSliders() {
        angle.set(iso.angle);
        squash.set(iso.squash);
        depth.set(iso.depth);
        shade.set(iso.shade);
        shadow.set(iso.shadow);
        pad.set(iso.pad);
      }

      function syncNote() {
        if (isIdentity(iso)) {
          noteEl.textContent = "现在是原样，什么都没转 —— 转个角度就立起来了。";
          return;
        }
        if (iso.squash === 100) {
          noteEl.textContent = "只转没压：这是「转歪的图」，不是等距 —— 把纵向压到六十上下才有台面的感觉。";
          return;
        }
        noteEl.textContent = "真等距是「转 45°、纵向压到 57.7%」—— 压扁之后正方形才变成菱形。";
      }

      function refresh() {
        syncNote();
        if (!ws.doc) {
          stats.replaceChildren(statRow("提示", "先选一张图片"));
          ws.render();
          return;
        }
        const src = outputSize(ws.state);
        const g = geometry(src.width, src.height, iso);
        const rows = [
          statRow("原尺寸", `${src.width} × ${src.height}`),
          statRow("输出尺寸", `${g.width} × ${g.height}`),
          statRow("顶面", `${g.face.width} × ${g.face.height}`),
          statRow("转与压", `${g.angle}° / 压到 ${g.squash}%`),
          statRow("厚度", g.depth > 0 ? `${g.depth} 像素` : "没有"),
        ];
        stats.replaceChildren(...rows);
        ws.render();
      }

      ws.drawCustom = () => {
        if (!ws.doc) return;
        const src = currentCanvas(ws, PREVIEW_EDGE);
        const out = render(src, iso);
        const boxW = Math.max(80, ws.stage.clientWidth - 40);
        const boxH = Math.max(80, ws.stage.clientHeight - 40);
        const k = Math.min(1, boxW / out.width, boxH / out.height);

        const c = ws.canvas;
        c.width = Math.max(1, Math.round(out.width * k));
        c.height = Math.max(1, Math.round(out.height * k));
        c.style.width = `${c.width}px`;
        c.style.height = `${c.height}px`;

        const ctx = c.getContext("2d");
        ctx.clearRect(0, 0, c.width, c.height);
        ctx.drawImage(out.canvas, 0, 0, c.width, c.height);
        ws.preview = {
          width: c.width,
          height: c.height,
          out: { width: out.width, height: out.height },
          scale: k,
        };
      };

      const saveBtn = primaryBtn("立起来并下载", async () => {
        if (!ws.doc) return;
        saveBtn.disabled = true;
        ws.status.show("正在立起来…");
        try {
          const out = render(currentCanvas(ws), iso);
          const blob = await encodeCanvas(out.canvas, { format, quality });
          const base = stripExt(baseName(ws.doc.file?.name || "image")) || "image";
          download(blob, `${base}-isometric.${EXT[format]}`);
          ws.status.done(`已导出 ${out.width} × ${out.height} · ${formatBytes(blob.size)}`);
        } catch (err) {
          ws.toast(`等距投影失败：${err.message}`, { type: "error" });
          ws.status.error("等距投影失败");
        } finally {
          saveBtn.disabled = false;
        }
      });

      const resetBtn = primaryBtn("回到平的", () => {
        const p = presetOf("none");
        keep({ angle: p.angle, squash: p.squash, depth: p.depth, shade: p.shade, shadow: p.shadow, pad: p.pad });
        syncSliders();
        refresh();
      });

      const onImage = () => refresh();
      const off1 = ws.on("load", onImage);
      const off2 = ws.on("select", onImage);

      syncSliders();
      refresh();

      return {
        nodes: [
          group("样式", presetBox, noteEl),
          group(
            "转与压",
            field("角度", angle.input, angle.out),
            field("压扁", squash.input, squash.out),
            hint("这两项必须一起动：只转不压就是一张转歪的图；压扁让正方形变成菱形，才有台面的透视感。"),
          ),
          group(
            "厚度",
            field("厚度", depth.input, depth.out),
            field("侧面深浅", shade.input, shade.out),
            hint("厚度是把同一张图往下再印一遍、印暗一点，露在下面的那一圈就是侧面 —— 不是真的画了个立方体。"),
          ),
          group(
            "投影",
            field("投影", shadow.input, shadow.out),
            hint("投影是一个椭圆按距离衰减，不是高斯模糊：模糊得靠 CSS 滤镜，导出时用不上，预览和导出会对不上。"),
          ),
          group("留白", field("留白", pad.input, pad.out), hint("留白按短边折算，同一组参数在大图小图上观感一致。")),
          group("输出", fmtSeg, qualityField, hint("少了投影的话可以选 JPEG；带投影和透明角就选 PNG。")),
          group("尺寸", stats),
          group(
            "带走",
            saveBtn,
            resetBtn,
            hint("它改的是画布尺寸（比原图更大），所以不进像素管线，也不进撤销栈 —— 要反复调就留在面板里调。"),
          ),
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
