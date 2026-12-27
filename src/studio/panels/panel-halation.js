import { field, formatSeg, ghostBtn, group, hint, primaryBtn, slider, statRow } from "../controls.js";
import { el } from "../../ui/dom.js";
import { DEFAULT, HALO_SPAN, isIdentity, normalize, halation, radiusOf } from "../../core/halation.js";

const SAMPLE = 236;
const SAMPLE_H = 132;
const DEMO = { ...DEFAULT, strength: 70 };
const W = 240;
const H = 168;

/**
 * 小样：一张「夜景」—— 深色背景上几处高光点（灯、窗、水面反光），
 * 左半原样、右半加光渗，能直接看出高光周围那圈红橙光。
 */
function paintSample(canvas, o) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const img = ctx.createImageData(W, H);
  const d = img.data;
  const half = W >> 1;

  // 造一张夜景：暗蓝底 + 几处高光 + 一条街的窗
  const lights = [
    [46, 34, 9, 1.0],
    [96, 26, 6, 0.92],
    [150, 46, 12, 1.0],
    [66, 96, 5, 0.8],
    [178, 108, 8, 0.95],
    [118, 132, 4, 0.7],
  ];
  const windows = [];
  for (let wy = 70; wy < 118; wy += 14) {
    for (let wx = 18; wx < 200; wx += 22) {
      windows.push([wx, wy, 0.55 + ((wx + wy) % 5) * 0.08]);
    }
  }

  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4;
      let r = 14 + (y / H) * 16;
      let g = 17 + (y / H) * 18;
      let b = 28 + (y / H) * 22;
      for (const [cx, cy, rad, amp] of lights) {
        const dd = Math.hypot(x - cx, y - cy);
        if (dd < rad) {
          const k = amp * Math.pow(1 - dd / rad, 0.4);
          r = Math.min(255, r + (255 - r) * k);
          g = Math.min(255, g + (250 - g) * k);
          b = Math.min(255, b + (232 - b) * k);
        }
      }
      for (const [wx, wy, amp] of windows) {
        if (x >= wx && x < wx + 11 && y >= wy && y < wy + 8) {
          const k = amp * 0.86;
          r = Math.min(255, r + (246 - r) * k);
          g = Math.min(255, g + (224 - g) * k);
          b = Math.min(255, b + (176 - b) * k);
        }
      }
      d[i] = r;
      d[i + 1] = g;
      d[i + 2] = b;
      d[i + 3] = 255;
    }
  }

  // 右半：拷出来跑一遍
  const buf = new Uint8ClampedArray(half * H * 4);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < half; x++) {
      const from = (y * W + x) * 4;
      const to = (y * half + x) * 4;
      buf[to] = d[from];
      buf[to + 1] = d[from + 1];
      buf[to + 2] = d[from + 2];
      buf[to + 3] = 255;
    }
  }
  halation(buf, half, H, o);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < half; x++) {
      const to = (y * W + half + x) * 4;
      const from = (y * half + x) * 4;
      d[to] = buf[from];
      d[to + 1] = buf[from + 1];
      d[to + 2] = buf[from + 2];
    }
  }
  // 中缝：一条细线，看得清哪边是处理过的
  for (let y = 0; y < H; y++) {
    const i = (y * W + half) * 4;
    d[i] = 250;
    d[i + 1] = 250;
    d[i + 2] = 250;
  }
  ctx.putImageData(img, 0, 0);
}

