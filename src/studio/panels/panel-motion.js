// 动感模糊：沿一个方向把像素拉开，像快门期间相机平移、或者被摄体横穿画面。
// 和「径向模糊」不同 —— 径向是绕一个点发散/旋转，这里是全图同向的平行直线。

import { el } from "../../ui/dom.js";
import { DEFAULT, MODES, MAX_LENGTH, MIN_SAMPLES, MAX_SAMPLES, normalize, isIdentity, smearPixels } from "../../core/motion.js";
import { outputSize } from "../../core/transform.js";
import { field, group, seg, chips, slider, formatSeg, primaryBtn, ghostBtn, statRow, hint } from "../controls.js";

const PRESETS = [
  { key: "pan", label: "跟拍", angle: 0, length: 45, mode: "both", samples: 15 },
  { key: "streak", label: "拖影", angle: 0, length: 60, mode: "tail", samples: 21 },
  { key: "fast", label: "高速", angle: 20, length: 80, mode: "tail", samples: 21 },
  { key: "soft", label: "轻推", angle: 90, length: 22, mode: "both", samples: 9 },
];

const fmtLength = (v) => (v === 0 ? "不拖" : `${v}%`);
const fmtMode = (m) => (m === "tail" ? "只往一侧拖成尾巴" : "两头对称拉开");

export function motionPanel(ws) {
  return {
    title: "动感模糊",
    desc: "顺着一个方向把画面拉开：跟拍是两头匀开，拖影只往一侧拉出尾巴。角度就是「朝哪边拖」，斜着拉像被摄体横穿画面。",
    build() {
      const opts = { format: "jpeg", quality: 0.92 };
      const info = el("div.stats");

      const angle = slider({
        min: 0, max: 330, step: 15, value: DEFAULT.angle, format: (v) => `${v}°`,
        onInput: (v) => { ws.motion.angle = v; ws.render(); syncPresets(); syncInfo(); },
      });
      const length = slider({
        min: 0, max: MAX_LENGTH, value: 0, format: fmtLength,
        onInput: (v) => { ws.motion.length = v; ws.render(); syncPresets(); syncInfo(); },
      });
      const samples = slider({
        min: MIN_SAMPLES, max: MAX_SAMPLES, value: DEFAULT.samples, format: (v) => `${v} 个采样`,
        onInput: (v) => { ws.motion.samples = v; ws.render(); syncPresets(); syncInfo(); },
      });

      const modeSeg = seg(
        MODES.map((m) => [m.key, m.label]),
        DEFAULT.mode,
        (key) => { ws.motion.mode = key; ws.render(); syncPresets(); syncInfo(); },
      );

      const presetBox = chips(
        PRESETS.map((p) => [p.key, p.label]),
        null,
        (key) => {
          const p = PRESETS.find((it) => it.key === key);
          if (!p) return;
          Object.assign(ws.motion, { angle: p.angle, length: p.length, mode: p.mode, samples: p.samples });
          ws.commit();
          syncSliders();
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

      const exportBtn = primaryBtn("带模糊导出", async () => {
        if (isIdentity(ws.motion)) {
          ws.toast("模糊长度是 0，跟直接导出没区别");
          return;
        }
        await ws.export({ format: opts.format, quality: opts.quality, suffix: "motion" });
      });

      const resetBtn = ghostBtn("不拖", () => {
        Object.assign(ws.motion, DEFAULT);
        ws.commit();
        syncSliders();
        syncPresets();
        syncInfo();
      });

      function syncSliders() {
        const m = normalize(ws.motion);
        angle.set(m.angle);
        length.set(m.length);
        samples.set(m.samples);
        modeSeg.set(m.mode);
      }

      function syncPresets() {
        const m = normalize(ws.motion);
        const hit = PRESETS.find((p) => p.angle === m.angle && p.length === m.length && p.mode === m.mode);
        presetBox.set(hit ? hit.key : null);
      }

      function syncInfo() {
        const m = normalize(ws.motion);
        const doc = ws.doc;
        // ws.state 在没载图时是 null，先判 doc 再碰它，否则 outputSize 会读 null.crop
        let px = 0;
        if (doc) {
          const out = outputSize(ws.state);
          px = smearPixels(m, out.width, out.height);
        }
        info.replaceChildren(
          statRow("状态", isIdentity(m) ? "未改动" : m.length ? `拖 ${m.length}%` : "不拖"),
          statRow("方向", `${Math.round(m.angle)}°（${m.mode === "tail" ? "拖影" : "两头拉"}）`),
          statRow("长度", m.length ? `约 ${px.toFixed(1)} 像素（按短边）` : "—"),
          statRow("原图", doc ? `${doc.width} × ${doc.height}` : "还没有图"),
        );
      }

      const nodes = [
        group("预设", presetBox),
        group(
          "轨迹",
          field("角度", angle.input, angle.out),
          field("拉多长", length.input, length.out),
          field("采样", samples.input, samples.out),
          field("方式", modeSeg),
          hint("角度就是「朝哪边拖」：0° 往右、90° 往下、180° 往左。拖影模式下这两个方向是反的，所以 0° 和 180° 会给出相反的尾巴。"),
        ),
        group("输出格式", formatBox, qualityField),
        group("结果", info),
        group("带走", exportBtn, resetBtn, hint("长度按短边的百分比算，同样的数值在长图和方图上拖出来的像素数一样。采样越多越顺滑，也越慢。")),
      ];

      function onLoad() {
        syncSliders();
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
