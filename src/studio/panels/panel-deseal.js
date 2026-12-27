import { field, formatSeg, ghostBtn, group, hint, primaryBtn, slider, statRow } from "../controls.js";
import { el } from "../../ui/dom.js";
import { currentCanvas } from "../workspace.js";
import { DEFAULT, deseal, detect, isIdentity, normalize, hueSpanOf, satMinOf } from "../../core/deseal.js";

const W = 260;
const H = 168;
const DEMO = { ...DEFAULT, amount: 100 };

/**
 * 小样：左边一颗红章压在纸上、压住两行字；右半用同一块源像素去章。
 * 两半取同一块源，才看得出「章没了、纸回来了、字还在」这三件事同时成立。
 */
function paintSample(canvas, o) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  const img = ctx.createImageData(W, H);
  const d = img.data;
  const half = W >> 1;

  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4;
      // 纸：米白，带一点纸纹
      let v = 236 - ((x * 5 + y * 11) % 6);
      // 三行「字」
      const row = y % 34;
      if (row >= 8 && row < 14 && x % 17 < 10) v = 46;
      if (row >= 20 && row < 25 && x % 23 < 14) v = 62;
      d[i] = v;
      d[i + 1] = v;
      d[i + 2] = v - 2;
      d[i + 3] = 255;
    }
  }

  // 盖一颗章（圆环 + 五角星轮廓，画在左半靠中间偏右的位置，压住两行字）
  const cx = half - 34;
  const cy = H >> 1;
  const seal = (px, py) => {
    const dx = px - cx;
    const dy = py - cy;
    const r = Math.sqrt(dx * dx + dy * dy);
    if (r > 40) return 0;
    // 外环
    if (r > 33 && r < 38) return 1;
    // 中间五角星的轮廓：用角度与半径凑一个近似的星形描边
    const a = Math.atan2(dy, dx) + Math.PI / 2;
    const k = 5;
    const t = ((a / (Math.PI * 2)) * k + 0.5) % 1;
    const star = 0.5 + 0.5 * Math.cos((t - 0.5) * Math.PI * 2);
    const sr = 8 + 18 * star;
    if (Math.abs(r - sr) < 3.2) return 1;
    return 0;
  };
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < half; x++) {
      if (!seal(x, y)) continue;
      const i = (y * W + x) * 4;
      // 章是半透明的膜：红几乎不动，绿蓝被压到一半
      d[i] = d[i] * 0.98 + 5;
      d[i + 1] = d[i + 1] * 0.5;
      d[i + 2] = d[i + 2] * 0.5;
    }
  }

  // 右半：拷同一块源像素（章所在的那块），跑一遍去章，再贴回右半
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
  const out = deseal(buf, half, H, o);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < half; x++) {
      const to = (y * W + half + x) * 4;
      const from = (y * half + x) * 4;
      d[to] = buf[from];
      d[to + 1] = buf[from + 1];
      d[to + 2] = buf[from + 2];
    }
  }

  // 中缝
  for (let y = 0; y < H; y++) {
    const i = (y * W + half) * 4;
    d[i] = 246;
    d[i + 1] = 246;
    d[i + 2] = 246;
  }
  ctx.putImageData(img, 0, 0);
  return out;
}

