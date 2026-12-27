// 转素描：color-dodge 法。把「邻域平均灰度」当分母、本像素灰度当分子，
// 平坦处一比一 → 白纸；比周围暗的像素比值小于 1 → 深色铅笔线。
// 它留下的不是"边"，是"比周围暗的地方"：硬阶梯因为比值恒 ≥ 1，反而一条线都不出。

import { el } from "../../ui/dom.js";
import {
  DEFAULT,
  MIN_RADIUS,
  MAX_RADIUS,
  MIN_DETAIL,
  MAX_DETAIL,
  normalize,
  isIdentity,
} from "../../core/sketch.js";
import {
  field,
  group,
  seg,
  chips,
  slider,
  formatSeg,
  primaryBtn,
  ghostBtn,
  statRow,
  hint,
} from "../controls.js";

const PRESETS = [
  { key: "pencil", label: "铅笔", radius: 3, detail: 1.1, color: false },
  { key: "fine", label: "细线", radius: 1, detail: 1.6, color: false },
  { key: "charcoal", label: "炭笔", radius: 8, detail: 1.9, color: false },
  { key: "colorpen", label: "彩色铅笔", radius: 4, detail: 1.2, color: true },
];

const fmtRadius = (v) => (v < MIN_RADIUS ? "不画" : `线条 ${v}px`);
const fmtDetail = (v) => `${Math.round(v * 100)}%`;

export function sketchPanel(ws) {
  return {
    title: "转素描",
    desc: "把照片画成铅笔稿：平坦的地方留白，比周围暗的地方留下灰线。线条粗细、浓度可调，也能保留原色做彩色铅笔。",
    build() {
      const opts = { format: "jpeg", quality: 0.92 };
      const info = el("div.stats");

      const radius = slider({
        min: 0, max: MAX_RADIUS, value: DEFAULT.radius, format: fmtRadius,
        onInput: (v) => { ws.sketch.radius = v; ws.render(); syncPresets(); syncInfo(); },
      });
      const detail = slider({
        min: MIN_DETAIL * 100, max: MAX_DETAIL * 100, step: 10,
        value: Math.round(DEFAULT.detail * 100), format: fmtDetail,
        onInput: (v) => { ws.sketch.detail = v / 100; ws.render(); syncPresets(); syncInfo(); },
      });
      const strength = slider({
        min: 0, max: 100, step: 5, value: DEFAULT.strength, format: (v) => `${v}%`,
        onInput: (v) => { ws.sketch.strength = v; ws.render(); syncPresets(); syncInfo(); },
      });

      const colorBox = seg(
        [["mono", "灰度"], ["color", "彩色"]],
        DEFAULT.color ? "color" : "mono",
        (v) => {
          ws.sketch.color = v === "color";
          ws.render();
          syncPresets();
          syncInfo();
        },
      );

      const presetBox = chips(
        PRESETS.map((p) => [p.key, p.label]),
        null,
        (key) => {
          const p = PRESETS.find((it) => it.key === key);
          if (!p) return;
          Object.assign(ws.sketch, { radius: p.radius, detail: p.detail, color: p.color });
          syncSliders();
          colorBox.set(p.color ? "color" : "mono");
          ws.render();
          syncPresets();
          syncInfo();
        },
      );

      const quality = slider({
        min: 30, max: 95, value: 92, format: (v) => `${v}%`,
        onInput: (v) => { opts.quality = v / 100; },
      });
      const formatBox = formatSeg(["jpeg", "png", "webp"], "jpeg", (f) => {
        opts.format = f;
        qualityField.hidden = f === "png";
      });
      const qualityField = field("质量", quality.input, quality.out);

      const exportBtn = primaryBtn("转成素描导出", async () => {
        if (isIdentity(ws.sketch)) {
          ws.toast("线条粗细是 0，跟直接导出没区别");
          return;
        }
        await ws.export({ format: opts.format, quality: opts.quality, suffix: "sketch" });
      });

      const resetBtn = ghostBtn("不画", () => {
        Object.assign(ws.sketch, DEFAULT);
        syncSliders();
        colorBox.set("mono");
        ws.render();
        syncPresets();
        syncInfo();
      });

      function syncSliders() {
        const o = normalize(ws.sketch);
        radius.set(o.radius);
        detail.set(Math.round(o.detail * 100));
        strength.set(o.strength);
      }

      function syncPresets() {
        const o = normalize(ws.sketch);
        const hit = PRESETS.find(
          (p) =>
            p.radius === o.radius &&
            Math.abs(p.detail - o.detail) < 0.06 &&
            p.color === o.color,
        );
        presetBox.set(hit ? hit.key : null);
      }

      function syncInfo() {
        const o = normalize(ws.sketch);
        const doc = ws.doc;
        info.replaceChildren(
          statRow(
            "状态",
            isIdentity(o) ? "未改动" : `线条 ${o.radius}px · 浓度 ${Math.round(o.detail * 100)}%`,
          ),
          statRow("样式", o.color ? "彩色铅笔（线保留原色）" : "灰铅笔"),
          statRow("耗时", o.radius >= 6 ? "较慢：粗线要糊更大半径" : o.radius ? "快" : "—"),
          statRow("原图", doc ? `${doc.width} × ${doc.height}` : "还没有图"),
        );
      }

      const nodes = [
        group("预设", presetBox),
        group(
          "线条",
          field("粗细", radius.input, radius.out),
          field("浓度", detail.input, detail.out),
          field("混合", strength.input, strength.out),
          colorBox,
          hint("浓度是「离白多远」再拉一遍，拉高线条更深更黑；混合留低一点像轻轻打底稿。"),
        ),
        group("输出格式", formatBox, qualityField),
        group("结果", info),
        group(
          "带走",
          exportBtn,
          resetBtn,
          hint("它只认「比周围暗」的地方：平坦区和缓变渐变都会被推成白纸，硬边本身不出线 —— 所以人像、布料、树叶这类有细碎明暗的素材效果最好。"),
        ),
      ];

      function onLoad() {
        syncSliders();
        colorBox.set(normalize(ws.sketch).color ? "color" : "mono");
        syncPresets();
        syncInfo();
      }

      syncInfo();
      const offLoad = ws.on("load", onLoad);
      const offSelect = ws.on("select", onLoad);
      const offHistory = ws.on("history", onLoad);

      return {
        nodes,
        dispose() {
          offLoad();
          offSelect();
          offHistory();
        },
      };
    },
  };
}
