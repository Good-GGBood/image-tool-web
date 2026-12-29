import { chips, field, formatSeg, ghostBtn, group, hint, primaryBtn, slider, statRow } from "../controls.js";
import { el } from "../../ui/dom.js";
import { DEFAULT, PRESETS, centerOf, godray, isIdentity, normalize, presetOf, reachOf, workScale } from "../../core/godray.js";

const SAMPLE = 236;
const SAMPLE_H = 132;
const SHAPE = 52;

// 小样：树冠缝隙里透进来的一块天光。要看出「一道一道的柱子」，得有亮源、
// 有挡光的东西、还有足够暗的背景 —— 三样缺一样，画面就只是一片发白。
function makeSample() {
  const d = new Uint8ClampedArray(SAMPLE * SAMPLE_H * 4);
  for (let y = 0; y < SAMPLE_H; y++) {
    for (let x = 0; x < SAMPLE; x++) {
      const i = (y * SAMPLE + x) * 4;
      const t = y / (SAMPLE_H - 1);
      d[i] = 26 + (1 - t) * 14;
      d[i + 1] = 32 + (1 - t) * 18;
      d[i + 2] = 24 + (1 - t) * 12;
      d[i + 3] = 255;
    }
  }
  for (let y = 0; y < 34; y++) {
    for (let x = 178; x < SAMPLE; x++) {
      const dx = x - 208;
      const dy = y - 16;
      const fall = 1 - Math.min(1, Math.sqrt(dx * dx + dy * dy) / 58);
      if (fall <= 0) continue;
      const i = (y * SAMPLE + x) * 4;
      d[i] = 30 + 224 * fall;
      d[i + 1] = 34 + 214 * fall;
      d[i + 2] = 28 + 196 * fall;
    }
  }
  const leaves = [
    [150, 30, 26, 12],
    [116, 52, 20, 10],
    [74, 44, 16, 9],
    [40, 62, 14, 8],
  ];
  for (const [cx, cy, rx, ry] of leaves) {
    for (let y = cy - ry; y <= cy + ry; y++) {
      for (let x = cx - rx; x <= cx + rx; x++) {
        if (x < 0 || y < 0 || x >= SAMPLE || y >= SAMPLE_H) continue;
        const nx = (x - cx) / rx;
        const ny = (y - cy) / ry;
        if (nx * nx + ny * ny > 1) continue;
        const i = (y * SAMPLE + x) * 4;
        d[i] = 22;
        d[i + 1] = 40;
        d[i + 2] = 20;
      }
    }
  }
  return d;
}

const SAMPLE_BASE = makeSample();

function paintSample(canvas, o) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const img = ctx.createImageData(SAMPLE, SAMPLE_H);
  img.data.set(SAMPLE_BASE);
  // 空态也要看得出长什么样：跑一档演示参数再压暗
  const opts = isIdentity(o) ? { strength: 72, length: 66, threshold: 70, scatter: 34, seed: 12 } : normalize(o);
  godray(img.data, SAMPLE, SAMPLE_H, opts);
  if (isIdentity(o)) {
    for (let i = 0; i < img.data.length; i += 4) {
      img.data[i] *= 0.62;
      img.data[i + 1] *= 0.62;
      img.data[i + 2] *= 0.62;
    }
  }
  ctx.putImageData(img, 0, 0);
}

// 光路示意：光从一个点出发，越走越淡，角上分出一道一道
function paintShape(canvas, o) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const n = SHAPE;
  ctx.clearRect(0, 0, n, n);
  ctx.fillStyle = "#0e1218";
  ctx.fillRect(0, 0, n, n);
  const cx = n * 0.78;
  const cy = n * 0.22;
  const reach = Math.max(6, (n - 12) * (0.25 + (o.length / 100) * 0.75));
  const soft = 1 - o.scatter / 100;
  ctx.strokeStyle = isIdentity(o) ? "#3d4a60" : "#ffe9b0";
  ctx.lineCap = "round";
  const rays = 9;
  for (let k = 0; k < rays; k++) {
    const a = Math.PI * (0.34 + (k / (rays - 1)) * 0.62);
    const len = reach * (0.55 + (0.45 * ((k * 7) % 5)) / 4);
    ctx.globalAlpha = isIdentity(o) ? 0.5 : 0.28 + 0.62 * soft * (1 - k / rays);
    ctx.lineWidth = 1 + soft * 2.4;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + Math.cos(a) * len, cy + Math.sin(a) * len);
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
  ctx.fillStyle = "#fffdf2";
  ctx.beginPath();
  ctx.arc(cx, cy, 3.2, 0, Math.PI * 2);
  ctx.fill();
}

