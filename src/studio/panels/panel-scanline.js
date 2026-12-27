import { chips, field, formatSeg, ghostBtn, group, hint, primaryBtn, seg, slider, statRow } from "../controls.js";
import { el } from "../../ui/dom.js";
import {
  MASKS,
  MAX_PERIOD,
  MIN_PERIOD,
  PRESETS,
  gainOf,
  isIdentity,
  lineTable,
  meanTransmission,
  normalize,
  presetOf,
  scanLines,
} from "../../core/scanline.js";

const SAMPLE = 236;
const SAMPLE_H = 96;

// 小样直接跑核心：底色是一段灰阶，再压几道竖细线 ——
// 扫描线会把竖线咬成一节节，这才看得出是不是像屏幕。
function paintSample(canvas, o) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const img = ctx.createImageData(SAMPLE, SAMPLE_H);
  const d = img.data;
  for (let y = 0; y < SAMPLE_H; y++) {
    for (let x = 0; x < SAMPLE; x++) {
      const i = (y * SAMPLE + x) * 4;
      const t = x / (SAMPLE - 1);
      let v = 40 + t * 176;
      if (x % 22 < 2) v += 34;
      if (y < 10) v += 12;
      d[i] = v;
      d[i + 1] = v;
      d[i + 2] = v;
      d[i + 3] = 255;
    }
  }
  if (isIdentity(o)) {
    // 空态也要看得出「这个效果长什么样」，用一档演示参数跑一遍再压暗。
    scanLines(d, SAMPLE, SAMPLE_H, { period: 4, strength: 62, mask: "grille", maskStrength: 30 });
    for (let i = 0; i < d.length; i += 4) {
      d[i] *= 0.55;
      d[i + 1] *= 0.55;
      d[i + 2] *= 0.55;
    }
  } else {
    scanLines(d, SAMPLE, SAMPLE_H, o);
  }
  ctx.putImageData(img, 0, 0);
}

function statRow4(label, value) {
  return statRow(label, value);
}

