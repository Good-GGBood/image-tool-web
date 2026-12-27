import {
  DEFAULT,
  MAX_K1,
  MAX_K2,
  MAX_ZOOM,
  MIN_ZOOM,
  PRESETS,
  applyLens,
  emptyRatio,
  isIdentity,
  presetOf,
} from "../../core/lens.js";
import { makeCanvas, encodeCanvas } from "../../core/encode.js";
import { formatBytes, stripExt, baseName } from "../../core/format.js";
import { el } from "../../ui/dom.js";
import { field, group, chips, slider, formatSeg, primaryBtn, ghostBtn, hint, statRow } from "../controls.js";
import { download, currentCanvas } from "../workspace.js";

const PREVIEW_EDGE = 1200;
const EXT = { png: "png", jpeg: "jpg", webp: "webp" };

/**
 * 镜头畸变：中间正常、越靠边越弯的那种歪。预览走 drawCustom —— 输出尺寸虽然不变，
 * 但整张图要重采样，套不进通用预览的缩放链路。
 */
export function lensPanel(ws) {
  return {
    title: "镜头畸变",
    desc: "广角把地平线拍弯、长焦把门框拍鼓，都在这里拉直。k1 管整体弧度，k2 管边角翘起的程度。",

    build() {
      // 撤销会把 ws.lens 整个换掉，缓存成常量就一直在改旧对象
      let lens = ws.lens;
      const opts = { format: "jpeg", quality: 0.92 };

      const stats = el("div.stats");

      const k1 = slider({
        min: -Math.round(MAX_K1 * 100),
        max: Math.round(MAX_K1 * 100),
        step: 1,
        value: Math.round(lens.k1 * 100),
        format: (v) => (v === 0 ? "不动" : `${v > 0 ? "外拉" : "内收"} ${Math.abs(v)}`),
        onInput: (v) => {
          lens.k1 = v / 100;
          markCustom();
        },
      });

      const k2 = slider({
        min: -Math.round(MAX_K2 * 100),
        max: Math.round(MAX_K2 * 100),
        step: 1,
        value: Math.round(lens.k2 * 100),
        format: (v) => (v === 0 ? "不动" : `${v}`),
        onInput: (v) => {
          lens.k2 = v / 100;
          markCustom();
        },
      });

      const zoom = slider({
        min: Math.round(MIN_ZOOM * 100),
        max: Math.round(MAX_ZOOM * 100),
        step: 1,
        value: Math.round(lens.zoom * 100),
        format: (v) => `${v}%`,
        onInput: (v) => {
          lens.zoom = v / 100;
          markCustom();
        },
      });

      const presetBox = chipsPresets();

      const quality = slider({
        min: 60,
        max: 95,
        step: 1,
        value: Math.round(opts.quality * 100),
        format: (v) => `${v}%`,
        onInput: (v) => {
          opts.quality = v / 100;
        },
      });
      const qualityField = field("质量", quality.input, quality.out);

      const formatBox = formatSeg(["jpeg", "png", "webp"], opts.format, (f) => {
        opts.format = f;
        qualityField.hidden = f === "png";
      });
      qualityField.hidden = opts.format === "png";

      function chipsPresets() {
        const box = chips(
          PRESETS.map((p) => [p.key, p.label]),
          matchPreset(),
          (key) => {
            const p = presetOf(key);
            lens.k1 = p.k1;
            lens.k2 = p.k2;
            lens.zoom = p.zoom;
            syncSliders();
            presetBox.set(key);
            syncInfo();
            ws.render();
          },
        );
        return box;
      }

      function matchPreset() {
        const hit = PRESETS.find(
          (p) =>
            Math.abs(p.k1 - lens.k1) < 0.005 &&
            Math.abs(p.k2 - lens.k2) < 0.005 &&
            Math.abs(p.zoom - lens.zoom) < 0.005,
        );
        return hit ? hit.key : null;
      }

      function syncSliders() {
        k1.set(Math.round(lens.k1 * 100));
        k2.set(Math.round(lens.k2 * 100));
        zoom.set(Math.round(lens.zoom * 100));
      }

      function markCustom() {
        presetBox.set(matchPreset());
        syncInfo();
        ws.render();
      }

      function syncInfo() {
        if (!ws.doc) {
          stats.replaceChildren(statRow("提示", "先选一张图片"));
          return;
        }
        const out = ws.preview?.out ?? { width: 0, height: 0 };
        const sample = sampleData();
        const empty = sample ? emptyRatio(sample.data, sample.width, sample.height, lens) : 0;
        stats.replaceChildren(
          statRow("输出尺寸", `${out.width} × ${out.height}`),
          statRow("k1 / k2", `${lens.k1.toFixed(2)} / ${lens.k2.toFixed(2)}`),
          statRow("放大", `${Math.round(lens.zoom * 100)}%`),
          statRow("角上空白", empty > 0.0005 ? `${(empty * 100).toFixed(1)}%（角上没像素，调大放大）` : "没有"),
        );
      }

      function sampleData() {
        if (!ws.doc) return null;
        const src = currentCanvas(ws, 360);
        if (!src) return null;
        const ctx = src.getContext("2d");
        return ctx.getImageData(0, 0, src.width, src.height);
      }

      ws.drawCustom = () => {
        if (!ws.doc) return;
        const src = currentCanvas(ws, PREVIEW_EDGE);
        if (!src) return;
        const sctx = src.getContext("2d");
        const img = sctx.getImageData(0, 0, src.width, src.height);
        const warped = applyLens(img.data, src.width, src.height, lens);

        const boxW = Math.max(80, ws.stage.clientWidth - 40);
        const boxH = Math.max(80, ws.stage.clientHeight - 40);
        const k = Math.min(1, boxW / src.width, boxH / src.height);
        const c = ws.canvas;
        c.width = Math.max(1, Math.round(src.width * k));
        c.height = Math.max(1, Math.round(src.height * k));
        c.style.width = `${c.width}px`;
        c.style.height = `${c.height}px`;

        const out = makeCanvas(src.width, src.height);
        out.getContext("2d").putImageData(new ImageData(warped, src.width, src.height), 0, 0);
        const ctx = c.getContext("2d");
        ctx.clearRect(0, 0, c.width, c.height);
        ctx.imageSmoothingQuality = "high";
        ctx.drawImage(out, 0, 0, c.width, c.height);

        ws.preview = { width: c.width, height: c.height, out: { width: src.width, height: src.height }, scale: k };
      };

      const saveBtn = primaryBtn("校正并下载", async () => {
        if (!ws.doc) return;
        if (isIdentity(lens)) {
          ws.toast("参数全是 0，跟直接导出没区别", { type: "error", ttl: 4000 });
          return;
        }
        saveBtn.disabled = true;
        ws.status.show("正在重采样…");
        try {
          const src = currentCanvas(ws);
          const sctx = src.getContext("2d");
          const img = sctx.getImageData(0, 0, src.width, src.height);
          const warped = applyLens(img.data, src.width, src.height, lens);
          const canvas = makeCanvas(src.width, src.height);
          canvas.getContext("2d").putImageData(new ImageData(warped, src.width, src.height), 0, 0);
          const blob = await encodeCanvas(canvas, { format: opts.format, quality: opts.quality });
          const base = stripExt(baseName(ws.doc.file?.name || "image")) || "image";
          download(blob, `${base}-lens.${EXT[opts.format] || "jpg"}`);
          ws.status.done(`已导出 ${src.width} × ${src.height} · ${formatBytes(blob.size)}`);
        } catch (err) {
          ws.toast(`镜头校正失败：${err.message}`, { type: "error" });
          ws.status.error("镜头校正失败");
        } finally {
          saveBtn.disabled = false;
        }
      });

      const resetBtn = ghostBtn("不动", () => {
        Object.assign(lens, DEFAULT);
        syncSliders();
        markCustom();
      });

      function refresh() {
        syncSliders();
        presetBox.set(matchPreset());
        syncInfo();
        ws.render();
      }

      const onImage = () => refresh();
      const onHistory = () => {
        lens = ws.lens;
        refresh();
      };
      const off1 = ws.on("load", onImage);
      const off2 = ws.on("select", onImage);
      const off3 = ws.on("history", onHistory);
      refresh();

      return {
        nodes: [
          group("弧度", field("k1 整体弧度", k1.input, k1.out), field("k2 边角", k2.input, k2.out), presetBox),
          group("放大", field("放大", zoom.input, zoom.out), hint("校正会在角上留下空白 —— 放大正是为了把那圈空白裁掉。")),
          group("输出", formatBox, qualityField),
          group("结果", stats),
          group("带走", saveBtn, resetBtn, hint("k1 往正走抵消桶形（广角），往负走抵消枕形（长焦）。")),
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
