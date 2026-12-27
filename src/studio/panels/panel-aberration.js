// 色差：镜头没把红绿蓝对到同一点，画面靠边的地方出现红/青边。
// 正向是「加」上去（模拟老镜头），负向是「抵消」已有的彩边。

import { el } from "../../ui/dom.js";
import {
  DEFAULT,
  MAX_AMOUNT,
  PRESETS,
  normalize,
  isIdentity,
  presetOf,
  ratioOf,
} from "../../core/aberration.js";
import {
  field,
  group,
  chips,
  slider,
  formatSeg,
  primaryBtn,
  ghostBtn,
  statRow,
  hint,
} from "../controls.js";

const fmtAmount = (v) => (v === 0 ? "不偏" : `${v > 0 ? "+" : ""}${v}%`);

export function aberrationPanel(ws) {
  return {
    title: "色差",
    desc: "镜头没把三色对到同一点，画面靠边的地方会出红边或青边。往正调是模拟老镜头，往负调能把已有的紫边压掉。",
    build() {
      const opts = { format: "jpeg", quality: 0.92 };
      const info = el("div.stats");

      const amount = slider({
        min: -MAX_AMOUNT, max: MAX_AMOUNT, value: DEFAULT.amount, format: fmtAmount,
        onInput: (v) => { ws.aberration.amount = v; apply(); },
      });

      const presetBox = chips(
        PRESETS.map((p) => [p.key, p.label]),
        "off",
        (key) => {
          Object.assign(ws.aberration, presetOf(key));
          syncAll();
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

      const exportBtn = primaryBtn("带色差导出", async () => {
        if (isIdentity(ws.aberration)) {
          ws.toast("色差是 0，跟直接导出没区别");
          return;
        }
        await ws.export({ format: opts.format, quality: opts.quality, suffix: "ca" });
      });

      const resetBtn = ghostBtn("不偏", () => {
        Object.assign(ws.aberration, DEFAULT);
        syncAll();
      });

      function apply() {
        syncSliders();
        ws.render();
        syncPresets();
        syncInfo();
      }

      function syncAll() {
        syncSliders();
        ws.render();
        syncPresets();
        syncInfo();
      }

      function syncSliders() {
        amount.set(normalize(ws.aberration).amount);
      }

      function syncPresets() {
        const o = normalize(ws.aberration);
        const hit = PRESETS.find((p) => normalize(p).amount === o.amount);
        presetBox.set(hit ? hit.key : null);
      }

      function syncInfo() {
        const o = normalize(ws.aberration);
        const r = ratioOf(o);
        const doc = ws.doc;
        info.replaceChildren(
          statRow("状态", isIdentity(o) ? "未改动" : o.amount > 0 ? "往外散" : "往回收"),
          statRow("边角错位", isIdentity(o) ? "—" : `约 ${(Math.abs(r) * 100).toFixed(1)}% 半径`),
          statRow("作用", isIdentity(o) ? "—" : "只看红蓝两通道，绿不动"),
          statRow("原图", doc ? `${doc.width} × ${doc.height}` : "还没有图"),
        );
      }

      const nodes = [
        group("预设", presetBox),
        group(
          "强度",
          field("偏差", amount.input, amount.out),
          hint("中间的 0 是「不对色」，往右是加彩边、往左是压彩边。中心不动，越靠边错得越多。"),
        ),
        group(
          "说明",
          hint("这不是加一层颜色，是把红蓝通道按不同倍率从原图重新采样一遍：绿通道一个像素都不用重算。纯色区域看不出变化 —— 没有边可以错位。"),
        ),
        group("输出格式", formatBox, qualityField),
        group("结果", info),
        group("带走", exportBtn, resetBtn),
      ];

      function onFs() {
        syncAll();
      }

      syncInfo();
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
