// 漏光：胶片机身缝隙进的光，从边上糊进来一片暖色。

import { el } from "../../ui/dom.js";
import { DEFAULT, MAX_AMOUNT, MAX_SPREAD, PRESETS, normalize, isIdentity, presetOf, lightLeak, leakAt } from "../../core/lightleak.js";
import { field, group, chips, slider, formatSeg, primaryBtn, ghostBtn, statRow, hint } from "../controls.js";

const FORMATS = ["jpeg", "png", "webp"];
const SAMPLE = 224;
const SAMPLE_H = 92;

/** 小样：一块中灰底 + 几道斜纹，直接跑一遍漏光，看得出光从哪边进来、吃到多远 */
function paintSample(canvas, o) {
  const ctx = canvas.getContext("2d");
  const img = ctx.createImageData(SAMPLE, SAMPLE_H);
  const d = img.data;
  for (let y = 0; y < SAMPLE_H; y++) {
    const t = y / (SAMPLE_H - 1);
    for (let x = 0; x < SAMPLE; x++) {
      const i = (y * SAMPLE + x) * 4;
      // 渐变底 + 每 26 像素一道暗斜纹：暗部最能看出漏光抬了多少
      const line = Math.abs(((x + y * 0.5) % 26) - 13) < 1.4 ? 34 : 0;
      const v = 26 + t * 58 - line;
      d[i] = v;
      d[i + 1] = v;
      d[i + 2] = v;
      d[i + 3] = 255;
    }
  }
  lightLeak(d, SAMPLE, SAMPLE_H, o);
  ctx.putImageData(img, 0, 0);
  // 标出光心方向：从画面中心朝那边画一根短线
  const rad = (o.angle * Math.PI) / 180;
  const cx = SAMPLE / 2;
  const cy = SAMPLE_H / 2;
  const r = Math.min(SAMPLE, SAMPLE_H) * 0.34;
  ctx.strokeStyle = "rgba(255,255,255,0.75)";
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(cx, cy);
  ctx.lineTo(cx + Math.cos(rad) * r, cy + Math.sin(rad) * r);
  ctx.stroke();
}

