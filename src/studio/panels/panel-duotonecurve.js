import { chips, field, formatSeg, ghostBtn, group, hint, primaryBtn, slider, statRow } from "../controls.js";
import { el } from "../../ui/dom.js";
import { DEFAULT, PRESETS, duotoneCurve, isIdentity, normalize, parseHex, presetOf, shapeLuminance } from "../../core/duotonecurve.js";

const SAMPLE = 264;
const SAMPLE_H = 176;
const SCALE = 2;
const DEMO = { ...DEFAULT, amount: 100 };

// 小样：一条灰阶斜坡 + 一块彩色区域。
// 斜坡用来看中间调落在哪，彩色区用来看「压成双色」压得有多彻底。
function paintSource() {
  const w = SAMPLE * SCALE;
  const h = SAMPLE_H * SCALE;
  const img = new ImageData(w, h);
  const d = img.data;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const u = x / w;
      const v = y / h;
      if (v < 0.42) {
        // 上半：灰阶斜坡，带一点细微噪声，模拟照片里的层次
        const g = Math.round(255 * u);
        d[i] = g;
        d[i + 1] = g;
        d[i + 2] = g;
      } else {
        // 下半：彩色块（肤色、天蓝、草绿），看双色压得干不干净
        const t = u;
        let r;
        let g;
        let b;
        if (t < 0.34) {
          r = 214;
          g = 158;
          b = 128;
        } else if (t < 0.67) {
          r = 96;
          g = 158;
          b = 214;
        } else {
          r = 118;
          g = 176;
          b = 92;
        }
        // 加竖向明暗，让同一个色块也有层次
        const shade = 0.55 + 0.45 * (1 - (v - 0.42) / 0.58);
        d[i] = Math.round(r * shade);
        d[i + 1] = Math.round(g * shade);
        d[i + 2] = Math.round(b * shade);
      }
      d[i + 3] = 255;
    }
  }
  return img;
}

