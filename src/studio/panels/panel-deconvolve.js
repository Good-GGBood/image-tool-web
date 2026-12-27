import { field, formatSeg, ghostBtn, group, hint, primaryBtn, seg, slider, statRow } from "../controls.js";
import { el } from "../../ui/dom.js";
import { currentCanvas } from "../workspace.js";
import { DEFAULT, MODES, deconvolve, isIdentity, normalize } from "../../core/deconvolve.js";

const W = 260;
const H = 168;
const DEMO = { ...DEFAULT, strength: 100 };

/**
 * 小样：一张「拍糊了」的图 —— 左边原样，右半用同一块源像素去模糊。
 * 两半必须取同一块源，才看得出「字边回来了」而不是「换了一张图」。
 */
function paintSample(canvas, o) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  const img = ctx.createImageData(W, H);
  const d = img.data;
  const half = W >> 1;

  // 先画一张清晰版：三块色片 + 两条细线 + 几个小字块
  const sharp = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4;
      let r = 38;
      let g = 42;
      let b = 52;
      if (x > 22 && x < 78 && y > 30 && y < 96) {
        r = 226;
        g = 208;
        b = 176;
      } else if (x > 96 && x < 128 && y > 46 && y < 122) {
        r = 52;
        g = 96;
        b = 88;
      } else if (x > 146 && x < 236 && y > 88 && y < 132) {
        r = 208;
        g = 86;
        b = 74;
      }
      // 细线：三像素宽的亮条，糊掉之后最容易消失的就是这种
      if (y === 24 || y === 138) {
        r = 240;
        g = 240;
        b = 236;
      }
      // 小字块：4×3 的亮块阵，糊掉会连成一片
      if (x > 12 && x < 62 && y > 108 && y < 126) {
        const on = (x - 12) % 10 < 5 && (y - 108) % 6 < 3;
        if (on) {
          r = 236;
          g = 232;
          b = 220;
        }
      }
      sharp[i] = r;
      sharp[i + 1] = g;
      sharp[i + 2] = b;
      sharp[i + 3] = 255;
    }
  }

  // 左边原样（但也是糊的：这是「待修」那一半）
  const blurred = new Uint8ClampedArray(sharp.length);
  const rad = 3;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      let r = 0;
      let g = 0;
      let b = 0;
      let n = 0;
      for (let dy = -rad; dy <= rad; dy++) {
        const yy = y + dy < 0 ? 0 : y + dy >= H ? H - 1 : y + dy;
        for (let dx = -rad; dx <= rad; dx++) {
          const xx = x + dx < 0 ? 0 : x + dx >= W ? W - 1 : x + dx;
          const j = (yy * W + xx) * 4;
          r += sharp[j];
          g += sharp[j + 1];
          b += sharp[j + 2];
          n++;
        }
      }
      const i = (y * W + x) * 4;
      blurred[i] = r / n;
      blurred[i + 1] = g / n;
      blurred[i + 2] = b / n;
      blurred[i + 3] = 255;
    }
  }

  d.set(blurred);

  // 右半：拷同一块源像素，跑一遍去模糊，再贴回右半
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
  const out = deconvolve(buf, half, H, o);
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