export function lightLeakPanel(ws) {
  return {
    title: "漏光",
    desc: "模拟胶片机身不严、光从缝里溜进来：从一侧糊一片暖色，越靠边越亮，中间基本不动。",
    build() {
      const opts = { format: "jpeg", quality: 0.92 };
      let ll = ws.lightleak;
      const info = el("div.stats");
      const sample = el("canvas.px-pic");
      sample.width = SAMPLE;
      sample.height = SAMPLE_H;

      const amount = slider({
        min: 0, max: MAX_AMOUNT, step: 2, value: ll.amount, format: (v) => (v === 0 ? "不漏" : `${v}%`),
        onInput: (v) => { ll.amount = v; apply(); },
      });
      const angle = slider({
        min: 0, max: 355, step: 5, value: ll.angle, format: (v) => `${v}°`,
        onInput: (v) => { ll.angle = v; apply(); },
      });
      const spread = slider({
        min: 8, max: MAX_SPREAD, step: 2, value: ll.spread, format: (v) => `${v}`,
        onInput: (v) => { ll.spread = v; apply(); },
      });
      const warmth = slider({
        min: 0, max: 100, step: 5, value: Math.round(ll.warmth * 100), format: (v) => (v >= 92 ? "接近白" : `暖 ${v}%`),
        onInput: (v) => { ll.warmth = v / 100; apply(); },
      });
      const seed = slider({
        min: 0, max: 99, step: 1, value: ll.seed, format: (v) => `第 ${v + 1} 张`,
        onInput: (v) => { ll.seed = v; apply(); },
      });

      const presetBox = chips(
        PRESETS.map((p) => [p.key, p.label]),
        "none",
        (key) => {
          Object.assign(ll, presetOf(key));
          apply();
        },
      );

      const quality = slider({
        min: 30, max: 95, value: Math.round(opts.quality * 100), format: (v) => `${v}%`,
        onInput: (v) => { opts.quality = v / 100; },
      });
      const qualityField = field("质量", quality.input, quality.out);
      const fmtSeg = formatSeg(FORMATS, opts.format, (f) => {
        opts.format = f;
        qualityField.hidden = f === "png";
      });
      qualityField.hidden = opts.format === "png";

      function syncSliders() {
        const o = normalize(ll);
        amount.set(o.amount);
        angle.set(o.angle);
        spread.set(o.spread);
        warmth.set(Math.round(o.warmth * 100));
        seed.set(o.seed);
      }

      function syncPresets() {
        const o = normalize(ll);
        const hit = PRESETS.find(
          (p) =>
            p.amount === o.amount &&
            p.angle === o.angle &&
            p.spread === o.spread &&
            Math.abs(p.warmth - o.warmth) < 0.006 &&
            p.seed === o.seed,
        );
        presetBox.set(hit ? hit.key : "");
      }

      function syncInfo() {
        if (!ws.doc) {
          info.replaceChildren(statRow("提示", "先选一张图片"));
          return;
        }
        const o = normalize(ll);
        // 画面正中最暗、四角最亮：报最亮那个角，让人知道光会吃到什么程度
        let peak = 0;
        const { width, height } = ws.preview.out;
        const aspect = width / Math.max(1, height);
        for (const [x, y] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
          peak = Math.max(peak, leakAt(x, y, o, aspect));
        }
        info.replaceChildren(
          statRow("状态", isIdentity(o) ? "未改动" : `${o.amount}% · ${o.angle}° 方向进来`),
          statRow("吃掉的范围", isIdentity(o) ? "—" : `约 ${Math.round(o.spread / MAX_SPREAD * 100)}% 的画幅`),
          statRow("最亮的角", isIdentity(o) ? "—" : `约 +${Math.round(peak * (o.amount / 100) * 255)} 级`),
          statRow("输出尺寸", `${width} × ${height}`),
        );
      }

      function repaint() {
        paintSample(sample, normalize(ll));
      }

      function apply() {
        syncSliders();
        repaint();
        ws.render();
        syncPresets();
        syncInfo();
      }

      const exportBtn = primaryBtn("带漏光导出", async () => {
        if (!ws.doc) return;
        if (isIdentity(ll)) {
          ws.toast("强度是 0，跟直接导出没区别", { type: "error", ttl: 4000 });
          return;
        }
        exportBtn.disabled = true;
        try {
          await ws.export({ ...opts, suffix: "lightleak" });
        } finally {
          exportBtn.disabled = false;
        }
      });

      const resetBtn = ghostBtn("不漏", () => {
        Object.assign(ll, { ...DEFAULT });
        apply();
      });

      const onImage = () => {
        ll = ws.lightleak;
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
          group("小样", sample, hint("白线指着光进来的方向。中间基本不亮，越靠边越亮。")),
          group("预设", presetBox),
          group(
            "光从哪边来",
            field("方向", angle.input, angle.out),
            field("吃到多远", spread.input, spread.out),
            hint("方向是「光从画面哪一侧渗进来」：0° 从右边、90° 从下边。吃到多远决定这片光摊开多大。"),
          ),
          group(
            "强度",
            field("漏多少", amount.input, amount.out),
            field("颜色", warmth.input, warmth.out),
            hint("滤色混合，只提亮不压暗。暖度越低越偏橙红（旧胶片），越高越接近白（强光直射）。"),
          ),
          group("变化", field("形状", seed.input, seed.out), hint("换一张就是换一组条纹与浓淡，同一个参数不会出两次一样的形状。")),
          group("输出格式", fmtSeg, qualityField),
          group("结果", info),
          group(
            "带走",
            exportBtn,
            resetBtn,
            hint("漏光是按画幅位置算的，跟画面内容无关：想让光只落在某一块，得配局部蒙版。"),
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