export function godrayPanel(ws) {
  return {
    title: "丁达尔光束",
    desc: "阳光从树缝、窗棂、云隙里漏下来，在空气里被灰尘散射成一道一道的光柱。光从画面里最亮的那块出发，越远越淡。",
    build() {
      let gr = { ...ws.godray };
      let fmt = "jpeg";
      let quality = 0.92;

      const sample = el("canvas.px-pic");
      sample.width = SAMPLE;
      sample.height = SAMPLE_H;

      const shape = el("canvas.star-pic");
      shape.width = SHAPE;
      shape.height = SHAPE;

      const strength = slider({
        min: 0,
        max: 100,
        step: 1,
        value: gr.strength,
        format: (v) => (v === 0 ? "不出光" : `${v}%`),
        onInput: (v) => {
          gr.strength = v;
          apply();
        },
      });

      const length = slider({
        min: 0,
        max: 100,
        step: 1,
        value: gr.length,
        format: (v) => (v === 0 ? "不出光" : `${v}%`),
        onInput: (v) => {
          gr.length = v;
          apply();
        },
      });

      const scatter = slider({
        min: 0,
        max: 100,
        step: 1,
        value: gr.scatter,
        format: (v) => (v <= 12 ? "刀切一样硬" : v >= 88 ? "糊成一片" : `${v}%`),
        onInput: (v) => {
          gr.scatter = v;
          apply();
        },
      });

      const threshold = slider({
        min: 40,
        max: 99,
        step: 1,
        value: gr.threshold,
        format: (v) => `亮度 ${v}%`,
        onInput: (v) => {
          gr.threshold = v;
          apply();
        },
      });

      const seed = slider({
        min: 1,
        max: 99,
        step: 1,
        value: gr.seed,
        format: (v) => `#${v}`,
        onInput: (v) => {
          gr.seed = v;
          apply();
        },
      });

      const presetBox = chips(
        PRESETS.map((p) => [p.key, p.label]),
        isIdentity(ws.godray) ? "none" : "",
        (key) => {
          const preset = presetOf(key);
          if (!preset) return;
          Object.assign(gr, preset);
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
        },
      });

      const qualityField = field("质量", qualitySlider.input, qualitySlider.out);

      const formatBox = formatSeg(["jpeg", "png", "webp"], fmt, (f) => {
        fmt = f;
        qualityField.hidden = f === "png";
      });

      const info = el("div.stats");

      const exportBtn = primaryBtn("这样导出", () => {
        if (isIdentity(gr)) {
          ws.toast("强度是 0，一点光都没出，跟直接导出没区别");
          return;
        }
        ws.export({ format: fmt, quality, suffix: "ray" });
      });

      const resetBtn = ghostBtn("不出光", () => {
        Object.assign(gr, DEFAULT);
        syncSliders();
        apply();
      });

      function syncSliders() {
        strength.set(gr.strength);
        length.set(gr.length);
        scatter.set(gr.scatter);
        threshold.set(gr.threshold);
        seed.set(gr.seed);
      }

      function syncPresets() {
        const hit = PRESETS.find(
          (p) =>
            p.strength === gr.strength &&
            p.length === gr.length &&
            p.threshold === gr.threshold &&
            p.scatter === gr.scatter &&
            p.seed === gr.seed,
        );
        presetBox.set(hit ? hit.key : "");
      }

      function syncInfo() {
        paintSample(sample, gr);
        paintShape(shape, normalize(gr));
        syncPresets();
        if (!ws.doc) {
          info.replaceChildren(statRow("尺寸", "还没有图"));
          return;
        }
        const o = normalize(gr);
        const reach = reachOf(o.length, ws.doc.width, ws.doc.height);
        const scale = workScale(ws.doc.width, ws.doc.height);
        // 状态栏那行「找到光源没有」，用小样扫一遍就够了，不必为它重跑整幅
        const hit = centerOf(SAMPLE_BASE, SAMPLE, SAMPLE_H, o.threshold);
        info.replaceChildren(
          statRow("状态", isIdentity(gr) ? "未改动" : `${o.strength}% · 长度 ${o.length}%`),
          statRow("射程", reach > 0 ? `约 ${Math.round(reach)} 像素` : "—"),
          statRow("柱子的样子", o.scatter <= 12 ? "硬边，像刀切" : o.scatter >= 88 ? "散成一片雾" : `散开 ${o.scatter}%`),
          statRow("小样里的光源", hit ? `(${Math.round(hit.x)}, ${Math.round(hit.y)})` : "没找到够亮的地方"),
          statRow("计算尺度", scale > 1 ? `缩到 1/${scale} 再算` : "按原尺寸算"),
        );
      }

      function apply() {
        ws.godray = { ...gr };
        syncInfo();
        ws.render();
      }

      function onImage() {
        gr = { ...ws.godray };
        syncSliders();
        syncInfo();
      }

      const offLoad = ws.on("load", onImage);
      const offSelect = ws.on("select", onImage);
      const offHistory = ws.on("history", onImage);

      syncPresets();
      syncInfo();

      return {
        nodes: [
          group(
            "小样",
            sample,
            hint("树冠缝隙漏进来的一块天光，几片叶子挡在光路上。强度一推，光沿着叶子之间的缝散成柱子。"),
          ),
          group("预设", presetBox, hint("「林间」是最常见的丁达尔，「窗缝」又窄又硬，「大雾」几乎散成一片。")),
          group(
            "光柱",
            field("光柱强度", strength.input, strength.out),
            field("光柱长度", length.input, length.out),
            hint("强度是光有多亮，长度是光能走多远（按短边折算）。走不到的地方一点都不加。"),
          ),
          group(
            "散开",
            field("散射程度", scatter.input, scatter.out),
            field("形状种子", seed.input, seed.out),
            hint("散得越开，柱子边界越软，最后糊成一片雾；收得越紧越像刀切。种子只换柱子的形状。"),
          ),
          group(
            "谁发光",
            threshold.input,
            threshold.out,
            hint("只有比周围亮出一截的地方才算光源。画面里没有这样的地方就一点光都不出 —— 这不算出错。"),
          ),
          group("光路", shape),
          group("输出格式", formatBox, qualityField),
          group("结果", info),
          group(
            "带走",
            exportBtn,
            resetBtn,
            hint("光束是空气里的散射，所以排在星芒之后、移轴与散景之前 —— 该被景深糊掉才对。"),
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
