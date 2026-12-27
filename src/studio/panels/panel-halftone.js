// 半调网点：把照片印成报纸那种满是圆点的画面。
// 和「抖动减色」不同 —— 抖动是在像素级挑黑白，看不出结构；
// 这里是真按角度旋转的网点，放大能看见一团团墨。

import { el } from "../../ui/dom.js";
import { DEFAULT, MIN_CELL, MAX_CELL, SHAPES, ANGLES, isIdentity, normalize } from "../../core/halftone.js";
import { field, group, seg, chips, slider, formatSeg, primaryBtn, ghostBtn, statRow, hint } from "../controls.js";

const PRESETS = [
  { key: "news", label: "报纸", cell: 6, angle: 45, shape: "dot", color: false, contrast: 1.15 },
  { key: "coarse", label: "粗网点", cell: 14, angle: 15, shape: "dot", color: false, contrast: 1 },
  { key: "line", label: "线条版", cell: 8, angle: 30, shape: "line", color: false, contrast: 1.1 },
  { key: "comic", label: "彩色叠印", cell: 7, angle: 15, shape: "dot", color: true, contrast: 1.2 },
];

const fmtCell = (v) => (v < MIN_CELL ? "不套网点" : `点距 ${v}px`);
const fmtContrast = (v) => (v === 100 ? "不调" : `${v}%`);

export function halftonePanel(ws) {
  return {
    title: "半调网点",
    desc: "把画面印成报纸那种满是网点的样子：点距、网角、形状都能调，还能做青品黄三版彩色叠印。放大看得见墨点，缩小就是一张印刷品。",
    build() {
      const opts = { format: "jpeg", quality: 0.92 };
      const info = el("div.stats");

      const cell = slider({
        min: 0, max: MAX_CELL, value: 0, format: fmtCell,
        onInput: (v) => { ws.halftone.cell = v; ws.render(); syncPresets(); syncInfo(); },
      });
      const angle = slider({
        min: 0, max: 165, step: 15, value: DEFAULT.angle, format: (v) => `${v}°`,
        onInput: (v) => { ws.halftone.angle = v; ws.render(); syncPresets(); syncInfo(); },
      });
      const contrast = slider({
        min: 50, max: 200, value: 100, format: fmtContrast,
        onInput: (v) => { ws.halftone.contrast = v / 100; ws.render(); syncPresets(); syncInfo(); },
      });

      const shapeBox = chips(SHAPES, DEFAULT.shape, (key) => {
        ws.halftone.shape = key;
        ws.render();
        syncPresets();
        syncInfo();
      });

      const angleBox = chips(ANGLES.map(([v, l]) => [String(v), l]), String(DEFAULT.angle), (key) => {
        ws.halftone.angle = Number(key);
        syncSliders();
        ws.render();
        syncPresets();
        syncInfo();
      });

      const presetBox = chips(PRESETS.map((p) => [p.key, p.label]), null, (key) => {
        const p = PRESETS.find((x) => x.key === key);
        if (!p) return;
        Object.assign(ws.halftone, {
          cell: p.cell, angle: p.angle, shape: p.shape, color: p.color, contrast: p.contrast,
        });
        syncSliders();
        ws.render();
        syncPresets();
        syncInfo();
      });

      // 彩色叠印时网角是相对偏移，用户不该逐版去调
      const colorSeg = seg([["mono", "单色"], ["color", "彩色叠印"]], "mono", (v) => {
        ws.halftone.color = v === "color";
        syncSliders();
        ws.render();
        syncPresets();
        syncInfo();
      });
      const colorField = field("印版", colorSeg);
      const angleField = field("网角", angleBox, angle.input, angle.out);

      function syncSliders() {
        const h = normalize(ws.halftone);
        cell.set(h.cell);
        angle.set(Math.round(h.angle));
        contrast.set(Math.round(h.contrast * 100));
        shapeBox.set(h.shape);
        angleBox.set(String(Math.round(h.angle / 15) * 15));
        colorSeg.set(h.color ? "color" : "mono");
        // 彩色三版的网角是相对偏移，用户不该逐版去调
        angleField.hidden = h.color;
      }

      function syncPresets() {
        const h = normalize(ws.halftone);
        const hit = PRESETS.find(
          (p) => p.cell === h.cell && p.angle === Math.round(h.angle) && p.shape === h.shape
            && p.color === h.color && Math.abs(p.contrast - h.contrast) < 0.005,
        );
        presetBox.set(hit ? hit.key : null);
      }

      const q = slider({ min: 30, max: 95, value: 92, format: (v) => `${v}%`, onInput: (v) => { opts.quality = v / 100; } });
      const qualityField = field("质量", q.input, q.out);
      const fmtSeg = formatSeg(["jpeg", "png", "webp"], opts.format, (f) => {
        opts.format = f;
        qualityField.hidden = f === "png";
      });
      qualityField.hidden = opts.format === "png";

      function syncInfo() {
        if (!ws.doc) { info.replaceChildren(statRow("提示", "先选一张图片")); return; }
        const h = normalize(ws.halftone);
        // 一行大约印多少个点：短边 ÷ 点距
        const cols = h.cell ? Math.max(1, Math.round(Math.min(ws.doc.width, ws.doc.height) / h.cell)) : 0;
        info.replaceChildren(
          statRow("状态", isIdentity(h) ? "未套网点" : fmtCell(h.cell)),
          statRow("网角", h.color ? `${Math.round(h.angle)}° 起，三版各差 15–30°` : `${Math.round(h.angle)}°`),
          statRow("印版", h.color ? "青 / 品 / 黄 三版叠印" : "单版黑墨"),
          statRow("短边网点数", h.cell ? `约 ${cols} 个` : "—"),
        );
      }

      const resetBtn = ghostBtn("不套网点", () => {
        Object.assign(ws.halftone, DEFAULT);
        syncSliders();
        ws.render();
        syncPresets();
        syncInfo();
      });

      const exportBtn = primaryBtn("套网点导出", () => {
        if (!ws.doc) return;
        if (isIdentity(ws.halftone)) {
          ws.toast("点距是 0，跟直接导出没区别", { type: "error", ttl: 4000 });
          return;
        }
        ws.export({ format: opts.format, quality: opts.quality, suffix: "halftone" });
      });

      const onLoad = () => { syncSliders(); syncInfo(); syncPresets(); };
      const offLoad = ws.on("load", onLoad);
      const offSelect = ws.on("select", onLoad);
      // 撤销会把状态对象换掉，滑杆得重新读一次
      const offHist = ws.on("history", onLoad);

      onLoad();

      return {
        nodes: [
          group("预设", presetBox, resetBtn),
          group("网点",
            field("点距", cell.input, cell.out),
            shapeBox,
            angleField,
            colorField,
          ),
          group("层次",
            field("对比", contrast.input, contrast.out),
            hint("上墨之前先把灰阶拉一下。报纸印刷的墨会洇，对比压平了整张灰扑扑，拉到 120% 左右最像。"),
          ),
          group("输出格式", fmtSeg, qualityField),
          group("结果", info,
            hint("网点排在抖动减色之后：抖动决定这一格该几级灰，网点决定这级灰印成多大一团墨。反过来先网点就已经是纯黑白，再抖动没有层次可分。"),
            hint("点距越大网点越粗，看得清结构；点距小到 2–3px 就是一层细网纹。想看印刷结构就往 8px 以上调。"),
            exportBtn),
        ],
        dispose() {
          offLoad();
          offSelect();
          offHist();
        },
      };
    },
  };
}
