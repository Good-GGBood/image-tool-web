// 纹理叠加：给画面压一层承印物的质感。
// 走通用预览 —— 改的是像素值不是位置，自绘画布没有额外信息可给，
// 但给一张「纹理本身长什么样」的小样是有用的：参数摸黑滑很难知道自己在选什么纸。

import { el } from "../../ui/dom.js";
import {
  BLENDS,
  DEFAULT,
  KINDS,
  MAX_SCALE,
  MAX_STRENGTH,
  MIN_SCALE,
  PRESETS,
  deviationAt,
  isIdentity,
  normalize,
  presetOf,
} from "../../core/texture.js";
import { field, group, chips, seg, slider, formatSeg, primaryBtn, ghostBtn, statRow, hint } from "../controls.js";

const SW = 248;
const SH = 88;
const TILE = 40; // 小样用固定格距，不受 scale 影响：看的是纹理形状，不是尺寸

const fmtStrength = (v) => (v === 0 ? "不压" : `${v}%`);
const fmtScale = (v) => `${v.toFixed(1)} 倍`;
const fmtSeed = (v) => `第 ${v} 张`;

const ALL = [["none", "不压"], ...PRESETS.filter((p) => p.kind !== "none").map((p) => [p.key, p.label])];

export function texturePanel(ws) {
  return {
    title: "纹理叠加",
    desc: "给画面压一层纸纹、画布、磨砂或划痕。纹理是按坐标算出来的，同一组参数永远得到同一张图。",
    build() {
      const opts = { format: "jpeg", quality: 0.92 };
      const pic = el("canvas.schem-pic", { width: SW, height: SH });
      const info = el("div.stats");

      const strength = slider({
        min: 0, max: MAX_STRENGTH, value: DEFAULT.strength, format: fmtStrength,
        onInput: (v) => { ws.texture.strength = v; apply(); },
      });
      const scale = slider({
        min: MIN_SCALE, max: MAX_SCALE, step: 0.1, value: DEFAULT.scale, format: fmtScale,
        onInput: (v) => { ws.texture.scale = v; apply(); },
      });
      const seed = slider({
        min: 1, max: 99, value: DEFAULT.seed, format: fmtSeed,
        onInput: (v) => { ws.texture.seed = v; apply(); },
      });

      const kindBox = seg(KINDS, DEFAULT.kind, (v) => {
        ws.texture.kind = v;
        apply();
      });
      const blendBox = seg(BLENDS, DEFAULT.blend, (v) => {
        ws.texture.blend = v;
        apply();
      });

      const presetBox = chips(ALL, "none", (key) => {
        if (key === "none") Object.assign(ws.texture, DEFAULT);
        else Object.assign(ws.texture, presetOf(key));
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

      const exportBtn = primaryBtn("带纹理导出", async () => {
        if (isIdentity(ws.texture)) {
          ws.toast("没选纹理或者强度是 0，跟直接导出没区别");
          return;
        }
        await ws.export({ format: opts.format, quality: opts.quality, suffix: "texture" });
      });

      const resetBtn = ghostBtn("不压", () => {
        Object.assign(ws.texture, DEFAULT);
        kindBox.set("none");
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
        const o = normalize(ws.texture);
        strength.set(o.strength);
        scale.set(o.scale);
        seed.set(o.seed);
        kindBox.set(o.kind);
        blendBox.set(o.blend);
      }

      function syncPresets() {
        const o = normalize(ws.texture);
        const keys = ["kind", "strength", "scale", "blend"];
        const hit = PRESETS.find((p) => {
          const n = normalize(p);
          return keys.every((k) => n[k] === o[k]);
        });
        presetBox.set(isIdentity(o) ? "none" : hit ? hit.key : "");
      }

      function syncInfo() {
        const o = normalize(ws.texture);
        const doc = ws.doc;
        const kindLabel = KINDS.find(([k]) => k === o.kind)?.[1] ?? "不压";
        const blendLabel = BLENDS.find(([k]) => k === o.blend)?.[1] ?? "—";
        info.replaceChildren(
          statRow("状态", isIdentity(o) ? "未改动" : `${kindLabel} ${o.strength}%`),
          statRow("叠法", isIdentity(o) ? "—" : blendLabel),
          statRow("纹理粗细", isIdentity(o) ? "—" : `${o.scale.toFixed(1)} 倍（${Math.round(TILE * o.scale)} 像素一格）`),
          statRow("原图", doc ? `${doc.width} × ${doc.height}` : "还没有图"),
        );
      }

      /** 小样：只画纹理本身的偏离量，0.5 灰是不压。 */
      function paint() {
        const ctx = pic.getContext("2d");
        const o = normalize(ws.texture);
        const img = ctx.createImageData(SW, SH);
        const d = img.data;
        if (o.kind === "none") {
          for (let i = 0; i < d.length; i += 4) {
            d[i] = 20;
            d[i + 1] = 24;
            d[i + 2] = 34;
            d[i + 3] = 255;
          }
          ctx.putImageData(img, 0, 0);
          ctx.fillStyle = "#5b6478";
          ctx.font = "12px system-ui, sans-serif";
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          ctx.fillText("还没选纹理", SW / 2, SH / 2);
          return;
        }
        for (let y = 0; y < SH; y += 1) {
          for (let x = 0; x < SW; x += 1) {
            const dev = deviationAt(o.kind, x / o.scale, y / o.scale, 1, o.seed);
            const v = Math.round(128 + dev * 110);
            const i = (y * SW + x) * 4;
            d[i] = v;
            d[i + 1] = v;
            d[i + 2] = v;
            d[i + 3] = 255;
          }
        }
        ctx.putImageData(img, 0, 0);
        ctx.fillStyle = "rgba(255,255,255,0.55)";
        ctx.font = "10px system-ui, sans-serif";
        ctx.textAlign = "left";
        ctx.textBaseline = "top";
        ctx.fillText("纹理本身：中间灰 = 不压", 6, 6);
      }

      const nodes = [
        group("纹理小样", pic),
        group("类型", kindBox),
        group("预设", presetBox),
        group(
          "强度",
          field("压多深", strength.input, strength.out),
          field("粗细", scale.input, scale.out),
          field("换一张", seed.input, seed.out),
          hint("强度是混着压的：一半强度只压一半。叠法决定方向 —— 纸张这类只能压暗的用正片叠底，画布这种有凸有凹的用叠加。"),
        ),
        group("叠法", blendBox),
        group("输出格式", formatBox, qualityField),
        group("结果", info),
        group(
          "带走",
          exportBtn,
          resetBtn,
          hint("纹理是按坐标算的，导出多少分辨率都一致；换「换一张」滑杆可以挑不同的一页纸。"),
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
