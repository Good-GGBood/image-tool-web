import {
  DEFAULT,
  KINDS,
  MODES,
  PRESETS,
  MIN_SIZE,
  MAX_SIZE,
  MIN_GLUE,
  MAX_GLUE,
  MIN_FLAP,
  MAX_FLAP,
  MIN_CLEARANCE,
  MAX_CLEARANCE,
  MIN_DPI,
  MAX_DPI,
  normalize,
  presetOf,
  layoutBox,
  drawDieline,
} from "../../core/dieline.js";
import { makeCanvas, encodeCanvas } from "../../core/encode.js";
import { formatBytes, stripExt, baseName } from "../../core/format.js";
import { el } from "../../ui/dom.js";
import { field, group, chips, seg, slider, formatSeg, primaryBtn, hint, statRow } from "../controls.js";
import { download, currentCanvas } from "../workspace.js";

/** 预览只用这么大的源图 —— 与圆角卡片、装裱同一个理由 */
const PREVIEW_EDGE = 1000;

const EXT = { png: "png", jpeg: "jpg", webp: "webp" };

export function dielinePanel(ws) {
  return {
    title: "包装盒展开图",
    desc: "把这张图铺到纸盒的展开模板上：折线画虚线、刀线画实线，尺寸按毫米算，导出来能给印厂照着裁。",
    build() {
      // 和装裱、等距投影一样，参数只活在这个面板里，不进 workspace 状态
      let dl = { ...DEFAULT };
      let format = "png";
      let quality = 0.92;

      const stats = el("div.stats");
      const noteEl = el("p.muted");

      const keep = (patch) => {
        dl = normalize({ ...dl, ...patch });
      };

      function syncNote() {
        if (!ws.doc) {
          noteEl.textContent = "先选一张图片：它的内容会被铺到每个面上。";
          return;
        }
        noteEl.textContent = dl.mode === "wrap"
          ? "整幅铺满：图按长边对齐整张纸，折起来相邻两面的花纹接得上。"
          : "每面放一张：每个面各铺一次同一张图，四面花纹彼此不相连，适合放商标。";
      }

      function refresh() {
        syncNote();
        if (!ws.doc) {
          stats.replaceChildren(statRow("提示", "先选一张图片"));
          ws.render();
          return;
        }
        const L = layoutBox({ ...dl });
        const rows = [
          statRow("盒型", KINDS.find((k) => k[0] === dl.kind)?.[1] ?? dl.kind),
          statRow("盒子尺寸", `${dl.width} × ${dl.depth} × ${dl.height} mm`),
          statRow("展开尺寸", `${L.width} × ${L.height} 像素`),
          statRow("面与粘口", `${L.faces.length} 个面 · ${L.glues.length} 个粘口`),
          statRow("折线 / 刀线", `${L.folds.length} / ${L.cuts.length} 条`),
          statRow("精度", `${dl.dpi} dpi（每毫米 ${(dl.dpi / 25.4).toFixed(2)} 像素）`),
        ];
        stats.replaceChildren(...rows);
        ws.render();
      }

      const presetBox = chips(
        PRESETS.map((p) => [p.key, p.label]),
        "box",
        (key) => {
          const p = presetOf(key);
          keep({ width: p.width, depth: p.depth, height: p.height });
          syncSliders();
          refresh();
        },
      );

      const kindSeg = seg(KINDS, dl.kind, (v) => {
        keep({ kind: v });
        refresh();
      });

      const modeSeg = seg(MODES, dl.mode, (v) => {
        keep({ mode: v });
        refresh();
      });

      const widthS = slider({
        min: MIN_SIZE,
        max: MAX_SIZE,
        value: dl.width,
        format: (v) => `${v} mm`,
        onInput: (v) => {
          keep({ width: v });
          refresh();
        },
      });

      const depthS = slider({
        min: MIN_SIZE,
        max: MAX_SIZE,
        value: dl.depth,
        format: (v) => `${v} mm`,
        onInput: (v) => {
          keep({ depth: v });
          refresh();
        },
      });

      const heightS = slider({
        min: MIN_SIZE,
        max: MAX_SIZE,
        value: dl.height,
        format: (v) => `${v} mm`,
        onInput: (v) => {
          keep({ height: v });
          refresh();
        },
      });

      const glueS = slider({
        min: MIN_GLUE,
        max: MAX_GLUE,
        value: dl.glue,
        format: (v) => `${v} mm`,
        onInput: (v) => {
          keep({ glue: v });
          refresh();
        },
      });

      const flapS = slider({
        min: MIN_FLAP,
        max: MAX_FLAP,
        value: dl.flap,
        format: (v) => `${v} mm`,
        onInput: (v) => {
          keep({ flap: v });
          refresh();
        },
      });

      const clearS = slider({
        min: MIN_CLEARANCE,
        max: MAX_CLEARANCE,
        value: dl.clearance,
        format: (v) => (v === 0 ? "不留" : `${v} mm`),
        onInput: (v) => {
          keep({ clearance: v });
          refresh();
        },
      });

      const dpiS = slider({
        min: MIN_DPI,
        max: MAX_DPI,
        step: 2,
        value: dl.dpi,
        format: (v) => `${v} dpi`,
        onInput: (v) => {
          keep({ dpi: v });
          refresh();
        },
      });

      const qualityS = slider({
        min: 60,
        max: 95,
        value: 92,
        format: (v) => `${v}%`,
        onInput: (v) => {
          quality = v / 100;
        },
      });

      const lineInput = el("input.color-input", {
        type: "color",
        value: dl.line,
        oninput: (e) => {
          keep({ line: e.target.value });
          refresh();
        },
      });

      const foldInput = el("input.color-input", {
        type: "color",
        value: dl.fold,
        oninput: (e) => {
          keep({ fold: e.target.value });
          refresh();
        },
      });

      const paperInput = el("input.color-input", {
        type: "color",
        value: dl.paper,
        oninput: (e) => {
          keep({ paper: e.target.value });
          refresh();
        },
      });

      const fmtSeg = formatSeg(["png", "jpeg", "webp"], format, (v) => {
        format = v;
      });

      function syncSliders() {
        widthS.set(dl.width);
        depthS.set(dl.depth);
        heightS.set(dl.height);
        glueS.set(dl.glue);
        flapS.set(dl.flap);
        clearS.set(dl.clearance);
        dpiS.set(dl.dpi);
      }

      ws.drawCustom = () => {
        if (!ws.doc) return;
        const src = currentCanvas(ws, PREVIEW_EDGE);
        if (!src) return;
        const L = layoutBox({ ...dl });
        const out = makeCanvas(L.width, L.height);
        drawDieline(out.getContext("2d"), L, src);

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
        ctx.drawImage(out, 0, 0, c.width, c.height);
        ws.preview = {
          width: c.width,
          height: c.height,
          out: { width: out.width, height: out.height },
          scale: k,
        };
      };

      const saveBtn = primaryBtn("导出展开图", async () => {
        if (!ws.doc) return;
        saveBtn.disabled = true;
        ws.status.show("正在排展开图…");
        try {
          const src = currentCanvas(ws);
          const L = layoutBox({ ...dl });
          const out = makeCanvas(L.width, L.height);
          drawDieline(out.getContext("2d"), L, src);
          const blob = await encodeCanvas(out, { format, quality });
          const base = stripExt(baseName(ws.doc.file?.name || "image")) || "image";
          download(blob, `${base}-dieline.${EXT[format]}`);
          ws.status.done(`已导出 ${L.width} × ${L.height} · ${formatBytes(blob.size)}`);
        } catch (err) {
          ws.toast(`展开图导出失败：${err.message}`, { type: "error" });
          ws.status.error("展开图导出失败");
        } finally {
          saveBtn.disabled = false;
        }
      });

      const resetBtn = primaryBtn("回到通用方盒", () => {
        const p = presetOf("box");
        keep({ ...DEFAULT, width: p.width, depth: p.depth, height: p.height });
        syncSliders();
        refresh();
      });

      const onImage = () => refresh();
      const off1 = ws.on("load", onImage);
      const off2 = ws.on("select", onImage);
      const off3 = ws.on("history", onImage);

      refresh();

      return {
        nodes: [
          group("盒型", presetBox, kindSeg, noteEl),
          group("铺法", modeSeg),
          group(
            "盒子尺寸",
            field("宽", widthS.input, widthS.out),
            field("深", depthS.input, depthS.out),
            field("高", heightS.input, heightS.out),
            hint("按毫米填：宽是正面那条横边，深是侧面，高是竖边。展开图的像素尺寸由 dpi 换算，改盒子大小不会改分辨率。"),
          ),
          group(
            "粘口与折翼",
            field("粘口", glueS.input, glueS.out),
            field("折翼", flapS.input, flapS.out),
            field("留空", clearS.input, clearS.out),
            hint("粘口是刷胶折进去叠住的那条边；折翼是管盒上下能折进去的盖。留空只对邮寄盒有用：盖比底每边大多少。"),
          ),
          group("线色", field("刀线", lineInput), field("折线", foldInput), field("纸色", paperInput)),
          group(
            "出图",
            field("精度", dpiS.input, dpiS.out),
            fmtSeg,
            field("质量", qualityS.input, qualityS.out),
            hint("dpi 决定像素尺寸、不改毫米。折线是虚线、刀线是实线，印厂照着虚线折、照着实线裁。"),
          ),
          group("尺寸", stats),
          group(
            "带走",
            saveBtn,
            resetBtn,
            hint("它改的是画布尺寸（比原图大得多），所以不进像素管线、也不进撤销栈 —— 要反复调就留在面板里调。"),
          ),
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