export function duotoneCurvePanel(ws) {
  return {
    title: "双色调曲线",
    desc: "把画面压成「一个暗色 ↔ 一个亮色」，中间调偏向哪边、对比多硬都由曲线决定。",
    build() {
      let pc = { ...ws.duotonecurve };
      let fmt = "png";
      let quality = 0.92;
      const source = paintSource();

      const sample = el("canvas.px-pic");
      sample.width = SAMPLE * SCALE;
      sample.height = SAMPLE_H * SCALE;
      sample.style.width = `${SAMPLE}px`;
      sample.style.height = `${SAMPLE_H}px`;

      // 曲线预览：横轴输入亮度，纵轴输出亮度，画一条 45° 参考线和实际曲线。
      const curve = el("canvas.duotone-curve");
      curve.width = SAMPLE * SCALE;
      curve.height = 96;
      curve.style.width = `${SAMPLE}px`;
      curve.style.height = "48px";

      const amount = slider({
        min: 0,
        max: 100,
        step: 1,
        value: pc.amount,
        format: (v) => (v === 0 ? "不动" : `${v}%`),
        onInput: (v) => {
          pc.amount = v;
          apply();
        },
      });

      const mid = slider({
        min: 2,
        max: 98,
        step: 1,
        value: pc.mid,
        format: (v) => (v === 50 ? "居中" : v < 50 ? `偏暗 ${v}` : `偏亮 ${v}`),
        onInput: (v) => {
          pc.mid = v;
          apply();
        },
      });

      const contrast = slider({
        min: -100,
        max: 100,
        step: 1,
        value: pc.contrast,
        format: (v) => (v === 0 ? "标准" : v > 0 ? `硬 ${v}` : `平 ${-v}`),
        onInput: (v) => {
          pc.contrast = v;
          apply();
        },
      });

      const keep = slider({
        min: 0,
        max: 100,
        step: 1,
        value: pc.keep,
        format: (v) => (v === 0 ? "纯双色" : v >= 100 ? "只压明暗" : `${v}%`),
        onInput: (v) => {
          pc.keep = v;
          apply();
        },
      });

      const presetBox = chips(
        PRESETS.map(([k, label]) => [k, label]),
        pc.preset,
        (k) => {
          const p = presetOf(k);
          if (!p) return;
          pc = { ...pc, ...p, preset: k };
          syncSliders();
          apply();
        },
      );

      const invertBtn = ghostBtn("反转明暗", () => {
        pc.invert = pc.invert ? 0 : 100;
        apply();
      });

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

      const formatBox = formatSeg(["png", "jpeg", "webp"], fmt, (f) => {
        fmt = f;
        qualityField.hidden = f === "png";
      });
      qualityField.hidden = true;

      const info = el("div.stats");

      const exportBtn = primaryBtn("调好并导出", () => {
        if (isIdentity(pc)) {
          ws.toast("强度是 0，还是原来那张");
          return;
        }
        ws.export({ format: fmt, quality, suffix: "duotonecurve" });
      });

      const resetBtn = ghostBtn("换回原图", () => {
        pc = { ...DEFAULT };
        syncSliders();
        ws.duotonecurve = { ...pc };
        apply();
      });

      function syncSliders() {
        amount.set(pc.amount);
        mid.set(pc.mid);
        contrast.set(pc.contrast);
        keep.set(pc.keep);
        presetBox.set(pc.preset);
      }

      // 画曲线：横轴输入，纵轴输出（向上是亮）。
      // 采样自 normalize 后的参数，跟真正跑像素时完全一致。
      function drawCurve(n) {
        const ctx = curve.getContext("2d");
        if (!ctx) return;
        const W = curve.width;
        const H = curve.height;
        ctx.clearRect(0, 0, W, H);
        // 参考线：45°（表示「不变」）
        ctx.strokeStyle = "rgba(128,140,152,0.45)";
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(0, H);
        ctx.lineTo(W, 0);
        ctx.stroke();
        // 实际曲线
        const lo = parseHex(n.shadow) ?? [0, 0, 0];
        const hi = parseHex(n.highlight) ?? [255, 255, 255];
        ctx.strokeStyle = `rgb(${hi.join(",")})`;
        ctx.lineWidth = 2;
        ctx.beginPath();
        // 直接调核心里的 shapeLuminance —— 预览曲线和真正跑像素必须是同一条公式，
        // 在这里复算一遍迟早会跟核心走岔。
        const midN = n.mid / 100;
        const cN = n.contrast / 100;
        for (let x = 0; x <= W; x += 1) {
          let r = shapeLuminance(x / W, midN, cN);
          if (n.invert) r = 1 - r;
          const py = H - Math.max(0, Math.min(1, r)) * H;
          if (x === 0) ctx.moveTo(x, py);
          else ctx.lineTo(x, py);
        }
        ctx.stroke();
        // 锚色两端的色标
        ctx.fillStyle = `rgb(${lo.join(",")})`;
        ctx.fillRect(0, H - 6, 12, 6);
        ctx.fillStyle = `rgb(${hi.join(",")})`;
        ctx.fillRect(W - 12, 0, 12, 6);
      }

      function syncInfo() {
        const n = normalize(pc);
        const run = isIdentity(pc) ? DEMO : n;
        const ctx = sample.getContext("2d");
        let res = { coverage: 0, midLum: 0, spread: 0 };
        if (ctx) {
          const img = new ImageData(new Uint8ClampedArray(source.data), sample.width, sample.height);
          const r = duotoneCurve(img.data, sample.width, sample.height, run);
          res = { coverage: 1, midLum: r.midLum, spread: r.spread };
          ctx.putImageData(img, 0, 0);
        }
        drawCurve(n);
        const lo = parseHex(n.shadow) ?? [0, 0, 0];
        const hi = parseHex(n.highlight) ?? [255, 255, 255];
        const midPct = Math.round(res.midLum * 100);
        const rows = [
          statRow("状态", isIdentity(pc) ? "未改动" : `强度 ${n.amount}%`),
          statRow("预置", PRESETS.find(([k]) => k === n.preset)?.[1] ?? n.preset),
          statRow("暗锚色", `rgb(${lo.join(", ")})`),
          statRow("亮锚色", `rgb(${hi.join(", ")})`),
          statRow("中间调落在", `${midPct}%（${midPct < 35 ? "偏暗" : midPct > 65 ? "偏亮" : "居中"}）`),
          statRow("色阶铺开", `${(res.spread * 100).toFixed(0)}%${res.spread < 0.35 ? "（平）" : res.spread > 0.55 ? "（硬）" : ""}`),
          statRow("中间调设定", n.mid === 50 ? "居中" : n.mid < 50 ? `偏暗 ${n.mid}` : `偏亮 ${n.mid}`),
          statRow("对比", n.contrast === 0 ? "标准" : n.contrast > 0 ? `硬 ${n.contrast}` : `平 ${-n.contrast}`),
          statRow("明暗", n.invert ? "已反转" : "正常"),
          statRow("保留原色", n.keep === 0 ? "不保留（纯双色）" : `${n.keep}%`),
          statRow("输出尺寸", ws.doc ? `${ws.doc.width} × ${ws.doc.height}` : "还没有图"),
        ];
        info.replaceChildren(...rows);
      }

      function apply() {
        ws.duotonecurve = { ...pc };
        syncInfo();
        ws.render();
      }

      function onImage() {
        pc = { ...ws.duotonecurve };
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
            hint("上半是灰阶斜坡，能看出中间调落在哪；下半是彩色块，能看出双色压得干不干净。"),
          ),
          group("曲线", curve, hint("横轴是原来的亮度，纵轴是压成双色后的亮度。斜的直线是「不变」，弯的部分就是曲线在做的事。")),
          group("强度", field("强度", amount.input, amount.out), hint("强度拉满是整幅双色，拉到一半是盖在原图上。")),
          group(
            "曲线",
            field("中间调", mid.input, mid.out),
            field("对比", contrast.input, contrast.out),
            hint("中间调往左是压暗（重量感）、往右是提亮（轻盈）；对比往正走是加硬（图形感），往负走是压平（雾感）。"),
          ),
          group("锚色", presetBox, invertBtn, hint("六组预置是六对锚色 + 六条不同的曲线。同一对锚色，曲线不同就是完全不同的调子。")),
          group(
            "保留原色",
            field("保留原色", keep.input, keep.out),
            hint("0 是纯双色（只剩两个锚色之间的色带），100 是只压明暗、几乎不改色。"),
          ),
          group("输出格式", formatBox, qualityField),
          group("结果", info),
          group("带走", exportBtn, resetBtn),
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