export function desealPanel(ws) {
  return {
    title: "去红章",
    desc: "抹掉扫描件上的红色印章，纸和字都留着",
    build() {
      let ds = { ...ws.deseal };
      let quality = 0.92;
      let fmt = "png";
      let stat = null;

      const sample = el("canvas.ck-pic");
      sample.width = W;
      sample.height = H;

      const strengthSlider = slider({
        min: 0,
        max: 100,
        step: 1,
        value: ds.amount,
        format: (v) => (v === 0 ? "不动" : `${v}%`),
        onInput: (v) => {
          ds.amount = v;
          apply();
        },
      });

      const toleranceSlider = slider({
        min: 0,
        max: 100,
        step: 1,
        value: ds.tolerance,
        format: (v) => `色相 ±${hueSpanOf(v).toFixed(0)}°，饱和度 ≥${(satMinOf(v) * 100).toFixed(0)}%`,
        onInput: (v) => {
          ds.tolerance = v;
          apply();
        },
      });

      const liftSlider = slider({
        min: 0,
        max: 100,
        step: 1,
        value: ds.lift,
        format: (v) => (v === 0 ? "只去色不补光" : `补 ${v}%`),
        onInput: (v) => {
          ds.lift = v;
          apply();
        },
      });

      const keepSlider = slider({
        min: 0,
        max: 100,
        step: 1,
        value: ds.keep,
        format: (v) => (v === 0 ? "抹干净" : `留 ${v}%`),
        onInput: (v) => {
          ds.keep = v;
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

      const formatBox = formatSeg(["png", "jpeg", "webp"], fmt, (f) => {
        fmt = f;
        qualityField.hidden = f === "png";
      });
      qualityField.hidden = true;

      const info = el("div.stats");

      const measureBtn = ghostBtn("量一遍", () => {
        measure();
        syncInfo();
        ws.toast(
          stat && stat.seen
            ? `这张图约 ${(stat.ratio * 100).toFixed(1)}% 的像素像印章（透过率 ${(stat.transmit * 100).toFixed(0)}%）`
            : "没找到像印章的像素",
        );
      });

      const exportBtn = primaryBtn("这样导出", () => {
        if (isIdentity(ds)) {
          ws.toast("强度是 0，一点章都没抹，跟直接导出没区别");
          return;
        }
        ws.export({ format: fmt, quality, suffix: "deseal" });
      });

      const resetBtn = ghostBtn("恢复原样", () => {
        Object.assign(ds, DEFAULT);
        syncSliders();
        ws.deseal = { ...ds };
        apply();
      });

      function syncSliders() {
        strengthSlider.set(ds.amount);
        toleranceSlider.set(ds.tolerance);
        liftSlider.set(ds.lift);
        keepSlider.set(ds.keep);
      }

      /** 在缩图上量一遍：多少像素像章、膜有多厚。 */
      function measure() {
        stat = null;
        if (!ws.doc) return;
        const saved = ws.deseal;
        ws.deseal = { ...DEFAULT };
        let src = null;
        try {
          src = currentCanvas(ws, 720);
        } catch {
          src = null;
        }
        ws.deseal = saved;
        if (!src) return;
        const ctx = src.getContext("2d");
        if (!ctx) return;
        const data = ctx.getImageData(0, 0, src.width, src.height).data;
        stat = detect(data, src.width, src.height, ds);
      }

      function syncInfo() {
        const o = normalize(ds);
        const out = paintSample(sample, isIdentity(ds) ? DEMO : o);
        const rows = [
          statRow("状态", isIdentity(ds) ? "未改动" : `抹 ${o.amount}%，留 ${o.keep}%`),
          statRow("认定范围", `色相 ±${hueSpanOf(o.tolerance).toFixed(0)}°，饱和度 ≥${(satMinOf(o.tolerance) * 100).toFixed(0)}%`),
          statRow("补光", o.lift === 0 ? "只去色" : `按膜厚补 ${o.lift}%`),
          statRow(
            "这张图",
            stat ? `约 ${(stat.ratio * 100).toFixed(1)}%（${stat.seen} 像素），膜透过率 ${(stat.transmit * 100).toFixed(0)}%` : "点「量一遍」看看",
          ),
          statRow("输出尺寸", ws.doc ? `${ws.doc.width} × ${ws.doc.height}` : "还没有图"),
        ];
        info.replaceChildren(...rows);
        if (out) sample.hidden = false;
      }

      function apply() {
        ws.deseal = { ...ds };
        syncInfo();
        ws.render();
      }

      function onImage() {
        ds = { ...ws.deseal };
        syncSliders();
        measure();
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
            hint("左边原样，右边去过。章该没了、纸该回到原来的白、压在章下面的字该还在。"),
          ),
          group("强度", strengthSlider.input, strengthSlider.out),
          group(
            "认定范围",
            toleranceSlider.input,
            toleranceSlider.out,
            hint("调到刚好只认这颗章。调太大，粉色的花、红木家具、嘴唇都会跟着掉色；调太小，淡的印泥又抹不掉。"),
          ),
          group(
            "补光",
            liftSlider.input,
            liftSlider.out,
            hint("章是一层吸光的膜，抹掉颜色后底下会比周围的纸暗一截。按量出来的膜厚补回去，纸才是同一张纸。"),
          ),
          group(
            "保留",
            keepSlider.input,
            keepSlider.out,
            hint("要留「痕迹」就调这里：钢印压痕、纸上的凹凸留着，只把红色拿掉。"),
          ),
          group("量一遍", measureBtn, hint("按当前参数在缩图上数一遍：多少像素像章、膜有多厚。只统计、不改图。")),
          group("输出格式", formatBox, qualityField, hint("默认 PNG：印章边缘过渡很窄，JPEG 会在这圈重新造出彩边。")),
          group("结果", info),
          group(
            "带走",
            exportBtn,
            resetBtn,
            hint("章压住的字能救回来，被章整块盖死的地方救不回来 —— 那里一开始就没有信息。"),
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
