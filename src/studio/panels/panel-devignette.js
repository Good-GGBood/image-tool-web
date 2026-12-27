import { field, formatSeg, ghostBtn, group, hint, primaryBtn, slider, statRow } from "../controls.js";
import { el } from "../../ui/dom.js";
import { currentCanvas } from "../workspace.js";
import {
  BANDS,
  DEFAULT,
  devignette,
  isIdentity,
  normalize,
  profileCurve,
  readProfile,
} from "../../core/devignette.js";

const W = 260;
const H = 168;
const DEMO = { ...DEFAULT, amount: 100 };

/**
 * 小样：一张「有点暗角」的图 —— 中心亮、四角掉到六成，再叠一块渐变背景当内容。
 * 左半原样、右半去过暗角。
 */
function paintSample(canvas, o) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  const img = ctx.createImageData(W, H);
  const d = img.data;
  const half = W >> 1;
  const cx = (W - 1) / 2;
  const cy = (H - 1) / 2;
  const diag = Math.hypot(cx, cy);

  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4;
      const r = Math.hypot(x - cx, y - cy) / diag;
      const fall = 1 - 0.42 * Math.pow(r, 2.1);
      const base = 96 + (x / W) * 40 + (y / H) * 22;
      d[i] = Math.round(base * fall);
      d[i + 1] = Math.round((base + 8) * fall);
      d[i + 2] = Math.round((base + 22) * fall * (1 + 0.1 * r));
      d[i + 3] = 255;
    }
  }

  const buf = new Uint8ClampedArray(half * H * 4);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < half; x++) {
      const from = (y * W + half + x) * 4;
      const to = (y * half + x) * 4;
      buf[to] = d[from];
      buf[to + 1] = d[from + 1];
      buf[to + 2] = d[from + 2];
      buf[to + 3] = 255;
    }
  }
  const out = devignette(buf, half, H, o);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < half; x++) {
      const to = (y * W + half + x) * 4;
      const from = (y * half + x) * 4;
      d[to] = buf[from];
      d[to + 1] = buf[from + 1];
      d[to + 2] = buf[from + 2];
    }
  }
  for (let y = 0; y < H; y++) {
    const i = (y * W + half) * 4;
    d[i] = 250;
    d[i + 1] = 250;
    d[i + 2] = 250;
  }
  ctx.putImageData(img, 0, 0);
  return out;
}

/** 量真实图片的环带曲线：横轴半径，纵轴相对中心亮度。 */
function paintCurve(canvas, profile, curve) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const w = canvas.width;
  const h = canvas.height;
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = "#11151f";
  ctx.fillRect(0, 0, w, h);

  ctx.strokeStyle = "rgba(255,255,255,.12)";
  ctx.lineWidth = 1;
  for (let k = 1; k < 4; k++) {
    const y = (h * k) / 4;
    ctx.beginPath();
    ctx.moveTo(0, y + 0.5);
    ctx.lineTo(w, y + 0.5);
    ctx.stroke();
  }

  if (!profile) {
    ctx.fillStyle = "rgba(255,255,255,.35)";
    ctx.font = "11px system-ui, sans-serif";
    ctx.fillText("载一张图就能量出暗角", 10, h / 2 + 4);
    return;
  }

  const ref = curve && curve.ref > 0 ? curve.ref : 1;
  const px = (i) => (i / (BANDS - 1)) * (w - 2) + 1;
  const py = (v) => h - 4 - (v / (ref * 1.15)) * (h - 8);

  // 实测环带点
  ctx.fillStyle = "rgba(120,200,255,.85)";
  for (let i = 0; i < BANDS; i++) {
    if (!profile.valid[i]) continue;
    ctx.beginPath();
    ctx.arc(px(i), py(profile.luma[i]), 2.2, 0, Math.PI * 2);
    ctx.fill();
  }

  // 拟合曲线
  if (curve && curve.luma) {
    ctx.strokeStyle = "#ffb347";
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    for (let i = 0; i < BANDS; i++) {
      const u = Math.pow(i / (BANDS - 1), 1);
      const v = curve.luma[0] + curve.luma[1] * Math.pow(u, 1) + curve.luma[2] * Math.pow(u, 2);
      const x = px(i);
      const y = py(v);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
  }

  ctx.fillStyle = "rgba(255,255,255,.42)";
  ctx.font = "10px system-ui, sans-serif";
  ctx.fillText("中心", 3, h - 2);
  ctx.textAlign = "right";
  ctx.fillText("四角", w - 3, h - 2);
  ctx.textAlign = "left";
}

