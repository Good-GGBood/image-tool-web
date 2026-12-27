// 留色：整幅压成黑白，只把某一段色相留在彩色里。

import { el } from "../../ui/dom.js";
import { DEFAULT, PRESETS, MAX_RANGE, MAX_SOFTNESS, normalize, isIdentity, presetOf, keepWeight } from "../../core/colorpop.js";
import { hslToRgb } from "../../core/hue.js";
import { field, group, chips, slider, formatSeg, primaryBtn, ghostBtn, statRow, hint } from "../controls.js";

const FORMATS = ["jpeg", "png", "webp"];
const BAND_W = 256;
const BAND_H = 30;

/** 把 0–360 的色相铺成一条带子，压暗被抽掉的部分 —— 一眼看出"留着的是哪一段" */
function paintBand(canvas, o) {
  const ctx = canvas.getContext("2d");
  const img = ctx.createImageData(BAND_W, BAND_H);
  const d = img.data;
  for (let x = 0; x < BAND_W; x++) {
    const hue = (x / (BAND_W - 1)) * 360;
    const w = keepWeight(hue, o);
    // 留着的按满饱和画，抽掉的压成灰并按权重提回来一点，边界是渐变还是硬切一眼可见
    const gray = 128;
    for (let y = 0; y < BAND_H; y++) {
      const i = (y * BAND_W + x) * 4;
      const [r, g, b] = hslToRgb(hue, 0.85, 0.55);
      d[i] = gray + (r - gray) * w;
      d[i + 1] = gray + (g - gray) * w;
      d[i + 2] = gray + (b - gray) * w;
      d[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  // 目标色相上画一根白线，标出"正在留的是哪个方向"
  const cx = (o.hue / 360) * (BAND_W - 1);
  ctx.fillStyle = "rgba(255,255,255,0.9)";
  ctx.fillRect(cx - 1, 0, 2, BAND_H);
}

export function colorPopPanel(ws) {
  return {
    title: "留色",
    desc: "整幅转黑白，只把某一段色相留在彩色里：红花绿叶的片子不用画一笔，红花自己留着、叶子自己变灰。",
    build() {
      const opts = { format: "jpeg", quality: 0.92 };
      let cp = ws.colorpop;
      const info = el("div.stats");
      const band = el("canvas.band-pic");
      band.width = BAND_W;
      band.height = BAND_H;

      const hue = slider({
        min: 0, max: 355, step: 5, value: cp.hue, format: (v) => `${v}°`,
        onInput: (v) => { cp.hue = v; apply(); },
      });
      const range = slider({
        min: 0, max: MAX_RANGE, value: cp.range, format: (v) => `±${v}°`,
        onInput: (v) => { cp.range = v; apply(); },
      });
      const softness = slider({
        min: 0, max: MAX_SOFTNESS, value: cp.softness, format: (v) => (v === 0 ? "硬切" : `${v}°`),
        onInput: (v) => { cp.softness = v; apply(); },
      });
      const strength = slider({
        min: 0, max: 100, step: 5, value: cp.strength, format: (v) => `${v}%`,
        onInput: (v) => { cp.strength = v; apply(); },
      });
      const boost = slider({
        min: 0, max: 100, step: 5, value: cp.boost, format: (v) => (v === 0 ? "不加艳" : `+${v}%`),
        onInput: (v) => { cp.boost = v; apply(); },
      });

      const presetBox = chips(
        PRESETS.map((p) => [p.key, p.label]),
        "none",
        (key) => {
          Object.assign(cp, presetOf(key));
          apply();
        },
      );

      const quality = slider({
        min: 60, max: 95, value: Math.round(opts.quality * 100), format: (v) => `${v}%`,
        onInput: (v) => { opts.quality = v / 100; },
      });
      const qualityField = field("质量", quality.input, quality.out);
      const fmtSeg = formatSeg(FORMATS, opts.format, (f) => {
        opts.format = f;
        qualityField.hidden = f === "png";
      });
      qualityField.hidden = opts.format === "png";

      function syncInfo() {
        if (!ws.doc) {
          info.replaceChildren(statRow("提示", "先选一张图片"));
          return;
        }
        const o = normalize(cp);
        info.replaceChildren(
          statRow("留着", isIdentity(o) ? "—" : `${o.hue}° 附近 ±${o.range}°`),
          statRow("其余", isIdentity(o) ? "全部保留" : "一律拉灰"),
          statRow("过渡", o.softness === 0 ? "硬切（边缘可能出锯齿）" : `${o.softness}° 渐变`),
          statRow("输出尺寸", `${ws.preview.out.width} × ${ws.preview.out.height}`),
        );
      }

      function repaint() {
        paintBand(band, normalize(cp));
      }

      function syncSliders() {
        const o = normalize(cp);
        hue.set(o.hue);
        range.set(o.range);
        softness.set(o.softness);
        strength.set(o.strength);
        boost.set(o.boost);
      }

      function syncPresets() {
        const o = normalize(cp);
        const hit = PRESETS.find(
          (p) =>
            p.hue === o.hue &&
            p.range === o.range &&
            p.softness === o.softness &&
            p.strength === o.strength &&
            p.boost === o.boost,
        );
        presetBox.set(hit ? hit.key : "");
      }

      function apply() {
        syncSliders();
        repaint();
        ws.render();
        syncPresets();
        syncInfo();
      }

      const exportBtn = primaryBtn("按这个色导出", async () => {
        if (!ws.doc) return;
        if (isIdentity(cp)) {
          ws.toast("强度和加艳都是 0，跟直接导出没区别", { type: "error", ttl: 4000 });
          return;
        }
        exportBtn.disabled = true;
        try {
          await ws.export({ ...opts, suffix: "colorpop" });
        } finally {
          exportBtn.disabled = false;
        }
      });

      const resetBtn = ghostBtn("全部保留", () => {
        Object.assign(cp, { ...DEFAULT });
        presetBox.set("none");
        syncSliders();
        repaint();
        ws.render();
        syncPresets();
        syncInfo();
      });

      const onImage = () => {
        cp = ws.colorpop;
        syncSliders();
        syncPresets();
        repaint();
        syncInfo();
      };
      const off1 = ws.on("load", onImage);
      const off2 = ws.on("select", onImage);
      const off3 = ws.on("history", onImage);
      onImage();

      return {
        nodes: [
          group("色带", band, hint("白线指着要留的色相，亮的部分留着，灰的部分会被抽掉。")),
          group(
            "预设",
            presetBox,
            hint("「只留肤色」是给肖像用的：人脸的色相集中在 20°–35°，红色唇与腮红会一起留下。"),
          ),
          group(
            "留哪一段",
            field("中心色相", hue.input, hue.out),
            field("范围", range.input, range.out),
            field("过渡", softness.input, softness.out),
            hint("范围是两侧各展开多少度。过渡是边界上从「全留」到「全灰」的渐变宽度，设成硬切会在渐变背景上出锯齿。"),
          ),
          group(
            "强度",
            field("抽掉多少", strength.input, strength.out),
            field("留下部分加艳", boost.input, boost.out),
            hint("加艳以亮度为轴等比拉开三个通道，所以颜色更浓但明暗不变。"),
          ),
          group("输出格式", fmtSeg, qualityField),
          group("结果", info),
          group(
            "带走",
            exportBtn,
            resetBtn,
            hint("留色按色相判，不认「这是花还是叶子」：同色的东西会一起留下，想只留其中一朵得配局部蒙版。"),
          ),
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
