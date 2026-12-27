// 景深线索图：把「哪里清楚、哪里糊」画成一张伪彩。
//
// 这是在给单张照片估景深 —— 严格说是病态问题，所以面板从措辞到用法都只承诺「线索」。
// 能干的实事：找出合焦点在哪、前后景差多少、虚化是不是一大片。
//
// 采样 720px 长边：再大也是给眼睛看，代价却是平方级的。

import {
  DEFAULT,
  FLAT_LEVEL,
  METRICS,
  MAX_GRID,
  MAX_RADIUS,
  MIN_GRID,
  MIN_RADIUS,
  analyze,
  extremes,
  focusPoint,
  gridField,
  paint,
  verdict,
} from "../../core/depthmap.js";
import { baseName, formatBytes, stripExt } from "../../core/format.js";
import { ctx2d, encodeCanvas, makeCanvas } from "../../core/encode.js";
import { el } from "../../ui/dom.js";
import { download } from "../workspace.js";
import { chips, field as fieldRow, formatSeg, ghostBtn, group, hint, primaryBtn, slider, statRow } from "../controls.js";

const SAMPLE_EDGE = 720;
const SIDE = 320;
const PAD = 12;

const pct = (v) => `${(v * 100).toFixed(0)}%`;
const lvl = (v) => v.toFixed(1);