export function halationPanel(ws) {
  return {
    title: "胶片光渗",
    desc: "模拟胶片乳剂层散射出来的那圈红橙光圈：亮处周围渗光、越亮渗得越远。胶片感、夜景和逆光人像都靠它。",
    build() {
      let hl = { ...ws.halation };
      let fmt = "jpeg";
      let quality = 0.92;

      const sample = el("canvas.px-pic");
      sample.width = W;
      sample.height = H;

      const strengthSlider = slider({
        min: 0,
        max: 100,
        step: 1,
        value: hl.strength,
        format: (v) => (v === 0 ? "不动" : `${v}%`),
        onInput: (v) => {
          hl.strength = v;
          apply();
        },
      });

      const thresholdSlider = slider({
        min: 0,
        max: 100,
        step: 1,
        value: hl.threshold,
        format: (v) => `${v}% 亮度往上`,
        onInput: (v) => {
          hl.threshold = v;
          apply();
        },
      });

      const radiusSlider = slider({
        min: 2,
        max: 120,
        step: 1,
        value: hl.radius,
        format: (v) => `约 ${radiusOf(v, ws.doc?.width ?? 1000, ws.doc?.height ?? 1000)} 像素`,
        onInput: (v) => {
          hl.radius = v;
          apply();
        },
      });

      const tintSlider = slider({
        min: 0,
        max: 100,
        step: 1,
        value: hl.tint,
        format: (v) => (v === 0 ? "中性（白光）" : `偏红 ${v}%`),
        onInput: (v) => {
          hl.tint = v;
          apply();
        },
      });

      const haloSlider = slider({
        min: 0,
        max: 100,
        step: 1,
        value: hl.halo,
        format: (v) => (v === 0 ? "只有紧环" : v === 100 ? "只有宽晕" : `宽晕 ${v}%`),
        onInput: (v) => {
          hl.halo = v;
          apply();
        },
      });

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
        if (isIdentity(hl)) {
          ws.toast("强度是 0，没有渗光，跟直接导出没区别");
          return;
        }
        ws.export({ format: fmt, quality, suffix: "halation" });
      });

      const resetBtn = ghostBtn("恢复原样", () => {
        Object.assign(hl, DEFAULT);
        syncSliders();
        ws.halation = { ...hl };
        apply();
      });

      const qualityField = field("质量", qualitySlider.input, qualitySlider.out);

      function syncSliders() {
        strengthSlider.set(hl.strength);
        thresholdSlider.set(hl.threshold);
        radiusSlider.set(hl.radius);
        tintSlider.set(hl.tint);
        haloSlider.set(hl.halo);
      }

      function syncInfo() {
        // 强度 0 时用演示参数跑一遍，否则小样上什么都看不出来
        paintSample(sample, isIdentity(hl) ? DEMO : normalize(hl));
        const o = normalize(hl);
        const rows = [
          statRow("状态", isIdentity(hl) ? "未改动" : `渗光 ${o.strength}%`),
          statRow("起渗亮度", `亮过 ${o.threshold}% 的地方`),
          statRow("紧环 / 宽晕", `${radiusOf(o.radius, ws.doc?.width ?? 1000, ws.doc?.height ?? 1000)} / ${Math.round(radiusOf(o.radius, ws.doc?.width ?? 1000, ws.doc?.height ?? 1000) * HALO_SPAN)} 像素`),
          statRow("染色", o.tint === 0 ? "中性白" : `红 ${Math.round(o.tint)}%`),
          statRow("输出尺寸", ws.doc ? `${ws.doc.width} × ${ws.doc.height}` : "还没有图"),
        ];
        info.replaceChildren(...rows);
      }

      function apply() {
        ws.halation = { ...hl };
        syncInfo();
        ws.render();
      }

      function onImage() {
        hl = { ...ws.halation };
        syncSliders();
        syncInfo();
      }

      const offLoad = ws.on("load", onImage);
      const offSelect = ws.on("select", onImage);
      const offHistory = ws.on("history", onImage);

      syncSliders();
      syncInfo();

      return {
        nodes: [
          group(
            "小样",
            sample,
            hint("左边原样，右边渗过光。注意高光周围那圈红橙 —— 它是从高光自己渗出去的，不是给整幅图蒙一层暖色。"),
          ),
          group("强度", strengthSlider.input, strengthSlider.out),
          group(
            "起渗亮度",
            thresholdSlider.input,
            thresholdSlider.out,
            hint("只有亮过这条线的地方才渗光。调低会让整幅图都开始渗（像镜头脏了），调高只留最亮的那几个点。"),
          ),
          group(
            "扩散半径",
            radiusSlider.input,
            radiusSlider.out,
            hint("胶片厚、片基反射强的时候晕更开。半径按画面短边折算，换图不用重调。"),
          ),
          group(
            "染色",
            tintSlider.input,
            tintSlider.out,
            hint("红光穿得最远、蓝光被乳剂吸收最多，所以真实的胶片光渗是红橙色的。调到 0 就是中性柔光。"),
          ),
          group(
            "紧环 / 宽晕",
            haloSlider.input,
            haloSlider.out,
            hint("只留紧环像镜头柔焦；只留宽晕像隔着一层雾。三四十是胶片的感觉：贴着一圈亮，外面一层淡淡的晕。"),
          ),
          group("输出格式", formatBox, qualityField),
          group("结果", info),
          group(
            "带走",
            exportBtn,
            resetBtn,
            hint("它只加光不压暗，所以拉过头只会让亮部糊成一片，不会让画面变脏。"),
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
