// 水波纹：把画面当成水面，让像素沿半径或竖直方向正弦摆动。
// 走通用预览 —— 它改的是像素位置，不需要自绘画布。

import { el } from "../../ui/dom.js";
import {
  DEFAULT,
  MAX_AMP,
  MAX_FREQ,
  MIN_FREQ,
  MODES,
  PRESETS,
  isIdentity,
  normalize,
  presetOf,
  shiftOf,
} from "../../core/ripple.js";
import { field, group, chips, seg, slider, formatSeg, primaryBtn, ghostBtn, statRow, hint } from "../controls.js";

const fmtAmp = (v) => (v === 0 ? "不动" : `${v}%`);
const fmtFreq = (v) => `${v} 圈`;
const fmtPhase = (v) => `${v}°`;
const fmtFalloff = (v) => (v === 0 ? "不衰减" : v <= 1 ? "轻微" : v <= 3 ? "正常" : "很快");

/** 预设键 + 「不动」：不动其实是 DEFAULT，单独摆一个按钮比藏进预设列表更好找。 */
const ALL = [["none", "不动"], ...PRESETS.map((p) => [p.key, p.label])];

export function ripplePanel(ws) {
  return {
    title: "水波纹",
    desc: "把画面当成水面，让像素沿半径或竖直方向正弦摆动。隔水看东西、远处热浪都用它。",
    build() {
      const opts = { format: "jpeg", quality: 0.92 };
      const pic = el("canvas.schem-pic", { width: 248, height: 88 });
      const info = el("div.stats");

      const amp = slider({
        min: 0, max: MAX_AMP, value: DEFAULT.amp, format: fmtAmp,
        onInput: (v) => { ws.ripple.amp = v; apply(); },
      });
      const freq = slider({
        min: MIN_FREQ, max: MAX_FREQ, value: DEFAULT.freq, format: fmtFreq,
        onInput: (v) => { ws.ripple.freq = v; apply(); },
      });
      const phase = slider({
        min: 0, max: 350, step: 10, value: DEFAULT.phase, format: fmtPhase,
        onInput: (v) => { ws.ripple.phase = v; apply(); },
      });
      const falloff = slider({
        min: 0, max: 8, step: 0.5, value: DEFAULT.falloff, format: fmtFalloff,
        onInput: (v) => { ws.ripple.falloff = v; apply(); },
      });

      const modeBox = seg(MODES, DEFAULT.mode, (v) => {
        ws.ripple.mode = v;
        apply();
      });

      const presetBox = chips(ALL, "none", (key) => {
        if (key === "none") Object.assign(ws.ripple, DEFAULT);
        else Object.assign(ws.ripple, presetOf(key));
        apply();
      });

      const quality = slider({
        min: 30, max: 95, value: 92, format: (v) => `${v}%`,
        onInput: (v) => { opts.quality = v / 100; },
      });
      const qualityField = field("质量", quality.input, quality.out);
      const formatBox = formatSeg(["jpeg", "png", "webp"], "jpeg", (f) => {
        opts.format = f;
        qualityField.hidden = f === "png";
      });

      const exportBtn = primaryBtn("带波纹导出", async () => {
        if (isIdentity(ws.ripple)) {
          ws.toast("波纹强度是 0，跟直接导出没区别");
          return;
        }
        await ws.export({ format: opts.format, quality: opts.quality, suffix: "ripple" });
      });

      const resetBtn = ghostBtn("不动", () => {
        Object.assign(ws.ripple, DEFAULT);
        apply();
      });

      function apply() {
        syncSliders();
        ws.render();
        syncPresets();
        syncInfo();
        paint();
      }

      function syncSliders() {
        const o = normalize(ws.ripple);
        amp.set(o.amp);
        freq.set(o.freq);
        phase.set(o.phase);
        falloff.set(o.falloff);
        modeBox.set(o.mode);
      }

      function syncPresets() {
        const o = normalize(ws.ripple);
        const keys = ["amp", "freq", "phase", "falloff", "mode"];
        const hit = PRESETS.find((p) => {
          const n = normalize(p);
          return keys.every((k) => n[k] === o[k]);
        });
        presetBox.set(isIdentity(o) ? "none" : hit ? hit.key : null);
      }

      function syncInfo() {
        const o = normalize(ws.ripple);
        const doc = ws.doc;
        const shift = doc ? shiftOf(o, doc.width, doc.height) : 0;
        info.replaceChildren(
          statRow("状态", isIdentity(o) ? "未改动" : `${o.mode === "wave" ? "横波" : "涟漪"} ${o.amp}%`),
          statRow("最多挪动", isIdentity(o) ? "—" : `约 ${shift.toFixed(1)} 像素`),
          statRow("圈数", `${o.freq} 圈 / 幅`),
          statRow("原图", doc ? `${doc.width} × ${doc.height}` : "还没有图"),
        );
      }

      /** 示意曲线：把一条取样线上的位移画出来，圈数/相位/衰减才有东西可对。 */
      function paint() {
        const ctx = pic.getContext("2d");
        const w = pic.width;
        const h = pic.height;
        const o = normalize(ws.ripple);
        ctx.clearRect(0, 0, w, h);
        ctx.fillStyle = "#141822";
        ctx.fillRect(0, 0, w, h);
        const mid = h / 2;
        ctx.strokeStyle = "#2a3346";
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(0, mid);
        ctx.lineTo(w, mid);
        ctx.stroke();

        if (o.amp === 0) {
          ctx.fillStyle = "#5b6478";
          ctx.font = "12px system-ui, sans-serif";
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          ctx.fillText("强度是 0，画面不动", w / 2, mid);
          return;
        }

        const ampPx = (o.amp / MAX_AMP) * (mid - 10);
        const tau = Math.PI * 2;
        const ph = (o.phase / 360) * tau;
        ctx.strokeStyle = "#8fb6ff";
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        for (let x = 0; x < w; x++) {
          const t = x / (w - 1);
          let v;
          if (o.mode === "wave") {
            v = ampPx * Math.sin(tau * o.freq * t + ph);
          } else {
            // 涟漪：横轴当半径 0→1，看得见远端被 falloff 压下去的样子
            const env = 1 / (1 + o.falloff * t);
            v = ampPx * Math.sin(tau * o.freq * t - ph) * env;
          }
          const y = mid - v;
          if (x === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.stroke();

        ctx.fillStyle = "#5b6478";
        ctx.font = "10px system-ui, sans-serif";
        ctx.textAlign = "left";
        ctx.textBaseline = "top";
        ctx.fillText(o.mode === "wave" ? "横轴 = 画面宽度" : "横轴 = 离圆心的距离", 6, 6);
      }

      const nodes = [
        group("波形", pic),
        group("方向", modeBox),
        group("预设", presetBox),
        group(
          "幅度",
          field("强度", amp.input, amp.out),
          field("圈数", freq.input, freq.out),
          field("相位", phase.input, phase.out),
          field("远处衰减", falloff.input, falloff.out),
          hint("位移按短边换算，横图竖图摆幅一样。涟漪模式下越靠边摆得越小 —— 真实的波纹是一圈圈散开的。"),
        ),
        group("输出格式", formatBox, qualityField),
        group("结果", info),
        group(
          "带走",
          exportBtn,
          resetBtn,
          hint("波纹会重采样一遍：细节多的图推太狠会变软，这时候把「锐化」一起开一点补回来。"),
        ),
      ];

      function onFs() {
        syncSliders();
        syncPresets();
        syncInfo();
        paint();
      }

      syncSliders();
      syncPresets();
      syncInfo();
      paint();
      const offLoad = ws.on("load", onFs);
      const offSelect = ws.on("select", onFs);
      const offHistory = ws.on("history", onFs);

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