export function scanlinePanel(ws) {
  return {
    title: "扫描线",
    desc: "模拟显示器本身的结构：一行行的暗缝，加上荫罩投下的彩色格栅。画面本身不变，变的是「它被哪块屏打出来」。",
    build() {
      let sc = { ...ws.scanline };
      let fmt = "jpeg";
      let quality = 0.92;

      const sample = el("canvas.px-pic");
      sample.width = SAMPLE;
      sample.height = SAMPLE_H;

      const period = slider({
        min: MIN_PERIOD,
        max: MAX_PERIOD,
        step: 1,
        value: sc.period,
        format: (v) => `${v} 像素一行`,
        onInput: (v) => {
          sc.period = v;
          apply();
        },
      });

      const strength = slider({
        min: 0,
        max: 100,
        step: 1,
        value: sc.strength,
        format: (v) => (v === 0 ? "没有缝" : `${v}%`),
        onInput: (v) => {
          sc.strength = v;
          apply();
        },
      });

      const maskBox = seg(MASKS, sc.mask, (v) => {
        sc.mask = v;
        apply();
      });

      const maskStrength = slider({
        min: 0,
        max: 100,
        step: 1,
        value: sc.maskStrength,
        format: (v) => (v === 0 ? "不压" : `${v}%`),
        onInput: (v) => {
          sc.maskStrength = v;
          apply();
        },
      });

      const presetBox = chips(
        PRESETS.map((p) => [p.key, p.label]),
        isIdentity(ws.scanline) ? "off" : "",
        (key) => {
          const preset = presetOf(key);
          if (!preset) return;
          Object.assign(sc, preset);
          syncSliders();
          apply();
        },
      );

      const qualitySlider = slider({
        min: 30,
        max: 95,
        step: 1,
        value: quality * 100,
        format: (v) => `${v}%`,
        onInput: (v) => {
          quality = v / 100;
          syncInfo();
        },
      });

      const formatBox = formatSeg(["jpeg", "png", "webp"], fmt, (f) => {
        fmt = f;
        qualityField.hidden = f === "png";
      });

      const info = el("div.stats");

      const exportBtn = primaryBtn("这样导出", () => {
        if (isIdentity(sc)) {
          ws.toast("没有缝也没有荫罩，跟直接导出没区别");
          return;
        }
        ws.export({ format: fmt, quality, suffix: "scan" });
      });

      const resetBtn = ghostBtn("不开", () => {
        Object.assign(sc, { period: 3, strength: 0, mask: "none", maskStrength: 0 });
        syncSliders();
        ws.scanline = { ...sc };
        apply();
      });

      const qualityField = field("质量", qualitySlider.input, qualitySlider.out);

      function syncSliders() {
        period.set(sc.period);
        strength.set(sc.strength);
        maskStrength.set(sc.maskStrength);
        maskBox.set(sc.mask);
      }

      function syncPresets() {
        const hit = PRESETS.find(
          (p) => p.period === sc.period && p.mask === sc.mask && p.strength === sc.strength && p.maskStrength === sc.maskStrength,
        );
        presetBox.set(hit ? hit.key : "");
      }

      function syncInfo() {
        paintSample(sample, sc);
        if (!ws.doc) {
          info.replaceChildren(statRow4("尺寸", "还没有图"));
          return;
        }
        const norm = normalize(sc);
        const gain = gainOf(norm);
        const table = lineTable(norm);
        let darkest = 1;
        for (const v of table) darkest = Math.min(darkest, v);
        info.replaceChildren(
          statRow4("状态", isIdentity(sc) ? "未改动" : `${sc.period} 像素一行 · 缝隙 ${sc.strength}%`),
          statRow4("最暗的一行", isIdentity(sc) ? "—" : `透光 ${Math.round(darkest * 100)}%`),
          statRow4("平均透光", `${Math.round(meanTransmission(norm) * 100)}%`),
          statRow4("亮度补偿", gain > 1.005 ? `整幅提亮 ${gain.toFixed(2)} 倍` : "不需要"),
        );
      }

      function apply() {
        ws.scanline = { ...sc };
        syncPresets();
        syncInfo();
        ws.render();
      }

      function onImage() {
        sc = { ...ws.scanline };
        syncSliders();
        syncPresets();
        syncInfo();
      }

      const offLoad = ws.on("load", onImage);
      const offSelect = ws.on("select", onImage);
      const offHistory = ws.on("history", onImage);

      syncPresets();
      syncInfo();

      return {
        nodes: [
          group("小样", sample, hint("左边暗、右边亮的一段灰阶。扫描线会把竖细线咬成一节一节，那是屏幕的门。")),
          group(
            "预设",
            presetBox,
            hint("「显像管」是竖条荫罩，「液晶」是横槽荫罩 —— 后者隔行错开一列，凑近看是歪的。"),
          ),
          group(
            "缝的疏密",
            field("间距", period.input, period.out),
            field("深浅", strength.input, strength.out),
            hint("间距小于 3 像素在缩略图上会跳成摩尔纹，所以最少给 2 像素。"),
          ),
          group(
            "荫罩",
            maskBox,
            field("压暗", maskStrength.input, maskStrength.out),
            hint("荫罩每三列只让一个通道透光：红列挡住绿蓝、绿列挡住红蓝。它靠得很近，只在原尺寸下看得见。"),
          ),
          group("输出格式", formatBox, qualityField),
          group("结果", info),
          group(
            "带走",
            exportBtn,
            resetBtn,
            hint("这个效果只在「就是要看起来像块屏」的时候用。它不改变画面内容，只是把画面分解成扫描行。"),
          ),
        ],
        dispose() {
          offLoad();
          offSelect();
          offHistory();
        },
      };
    },
  };
}
