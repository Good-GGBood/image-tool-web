// 阴影高光：把挤在暗部与亮部里的层次救回来，中间调几乎不动。
//
// 这个面板的重点是「让人看见中间调没被牵连」—— 所以小样直接左右对照：
// 左半原样、右半处理后，中间一列白线分开。整幅对比度变了没变，一眼就能判断。

import { el } from "../../ui/dom.js";
import { makeCanvas, ctx2d } from "../../core/encode.js";
import {
  DEFAULT,
  MIN_RADIUS,
  MAX_RADIUS,
  PRESETS,
  isIdentity,
  normalize,
  presetOf,
  shadowHighlight,
} from "../../core/shadowhighlight.js";
import { field, group, primaryBtn, ghostBtn, statRow, hint, chips, formatSeg, slider } from "../controls.js";

const SAMPLE = 236;
const SAMPLE_H = 132;
const HALF = SAMPLE >> 1;
const DEMO = { shadows: 62, highlights: 0, range: 55, radius: 20 };

/** 小样底图：一半是压进暗部的窗、一半是过曝的天空，中间一条中间调做对照。 */
function paintBase(ctx, w, h) {
  const sky = ctx.createLinearGradient(0, 0, 0, h);
  sky.addColorStop(0, "#f4f7ff");
  sky.addColorStop(0.42, "#9fb4d6");
  sky.addColorStop(1, "#2b3446");
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, w, h);

  // 左侧：一整片压在暗部的墙，里面有扇更暗的窗
  ctx.fillStyle = "#232a35";
  ctx.fillRect(0, 0, w * 0.44, h);
  ctx.fillStyle = "#161b23";
  ctx.fillRect(w * 0.07, h * 0.24, w * 0.13, h * 0.34);
  ctx.fillRect(w * 0.25, h * 0.24, w * 0.13, h * 0.34);

  // 右侧：过曝的天空 + 亮到发白的云
  ctx.fillStyle = "#fdfdfb";
  ctx.beginPath();
  ctx.ellipse(w * 0.76, h * 0.3, w * 0.19, h * 0.15, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#eef2f6";
  ctx.beginPath();
  ctx.ellipse(w * 0.65, h * 0.46, w * 0.14, h * 0.1, 0, 0, Math.PI * 2);
  ctx.fill();

  // 中间调：一条中等灰的路
  ctx.fillStyle = "#7d8492";
  ctx.fillRect(w * 0.4, h * 0.6, w * 0.24, h * 0.4);
}

/** 左边原样、右边处理后的对照小样。 */
function paintSample(canvas, opts) {
  const ctx = ctx2d(canvas);
  ctx.fillStyle = "#0e1118";
  ctx.fillRect(0, 0, SAMPLE, SAMPLE_H);
  paintBase(ctx, SAMPLE, SAMPLE_H);
  if (isIdentity(opts)) return;

  const full = ctx.getImageData(0, 0, SAMPLE, SAMPLE_H);
  const right = new Uint8ClampedArray(HALF * SAMPLE_H * 4);
  for (let y = 0; y < SAMPLE_H; y++) {
    for (let x = 0; x < HALF; x++) {
      const src = (y * SAMPLE + x + HALF) * 4;
      const dst = (y * HALF + x) * 4;
      right[dst] = full.data[src];
      right[dst + 1] = full.data[src + 1];
      right[dst + 2] = full.data[src + 2];
      right[dst + 3] = full.data[src + 3];
    }
  }
  shadowHighlight(right, HALF, SAMPLE_H, opts);
  for (let y = 0; y < SAMPLE_H; y++) {
    for (let x = 0; x < HALF; x++) {
      const dst = (y * SAMPLE + x + HALF) * 4;
      const src = (y * HALF + x) * 4;
      full.data[dst] = right[src];
      full.data[dst + 1] = right[src + 1];
      full.data[dst + 2] = right[src + 2];
      full.data[dst + 3] = right[src + 3];
    }
  }
  // 分界线最后画，压在被处理的像素上
  for (let y = 0; y < SAMPLE_H; y++) {
    const p = (y * SAMPLE + HALF) * 4;
    full.data[p] = 250;
    full.data[p + 1] = 250;
    full.data[p + 2] = 250;
  }
  ctx.putImageData(full, 0, 0);
}

