// 装裱：把照片放进一个带样式的框里 —— 拍立得、卡纸画框、胶片片基。
// 预览走 drawCustom —— 输出尺寸比原图大，走不了通用预览。

import { outputSize } from "../../core/transform.js";
import {
  DEFAULT,
  MAX_DEPTH,
  MAX_FAT,
  MAX_LINE,
  MAX_SIZE,
  MIN_DEPTH,
  MIN_FAT,
  MIN_LINE,
  MIN_SIZE,
  MOUNTS,
  geomOf,
  mountSize,
  paintMount,
} from "../../core/mount.js";
import { makeCanvas, encodeCanvas } from "../../core/encode.js";
import { formatBytes, stripExt, baseName } from "../../core/format.js";
import { el } from "../../ui/dom.js";
import { field, group, chips, slider, formatSeg, primaryBtn, hint, statRow } from "../controls.js";
import { download, currentCanvas } from "../workspace.js";

/** 预览只用这么大的源图 —— 与圆角卡片同一个理由 */
const PREVIEW_EDGE = 1000;

const STYLE_NOTE = {
  plain: "四边一样宽，就是给照片留一圈呼吸。",
  polaroid: "下边比另外三边宽几倍，那是留给写字的 —— 拍立得的样子。",
  mat: "卡纸画框：斜面冲着照片往里收，中间那道暗边是切口的影子。",
  film: "胶片片基：黑底、上下两排齿孔，框子越厚齿孔越多。",
};

const EXT = { png: "png", jpeg: "jpg", webp: "webp" };