export function depthmapPanel(ws) {
  return {
    title: "景深线索图",
    desc: "把「哪里清楚、哪里糊」涂成一张伪彩：找出合焦点在哪、前后景差多少。单张照片测不出距离，这里给的是线索。",
    build() {
      const opts = { format: "png", quality: 0.92 };
      const state = { metric: DEFAULT.metric, radius: DEFAULT.radius, grid: DEFAULT.grid, invert: false, map: null };
      const thumbs = el("canvas.dmcanvas");
      const stats = el("div.stats");
      const lines = el("div.stack");
      let cached = null; // { key, full, w, h, point }

      const metricBox = chips(
        METRICS.map(([k, label]) => [k, label]),
        state.metric,
        (key) => {
          state.metric = key;
          compute();
        },
      );

      const invertBox = chips(
        [
          ["near", "近处亮"],
          ["far", "远处亮"],
        ],
        "near",
        (key) => {
          state.invert = key === "far";
          repaint();
        },
      );

      const radius = slider({
        min: MIN_RADIUS,
        max: MAX_RADIUS,
        step: 1,
        value: state.radius,
        format: (v) => `${v} px`,
        onInput: (v) => {
          state.radius = v;
          compute();
        },
      });

      const grid = slider({
        min: MIN_GRID,
        max: MAX_GRID,
        step: 2,
        value: state.grid,
        format: (v) => `${v} × ${v}`,
        onInput: (v) => {
          state.grid = v;
          compute();
        },
      });

      /** 读像素 → 场。图变了才重读，改参数只是重算场。 */
      function sample() {
        const doc = ws.doc;
        if (!doc) return null;
        const k = Math.min(1, SAMPLE_EDGE / Math.max(doc.width, doc.height));
        const w = Math.max(1, Math.round(doc.width * k));
        const h = Math.max(1, Math.round(doc.height * k));
        const c = makeCanvas(w, h);
        const g = ctx2d(c);
        g.imageSmoothingQuality = "high";
        g.drawImage(doc.source, 0, 0, w, h);
        return { data: g.getImageData(0, 0, w, h).data, w, h };
      }

      function draw() {
        const full = cached?.full;
        thumbs.width = SIDE;
        thumbs.height = SIDE;
        const g = thumbs.getContext("2d");
        g.clearRect(0, 0, SIDE, SIDE);
        g.fillStyle = "rgba(255,255,255,0.03)";
        g.fillRect(PAD, PAD, SIDE - PAD * 2, SIDE - PAD * 2);
        if (!full || !state.map) {
          g.fillStyle = "rgba(255,255,255,0.35)";
          g.font = "13px system-ui, sans-serif";
          g.fillText("先选一张图片", PAD + 8, SIDE / 2);
          return;
        }

        const { w, h } = cached;
        const inner = SIDE - PAD * 2;
        const k = Math.min(inner / w, inner / h);
        const dw = Math.round(w * k);
        const dh = Math.round(h * k);
        const ox = PAD + Math.round((inner - dw) / 2);
        const oy = PAD + Math.round((inner - dh) / 2);

        const img = new ImageData(full, w, h);
        const tmp = makeCanvas(w, h);
        ctx2d(tmp).putImageData(img, 0, 0);
        g.imageSmoothingEnabled = true;
        g.drawImage(tmp, ox, oy, dw, dh);

        // 网格与最远/最近两个格子
        const m = state.map;
        const cw = dw / m.grid;
        const ch = dh / m.grid;
        g.strokeStyle = "rgba(255,255,255,0.10)";
        g.lineWidth = 1;
        for (let i = 1; i < m.grid; i += 1) {
          g.beginPath();
          g.moveTo(ox + i * cw, oy);
          g.lineTo(ox + i * cw, oy + dh);
          g.moveTo(ox, oy + i * ch);
          g.lineTo(ox + dw, oy + i * ch);
          g.stroke();
        }
        const ex = extremes(m);
        const mark = (box, color, text) => {
          g.strokeStyle = color;
          g.lineWidth = 2;
          g.strokeRect(ox + box.x * cw + 1, oy + box.y * ch + 1, cw - 2, ch - 2);
          g.fillStyle = color;
          g.font = "600 11px system-ui, sans-serif";
          g.fillText(text, ox + box.x * cw + 3, oy + box.y * ch + 12);
        };
        mark(ex.near, "#ff8a4c", "最近");
        mark(ex.far, "#5aa8ff", "最远");

        // 合焦点
        const p = cached.point;
        if (p && p.strength > 0) {
          const cx = ox + (p.x / w) * dw;
          const cy = oy + (p.y / h) * dh;
          g.beginPath();
          g.arc(cx, cy, 7, 0, Math.PI * 2);
          g.strokeStyle = "#fff";
          g.lineWidth = 2;
          g.stroke();
          g.beginPath();
          g.arc(cx, cy, 2, 0, Math.PI * 2);
          g.fillStyle = "#fff";
          g.fill();
        }
      }

      function sync() {
        metricBox.set(state.metric);
        invertBox.set(state.invert ? "far" : "near");
        const m = state.map;
        if (!ws.doc) {
          stats.replaceChildren(statRow("提示", "先选一张图片"));
          lines.replaceChildren();
          draw();
          return;
        }
        if (!m) {
          stats.replaceChildren(statRow("提示", "正在算…"));
          return;
        }
        const ex = extremes(m);
        const p = cached?.point;
        const flat = m.max < FLAT_LEVEL;
        stats.replaceChildren(
          statRow("采样", `${cached.w} × ${cached.h}`),
          statRow("度量", METRICS.find(([k]) => k === state.metric)[1]),
          statRow("最清楚", `${lvl(m.max)} 级（${ex.near.x},${ex.near.y} 格）`),
          statRow("最糊", `${lvl(m.min)} 级（${ex.far.x},${ex.far.y} 格）`),
          statRow("层次差", flat ? "—" : `${Number.isFinite(ex.ratio) ? `${ex.ratio.toFixed(1)} 倍` : "全糊到 0"} · ${lvl(ex.spread)} 级`),
          statRow("平均", `${lvl(m.mean)} 级`),
          statRow("合焦点", p ? `${pct(p.x / cached.w)} / ${pct(p.y / cached.h)}` : "—"),
        );
        lines.replaceChildren(el("p.hint", { text: verdict(m, p ? { x: p.x / cached.w, y: p.y / cached.h, strength: p.strength } : null) }));
      }

      function compute() {
        if (!cached) {
          const s = sample();
          if (!s) {
            state.map = null;
            cached = null;
            sync();
            draw();
            return;
          }
          cached = { key: `${ws.doc.id}:${ws.doc.width}x${ws.doc.height}`, ...s };
        }
        const r = analyze(cached.data, cached.w, cached.h, {
          metric: state.metric,
          radius: state.radius,
          grid: state.grid,
        });
        // 统计用绝对清晰度，画图用归一化的场 —— 两件事分开，数字才能跨图比。
        // 伪彩方向只影响画出来的图：合焦点与所有读数都从没反转的场里算。
        state.map = gridField(r.energy, cached.w, cached.h, state.grid);
        cached.field = r.field;
        cached.point = focusPoint(r.field, cached.w, cached.h);
        cached.full = paint(r.field, cached.w, cached.h, state.invert);
        sync();
        draw();
      }

      /** 只换伪彩方向：不重算，直接拿缓存的场再画一遍 */
      function repaint() {
        if (cached?.field) cached.full = paint(cached.field, cached.w, cached.h, state.invert);
        draw();
      }

      function reload() {
        cached = null;
        compute();
      }

      const pngBtn = primaryBtn("导出这张图", async () => {
        if (!state.map) {
          ws.toast("先选一张图片", { type: "error" });
          return;
        }
        pngBtn.disabled = true;
        try {
          const blob = await encodeCanvas(thumbs, { format: opts.format, quality: opts.quality });
          const base = stripExt(baseName(ws.doc.file?.name || "image")) || "image";
          download(blob, `${base}-depth.png`);
          ws.status.done(`已导出 ${formatBytes(blob.size)}`);
        } finally {
          pngBtn.disabled = false;
        }
      });

      const txtBtn = ghostBtn("导出读数", () => {
        const m = state.map;
        if (!m) {
          ws.toast("先选一张图片", { type: "error" });
          return;
        }
        const ex = extremes(m);
        const p = cached.point;
        const out = [
          `文件：${ws.doc.file?.name || "image"}`,
          `原图：${ws.doc.width}×${ws.doc.height}（采样 ${cached.w}×${cached.h}）`,
          `度量：${METRICS.find(([k]) => k === state.metric)[1]}（半径 ${state.radius}px，网格 ${state.grid}×${state.grid}）`,
          `伪彩方向：${state.invert ? "远处亮" : "近处亮"}（只影响图，不影响数值）`,
          `最清楚：${m.max.toFixed(2)} 级（格 ${ex.near.x},${ex.near.y}）`,
          `最糊：${m.min.toFixed(2)} 级（格 ${ex.far.x},${ex.far.y}）`,
          `层次差：${Number.isFinite(ex.ratio) ? `${ex.ratio.toFixed(2)} 倍` : "全糊到 0"} / ${ex.spread.toFixed(2)} 级`,
          `平均：${m.mean.toFixed(2)} 级`,
          `合焦点：${p ? `${((p.x / cached.w) * 100).toFixed(1)}% / ${((p.y / cached.h) * 100).toFixed(1)}%` : "无"}`,
          "",
          "结论：",
          `- ${verdict(m, p ? { x: p.x / cached.w, y: p.y / cached.h, strength: p.strength } : null)}`,
          "",
          `逐格清晰度（${m.grid}×${m.grid}，行优先，单位：灰度级）：`,
          ...Array.from({ length: m.grid }, (_, row) =>
            Array.from({ length: m.grid }, (_, col) => m.avg[row * m.grid + col].toFixed(1)).join(" "),
          ),
        ];
        const base = stripExt(baseName(ws.doc.file?.name || "image")) || "image";
        download(new Blob([out.join("\n")], { type: "text/plain;charset=utf-8" }), `${base}-depth.txt`);
        ws.toast("读数已导出");
      });

      const fmtSeg = formatSeg(["png", "jpeg"], opts.format, (f) => {
        opts.format = f;
        qualityField.hidden = f === "png";
      });
      const quality = slider({
        min: 50,
        max: 100,
        step: 1,
        value: 92,
        format: (v) => `${v}`,
        onInput: (v) => {
          opts.quality = v / 100;
        },
      });
      const qualityField = fieldRow("质量", quality.input, quality.out);
      qualityField.hidden = true;

      const offLoad = ws.on("load", reload);
      const offSelect = ws.on("select", reload);
      reload();

      return {
        nodes: [
          group("度量", metricBox, hint("清晰度最稳；对焦峰多尺度取最大，虚化很重时更不容易漏；清晰 × 明暗会压低暗部噪声。")),
          group("模糊半径", radius, hint("判「局部对比」时参照的邻域多大。物体边缘粗、虚化重就调大。")),
          group("分格", grid, hint("统计用的网格。切得细能看清分区，但每格样本少、噪声大。")),
          group("方向", invertBox, hint("伪彩默认「越清楚越暖」。想按「远处亮」看就切过来 —— 只是换个方向，数据没变。")),
          group("预览", thumbs, hint("白圈是合焦点（最清楚那 2% 的重心），橙框是最近、蓝框是最远。网格就是统计用的格子。")),
          group("统计", stats),
          group("结论", lines),
          group("带走", fmtSeg, qualityField, pngBtn, txtBtn, hint("导出的 PNG 就是这张预览图；txt 里带逐格数值，方便自己再算。")),
          group(
            "怎么读",
            hint(
              "单张照片测不出距离 —— 这是病态问题。这里量的是**局部清晰度**：合焦的地方细节多，虚化的地方糊成一片，" +
                "所以「清楚」被当成「近」的线索。伪彩是线索图，不是深度图。" +
                "三种度量给的是同一件事的三种取法，换个度量看看结论稳不稳，比盯着一张图下判断靠谱。" +
                "前景有细密纹理（草、树叶、布料）时也会很亮，那不代表它近；大面积天空、白墙会因为没细节而变蓝，" +
                "那不代表它远。想确认的话，把「层次差」当门槛：低于 6% 就说明这张图本来就没什么层次可言。",
            ),
          ),
        ],
        dispose() {
          offLoad();
          offSelect();
        },
      };
    },
  };
}