export function deconvolvePanel(ws) {
  return {
    title: "去模糊",
    desc: "把拍糊、抖掉的边缘推回来一点，反推成像时丢掉的高频",
    build() {
      let dc = { ...ws.deconvolve };
      let quality = 0.92;
      let fmt = "jpeg";
      let stat = null;

      const sample = el("canvas.ck-pic");
      sample.width = W;
      sample.height = H;

      const strengthSlider = slider({
        min: 0,
        max: 100,
        step: 1,
        value: dc.strength,
        format: (v) => (v === 0 ? "不动" : `${v}%`),
        onInput: (v) => {
          dc.strength = v;
          apply();
        },
      });

      const radiusSlider = slider({
        min: 1,
        max: 12,
        step: 1,
        value: dc.radius,
        format: (v) => `${v} 像素`,
        onInput: (v) => {
          dc.radius = v;
          apply();
        },
      });

      const angleSlider = slider({
        min: 0,
        max: 180,
        step: 1,
        value: dc.angle,
        format: (v) => `${v}°`,
        onInput: (v) => {
          dc.angle = v;
          apply();
        },
      });

      const iterSlider = slider({
        min: 2,
        max: 40,
        step: 1,
        value: dc.iterations,
        format: (v) => `${v} 轮`,
        onInput: (v) => {
          dc.iterations = v;
          apply();
        },
      });

      const dnSlider = slider({
        min: 0,
        max: 100,
        step: 1,
        value: dc.denoise,
        format: (v) => (v === 0 ? "不预平滑" : `${v}%`),
        onInput: (v) => {
          dc.denoise = v;
          apply();
        },
      });

      const angleField = field("拖影方向", angleSlider.input, angleSlider.out);

      const kindBox = seg(MODES, dc.kind, (k) => {
        dc.kind = k;
        angleField.hidden = k !== "motion";
        apply();
      });
      angleField.hidden = dc.kind !== "motion";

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

      const measureBtn = ghostBtn("量一遍", () => {
        measure();
        syncInfo();
        ws.toast(
          stat
            ? `约 ${((stat.diff / Math.max(1, stat.total)) * 100).toFixed(1)}% 的像素被推动，削顶 ${stat.clip} 个`
            : "还没载图",
        );
      });

      const exportBtn = primaryBtn("这样导出", () => {
        if (isIdentity(dc)) {
          ws.toast("强度是 0，一点都没推，跟直接导出没区别");
          return;
        }
        ws.export({ format: fmt, quality, suffix: "deconvolve" });
      });

      const resetBtn = ghostBtn("恢复原样", () => {
        Object.assign(dc, DEFAULT);
        syncSliders();
        ws.deconvolve = { ...dc };
        apply();
      });

      function syncSliders() {
        strengthSlider.set(dc.strength);
        radiusSlider.set(dc.radius);
        angleSlider.set(dc.angle);
        iterSlider.set(dc.iterations);
        dnSlider.set(dc.denoise);
        kindBox.set(dc.kind);
        angleField.hidden = dc.kind !== "motion";
      }

      /** 在缩图上量一遍：这张图有多少高频可推、推完会削多少顶。 */
      function measure() {
        stat = null;
        if (!ws.doc) return;
        const saved = ws.deconvolve;
        ws.deconvolve = { ...DEFAULT };
        let src = null;
        try {
          src = currentCanvas(ws, 720);
        } catch {
          src = null;
        }
        ws.deconvolve = saved;
        if (!src) return;
        const ctx = src.getContext("2d");
        if (!ctx) return;
        const before = ctx.getImageData(0, 0, src.width, src.height);
        const copy = new Uint8ClampedArray(before.data);
        // 强度是 0 时也照满强度估一遍：否则这张图永远是「0% 被推动」，看不出有多少可推。
        const probe = { ...normalize(dc), strength: 100 };
        const res = deconvolve(copy, src.width, src.height, probe);
        let clip = 0;
        let diff = 0;
        for (let i = 0; i < before.data.length; i += 4) {
          const a = before.data[i];
          const b = copy[i];
          if (b !== a) diff++;
          if ((b === 0 && a > 8) || (b === 255 && a < 247)) clip++;
        }
        stat = { diff, clip, total: before.data.length / 4, ...res };
      }

      function syncInfo() {
        const o = normalize(dc);
        const out = paintSample(sample, isIdentity(dc) ? DEMO : o);
        const rows = [
          statRow("状态", isIdentity(dc) ? "未改动" : `推 ${o.strength}%`),
          statRow("模糊形状", o.kind === "motion" ? `手抖，${o.angle}° 方向` : "失焦，各向同性"),
          statRow("采样半径", `${o.radius} 像素（像差越糊调越大）`),
          statRow("迭代", `${o.iterations} 轮`),
          statRow(
            "这张图",
            stat ? `约 ${((stat.diff / Math.max(1, stat.total)) * 100).toFixed(1)}% 的像素被推动，削顶 ${stat.clip} 个` : "点「量一遍」看看",
          ),
          statRow("输出尺寸", ws.doc ? `${ws.doc.width} × ${ws.doc.height}` : "还没有图"),
        ];
        info.replaceChildren(...rows);
        if (out) sample.hidden = false;
      }

      function apply() {
        ws.deconvolve = { ...dc };
        syncInfo();
        ws.render();
      }

      function onImage() {
        dc = { ...ws.deconvolve };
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
            hint("左边是糊的，右边推过的。细线和小字块该重新分开；推过头会变成一圈白边黑边。"),
          ),
          group(
            "模糊形状",
            kindBox,
            hint("失焦是四面八方一起糊，手抖是沿一个方向拖。选错了只会让画面更脏 —— 反卷积得知道模糊长什么样才推得回来。"),
          ),
          group("强度", strengthSlider.input, strengthSlider.out, hint("推多少。照片本身很干净可以拉高，噪点多的图建议先降到五六成。")),
          group(
            "采样半径",
            radiusSlider.input,
            radiusSlider.out,
            hint("估计原图糊开的宽度。宁小勿大：估大了会把亮的地方推到削顶，变成一片死白。"),
          ),
          group("拖影方向", angleField),
          group(
            "迭代轮数",
            iterSlider.input,
            iterSlider.out,
            hint("理查森–卢西每轮把估计值往观测值靠一步。轮数越多越锐，也越容易把噪点一起拉起来；残差不大时会自己提前收工。"),
          ),
          group(
            "预平滑",
            dnSlider.input,
            dnSlider.out,
            hint("推之前先把噪点压一遍，免得每一轮都把颗粒放大。压太狠会把本来就没多少的细节一起抹掉。"),
          ),
          group("输出格式", formatBox, qualityField, hint("默认 JPEG：去模糊之后画面本来就是硬边，PNG 存下来会很大。")),
          group("结果", info, measureBtn),
          group(
            "带走",
            exportBtn,
            resetBtn,
            hint("反卷积只能救「被抹掉但还在」的信息。整块过曝、彻底失焦的地方推不回来 —— 那里一开始就没有信息。"),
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