export function mountPanel(ws) {
  return {
    title: "装裱",
    desc: "给照片加一圈框：拍立得、卡纸画框、胶片片基。四边可以各宽各的。",
    build() {
      let mt = { ...DEFAULT };
      let format = "png";
      let quality = 0.92;

      const stats = el("div.stats");
      const noteEl = el("p.muted");

      // 和圆角卡片一样，参数只活在这个面板里，不进 workspace 状态
      const keep = (patch) => {
        mt = { ...mt, ...patch };
      };

      const styleBox = chips(
        MOUNTS,
        mt.style,
        (key) => {
          keep({ style: key });
          syncStyle();
          refresh();
        }
      );

      const colorInput = el("input.color-input", {
        type: "color",
        value: mt.color,
        oninput: () => {
          keep({ color: colorInput.value });
          refresh();
        },
      });

      const lineColorInput = el("input.color-input", {
        type: "color",
        value: mt.lineColor,
        oninput: () => {
          keep({ lineColor: lineColorInput.value });
          refresh();
        },
      });

      const size = slider({
        min: MIN_SIZE,
        max: MAX_SIZE,
        step: 1,
        value: mt.size,
        format: (v) => (v === 0 ? "不留白" : `短边的 ${v}%`),
        onInput: (v) => {
          keep({ size: v });
          refresh();
        },
      });

      const fat = slider({
        min: MIN_FAT,
        max: MAX_FAT,
        step: 0.1,
        value: mt.fat,
        format: (v) => (v <= 1.05 ? "四边一样宽" : `下边 ${v.toFixed(1)} 倍`),
        onInput: (v) => {
          keep({ fat: v });
          refresh();
        },
      });

      const line = slider({
        min: MIN_LINE,
        max: MAX_LINE,
        step: 0.1,
        value: mt.line,
        format: (v) => (v === 0 ? "不画" : `细 ${v.toFixed(1)}%`),
        onInput: (v) => {
          keep({ line: v });
          syncLine();
          refresh();
        },
      });

      const depth = slider({
        min: MIN_DEPTH,
        max: MAX_DEPTH,
        step: 1,
        value: mt.depth,
        format: (v) => (v === 0 ? "平的" : v >= 70 ? "很深" : v >= 40 ? "中等" : "很浅"),
        onInput: (v) => {
          keep({ depth: v });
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

      const colorField = field("框色", colorInput);
      const lineColorField = field("衬线色", lineColorInput);
      const fatField = field("下边加宽", fat.input, fat.out);
      const lineField = field("衬线", line.input, line.out);
      const depthField = field("斜面深度", depth.input, depth.out);
      const qualityField = field("质量", qualitySlider.input, qualitySlider.out);

      const fmtSeg = formatSeg(["png", "jpeg", "webp"], format, (f) => {
        format = f;
        qualityField.hidden = f === "png";
      });
      qualityField.hidden = format === "png";

      function syncStyle() {
        noteEl.textContent = STYLE_NOTE[mt.style] || "";
        // 胶片片基是黑的，框色改了也不生效 —— 直接把取色器藏起来
        colorField.hidden = mt.style === "film";
        // 均匀留白没有「下边加宽」这回事
        fatField.hidden = mt.style === "plain";
        depthField.hidden = mt.style !== "mat";
      }

      function syncLine() {
        lineColorField.hidden = mt.line === 0;
      }

      function refresh() {
        if (!ws.doc) {
          stats.replaceChildren(statRow("提示", "先选一张图片"));
          ws.render();
          return;
        }
        const src = outputSize(ws.state);
        const g = geomOf(src.width, src.height, mt);
        const rows = [
          statRow("原尺寸", `${src.width} × ${src.height}`),
          statRow("输出尺寸", `${g.width} × ${g.height}`),
          statRow("留白", g.side > 0 ? `左右 ${g.side} · 上 ${g.side} · 下 ${g.bottomPad}` : "没有"),
          statRow("框样式", labelOf(mt.style)),
        ];
        if (mt.line > 0) rows.push(statRow("衬线", `${g.line} 像素`));
        stats.replaceChildren(...rows);
        ws.render();
      }

      function labelOf(key) {
        const hit = MOUNTS.find(([k]) => k === key);
        return hit ? hit[1] : key;
      }

      ws.drawCustom = () => {
        if (!ws.doc) return;
        const src = currentCanvas(ws, PREVIEW_EDGE);
        const out = mountSize(src.width, src.height, mt);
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
        paintMount(ctx, src, src.width, src.height, c.width, c.height, mt);
        ws.preview = {
          width: c.width,
          height: c.height,
          out: { width: out.width, height: out.height },
          scale: k,
        };
      };

      const saveBtn = primaryBtn("装裱并下载", async () => {
        if (!ws.doc) return;
        saveBtn.disabled = true;
        ws.status.show("正在装裱…");
        try {
          const src = currentCanvas(ws);
          const out = mountSize(src.width, src.height, mt);
          const canvas = makeCanvas(out.width, out.height);
          // JPEG 没有透明通道，但装裱一定铺了底色，不存在透明问题
          paintMount(canvas.getContext("2d"), src, src.width, src.height, out.width, out.height, mt);
          const blob = await encodeCanvas(canvas, { format, quality });
          const base = stripExt(baseName(ws.doc.file?.name || "image")) || "image";
          download(blob, `${base}-mount.${EXT[format]}`);
          ws.status.done(`已导出 ${out.width} × ${out.height} · ${formatBytes(blob.size)}`);
        } catch (err) {
          ws.toast(`装裱失败：${err.message}`, { type: "error" });
          ws.status.error("装裱失败");
        } finally {
          saveBtn.disabled = false;
        }
      });

      const onImage = () => refresh();
      const off1 = ws.on("load", onImage);
      const off2 = ws.on("select", onImage);

      syncStyle();
      syncLine();
      refresh();

      return {
        nodes: [
          group("样式", styleBox, noteEl),
          group("框", field("留白", size.input, size.out), fatField, colorField),
          group("细节", lineField, lineColorField, depthField),
          group("输出", fmtSeg, qualityField),
          group("尺寸", stats),
          group("带走", saveBtn, hint("装裱改的是画布尺寸，导出尺寸比原图大一圈。")),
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