export function shadowhlPanel(ws) {
  return {
    title: "阴影高光",
    desc: "把暗部压死、亮部过曝里的层次救回来。掩膜是糊过的亮度，所以噪点不会被一起放大；中间调有保护，不会整幅发灰。",
    build() {
      let sh = ws.shadowhl;

      const head = el("div.px-head");
      const pic = el("canvas.px-pic", { width: SAMPLE, height: SAMPLE_H });
      head.append(pic);
      const stats = el("div.stats");

      const shadowSlider = slider({
        min: 0, max: 100, step: 1, value: sh.shadows,
        format: (v) => (v === 0 ? "不提" : `${v}%`),
        onInput: (v) => { sh.shadows = v; apply(); },
      });
      const highSlider = slider({
        min: 0, max: 100, step: 1, value: sh.highlights,
        format: (v) => (v === 0 ? "不压" : `${v}%`),
        onInput: (v) => { sh.highlights = v; apply(); },
      });
      const rangeSlider = slider({
        min: 0, max: 100, step: 5, value: sh.range,
        format: (v) => (v < 30 ? "只管最极端的" : v > 70 ? "连中间调一起" : `${v}`),
        onInput: (v) => { sh.range = v; apply(); },
      });
      const radiusSlider = slider({
        min: MIN_RADIUS, max: MAX_RADIUS, step: 1, value: sh.radius,
        format: (v) => `${v} 像素`,
        onInput: (v) => { sh.radius = v; apply(); },
      });

      let fmt = "jpeg";
      let quality = 0.92;
      const qualitySlider = slider({
        min: 60, max: 95, step: 1, value: 92,
        format: (v) => `${v}%`,
        onInput: (v) => { quality = v / 100; },
      });
      const qualityField = field("质量", qualitySlider.input, qualitySlider.out);
      const formatBox = formatSeg(["jpeg", "png", "webp"], fmt, (f) => {
        fmt = f;
        qualityField.hidden = f === "png";
      });

      function matchPreset() {
        const o = normalize(sh);
        const hit = PRESETS.find(
          (p) => p.shadows === o.shadows && p.highlights === o.highlights && p.range === o.range && p.radius === o.radius,
        );
        return hit ? hit.key : null;
      }

      const presetBox = chips(PRESETS.map((p) => [p.key, p.label]), matchPreset() ?? "none", (key) => {
        const p = presetOf(key);
        if (!p) return;
        sh.shadows = p.shadows;
        sh.highlights = p.highlights;
        sh.range = p.range;
        sh.radius = p.radius;
        syncSliders();
        apply();
      });

      function syncSliders() {
        shadowSlider.set(sh.shadows);
        highSlider.set(sh.highlights);
        rangeSlider.set(sh.range);
        radiusSlider.set(sh.radius);
      }

      function paint() {
        paintSample(pic, isIdentity(sh) ? DEMO : sh);
      }

      function syncInfo() {
        if (!ws.doc) {
          stats.replaceChildren(statRow("提示", "先选一张图片"));
          return;
        }
        const o = normalize(sh);
        const out = ws.preview?.out ?? { width: 0, height: 0 };
        const mask = o.radius >= 60 ? "很宽的软过渡" : o.radius >= 20 ? "中等过渡" : "窄过渡";
        stats.replaceChildren(
          statRow("状态", isIdentity(sh) ? "未改动" : `提暗 ${o.shadows}% · 压亮 ${o.highlights}%`),
          statRow("掩膜过渡", `${o.radius} 像素（${mask}）`),
          statRow("保护范围", o.range < 30 ? "只碰最暗最亮那一点" : o.range > 70 ? "中间调也会被带一点" : "中间调基本不动"),
          statRow("输出尺寸", `${out.width} × ${out.height}`),
        );
      }

      function apply() {
        ws.shadowhl = { ...sh };
        presetBox.set(matchPreset());
        paint();
        syncInfo();
        ws.render();
      }

      const exportBtn = primaryBtn("按阴影高光导出", async () => {
        if (!ws.doc) return;
        if (isIdentity(sh)) {
          ws.toast("两个强度都是 0，跟直接导出没区别", { type: "error", ttl: 4000 });
          return;
        }
        exportBtn.disabled = true;
        ws.status.show("正在导出…");
        try {
          await ws.export({ format: fmt, quality, suffix: "shadowhl" });
        } catch (err) {
          ws.toast(`导出失败：${err.message}`, { type: "error" });
          ws.status.error("导出失败");
        } finally {
          exportBtn.disabled = false;
        }
      });

      const resetBtn = ghostBtn("恢复原样", () => {
        sh.shadows = DEFAULT.shadows;
        sh.highlights = DEFAULT.highlights;
        sh.range = DEFAULT.range;
        sh.radius = DEFAULT.radius;
        syncSliders();
        apply();
      });

      function onImage() {
        sh = ws.shadowhl;
        syncSliders();
        presetBox.set(matchPreset() ?? "none");
        paint();
        syncInfo();
      }

      const off1 = ws.on("load", onImage);
      const off2 = ws.on("select", onImage);
      const off3 = ws.on("history", () => {
        sh = ws.shadowhl;
        syncSliders();
        presetBox.set(matchPreset() ?? "none");
        paint();
        syncInfo();
      });

      syncSliders();
      paint();
      syncInfo();

      return {
        nodes: [
          group("小样", head,
            hint("左边是原样，右边是处理后的。盯着中间那条路：该是灰的地方几乎不变，说明中间调没被牵连。")),
          group("预设", presetBox),
          group("提暗部",
            field("强度", shadowSlider.input, shadowSlider.out),
            hint("暗部先按幂函数提一道 —— 纯黑锁死在 0，所以黑位不会浮起来把整幅拖成灰。")),
          group("压高光",
            field("强度", highSlider.input, highSlider.out),
            hint("只压亮的那一端，纯白锁死在 255。两边一起拉就是把动态范围往里收，跟调色降对比不是一回事。")),
          group("影响的亮度段",
            field("色调范围", rangeSlider.input, rangeSlider.out),
            hint("越小只管最暗最亮那一小撮，中间调完全不动；越大越像整体提亮/压暗。")),
          group("掩膜过渡",
            field("半径", radiusSlider.input, radiusSlider.out),
            hint("掩膜由糊过的亮度决定，所以过渡带是软的。半径太小会按像素自己的亮度算，暗部噪点会被放大成麻点。")),
          group("输出", formatBox, qualityField),
          group("结果", stats),
          group("带走", exportBtn, resetBtn),
        ],
        dispose() {
          off1();
          off2();
          off3();
        },
      };
    },
  };
}