export function devignettePanel(ws) {
  return {
    title: "去暗角",
    desc: "把镜头和附件带来的「越靠边越暗」量出来除掉：逐环带统计中间调、拟合一条衰减曲线，再按通道补回去。",
    build() {
      let dv = { ...ws.devignette };
      let fmt = "jpeg";
      let quality = 0.92;
      let profile = null;
      let curve = null;

      const sample = el("canvas.px-pic");
      sample.width = W;
      sample.height = H;
      const curveCanvas = el("canvas.dv-curve");
      curveCanvas.width = 230;
      curveCanvas.height = 88;

      const amountSlider = slider({
        min: 0,
        max: 100,
        step: 1,
        value: dv.amount,
        format: (v) => (v === 0 ? "不动" : `${v}%`),
        onInput: (v) => {
          dv.amount = v;
          apply();
        },
      });

      const powerSlider = slider({
        min: 0.5,
        max: 4,
        step: 0.1,
        value: dv.power,
        format: (v) => `r^${v.toFixed(1)}`,
        onInput: (v) => {
          dv.power = v;
          remeasure();
          apply();
        },
      });

      const tintSlider = slider({
        min: 0,
        max: 100,
        step: 1,
        value: dv.tint,
        format: (v) => (v === 0 ? "只补亮度" : v === 100 ? "各通道分开补" : `${v}%`),
        onInput: (v) => {
          dv.tint = v;
          apply();
        },
      });

      const hotspotSlider = slider({
        min: 0,
        max: 100,
        step: 1,
        value: dv.hotspot,
        format: (v) => (v === 0 ? "不区分" : `${v}%`),
        onInput: (v) => {
          dv.hotspot = v;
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

      const qualityField = field("质量", qualitySlider.input, qualitySlider.out);

      const formatBox = formatSeg(["jpeg", "png", "webp"], fmt, (f) => {
        fmt = f;
        qualityField.hidden = f === "png";
      });

      const info = el("div.stats");

      const measureBtn = ghostBtn("重新量一次", () => {
        remeasure();
        syncInfo();
        ws.render();
        ws.toast(profile ? "已按当前图片重新量过环带" : "先载一张图");
      });

      const exportBtn = primaryBtn("这样导出", () => {
        if (isIdentity(dv)) {
          ws.toast("强度是 0，一点暗角都没补，跟直接导出没区别");
          return;
        }
        ws.export({ format: fmt, quality, suffix: "devignette" });
      });

      const resetBtn = ghostBtn("恢复原样", () => {
        Object.assign(dv, DEFAULT);
        syncSliders();
        ws.devignette = { ...dv };
        remeasure();
        apply();
      });

      function syncSliders() {
        amountSlider.set(dv.amount);
        powerSlider.set(dv.power);
        tintSlider.set(dv.tint);
        hotspotSlider.set(dv.hotspot);
      }

      /** 从当前画布（不含去暗角本身）量环带分布，画曲线。 */
      function remeasure() {
        profile = null;
        curve = null;
        if (!ws.doc) {
          paintCurve(curveCanvas, null, null);
          return;
        }
        const saved = ws.devignette;
        ws.devignette = { ...DEFAULT };
        let src = null;
        try {
          src = currentCanvas(ws, 720);
        } catch {
          src = null;
        }
        ws.devignette = saved;
        if (!src) {
          paintCurve(curveCanvas, null, null);
          return;
        }
        const ctx = src.getContext("2d");
        const data = ctx.getImageData(0, 0, src.width, src.height).data;
        profile = readProfile(data, src.width, src.height);
        curve = profileCurve(profile, dv.power);
        paintCurve(curveCanvas, profile, curve);
      }

      function syncInfo() {
        const o = normalize(dv);
        const out = paintSample(sample, isIdentity(dv) ? DEMO : o);
        const rows = [
          statRow("状态", isIdentity(dv) ? "未改动" : `补 ${o.amount}%`),
          statRow("衰减形状", `亮度 ∝ r^${o.power.toFixed(1)}`),
          statRow("色偏处理", o.tint === 0 ? "只补亮度" : o.tint === 100 ? "三通道各补各的" : `亮度 ${100 - o.tint}% + 通道 ${o.tint}%`),
          statRow("角落增益", out && out.corner !== 1 ? `×${out.corner.toFixed(2)}` : "×1.00"),
          statRow("中心增益", out && out.center ? `×${out.center.toFixed(2)}` : "×1.00"),
          statRow("输出尺寸", ws.doc ? `${ws.doc.width} × ${ws.doc.height}` : "还没有图"),
        ];
        info.replaceChildren(...rows);
      }

      function apply() {
        ws.devignette = { ...dv };
        syncInfo();
        ws.render();
      }

      function onImage() {
        dv = { ...ws.devignette };
        syncSliders();
        remeasure();
        syncInfo();
      }

      const offLoad = ws.on("load", onImage);
      const offSelect = ws.on("select", onImage);
      const offHistory = ws.on("history", onImage);

      syncSliders();
      remeasure();
      syncInfo();

      return {
        nodes: [
          group(
            "小样",
            sample,
            hint("左边原样，右边补过。暗角是「同一片材质越靠边越暗」，所以补完四角该和中心差不多亮。"),
          ),
          group("实测曲线", curveCanvas, hint("蓝点是逐环带量出来的中间调亮度，橙线是拟合的衰减曲线。往下掉的才是镜头造成的。")),
          group("强度", amountSlider.input, amountSlider.out),
          group(
            "衰减形状",
            powerSlider.input,
            powerSlider.out,
            hint("暗角一般是 r² 附近：1 是线性、2 是常见广角、3 以上是很强的桶形暗角。改它会重画上面的曲线。"),
          ),
          group(
            "色偏处理",
            tintSlider.input,
            tintSlider.out,
            hint("广角暗角旁边常跟着一圈偏紫或偏绿。0 只补亮度（快，但色偏留着），100 三通道各补各的（色偏一起修）。"),
          ),
          group(
            "热区保护",
            hotspotSlider.input,
            hotspotSlider.out,
            hint("有些图中心本来就比边缘暗（打了灯、或者是逆光）。拉高它，需要「压暗」的地方就不动了。"),
          ),
          group("重测", measureBtn, hint("换了图、或者裁切过之后点一下：环带是按当前画面的中心与对角线算的。")),
          group("输出格式", formatBox, qualityField),
          group("结果", info),
          group(
            "带走",
            exportBtn,
            resetBtn,
            hint("存 JPEG 时质量抬到 90 以上，四角补亮之后最容易在这一带看出块。"),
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
