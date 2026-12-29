import { field, formatSeg, ghostBtn, group, hint, primaryBtn, slider, statRow } from "../controls.js";
import { el } from "../../ui/dom.js";
import {
  DEFAULT,
  MAX_WIDTH,
  dustThresholdOf,
  isIdentity,
  minRunOf,
  normalize,
  thresholdOf,
  descratch,
} from "../../core/descratch.js";

const SAMPLE = 236;
const SAMPLE_H = 132;

/**
 * 小样：左半原样、右半修完。
 * 画面里放三样东西 —— 两道竖直亮线（贯穿整幅，典型划痕）、几个孤立白点（灰尘）、
 * 外加一条真实的竖直边（门框），它必须留着：修划痕最容易误伤的就是这种边。
 */
function paintSample(canvas, o) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const img = ctx.createImageData(SAMPLE, SAMPLE_H);
  const d = img.data;
  const half = SAMPLE >> 1;
  const scratchX = [14, 15];
  const borderX = 96;
  const dust = [
    [40, 26],
    [58, 72],
    [30, 104],
    [78, 44],
    [52, 118],
  ];
  // 灰尘点各占一个像素：判据是「比八个邻居都亮出一截」，2×2 的白块里每个点都有同样亮的邻居，
  // 谁也不算极值 —— 真实扫描件上值得修的就是这种一到两像素的孤立点。
  const isDust = (x, y) => dust.some(([dx, dy]) => dx === x && dy === y);
  for (let y = 0; y < SAMPLE_H; y++) {
    for (let x = 0; x < SAMPLE; x++) {
      const i = (y * SAMPLE + x) * 4;
      // 底子：一片有点起伏的旧照片
      const wave = 9 * Math.sin((x * Math.PI * 2) / 52) + 6 * Math.cos((y * Math.PI * 2) / 38);
      let r = 178 + wave;
      let g = 164 + wave * 0.94;
      let b = 146 + wave * 0.86;
      if (x >= borderX) {
        // 门框：一条真实的竖直边，明暗差很大，两侧各自是同一片
        r -= 96;
        g -= 92;
        b -= 88;
      }
      if (scratchX.includes(x)) {
        r += 62;
        g += 58;
        b += 54;
      }
      if (isDust(x, y)) {
        r = 246;
        g = 246;
        b = 244;
      }
      d[i] = r;
      d[i + 1] = g;
      d[i + 2] = b;
      d[i + 3] = 255;
    }
  }
  const full = d.slice(0);
  if (!isIdentity(o)) descratch(d, SAMPLE, SAMPLE_H, o);
  // 修完的结果要另存一份：下面写回时目标就是 d 本身，边读边写会读到刚写进去的数
  const proc = d.slice(0);
  // 左右两半显示的是同一块内容：左半原样、右半修完。
  // 两半都取源图左边那 half 列，不然比的是两个不同的地方。
  const k = isIdentity(o) ? 0.62 : 1;
  const out = img.data;
  for (let y = 0; y < SAMPLE_H; y++) {
    for (let x = 0; x < half; x++) {
      const from = (y * SAMPLE + x) * 4;
      const li = (y * SAMPLE + x) * 4;
      const ri = (y * SAMPLE + half + x) * 4;
      out[li] = full[from] * k;
      out[li + 1] = full[from + 1] * k;
      out[li + 2] = full[from + 2] * k;
      out[ri] = proc[from] * k;
      out[ri + 1] = proc[from + 1] * k;
      out[ri + 2] = proc[from + 2] * k;
    }
    const m = (y * SAMPLE + half) * 4;
    out[m] = 250;
    out[m + 1] = 250;
    out[m + 2] = 250;
  }
  for (let i = 3; i < out.length; i += 4) out[i] = 255;
  ctx.putImageData(img, 0, 0);
}

export function descratchPanel(ws) {
  return {
    title: "划痕修复",
    desc: "扫描的老照片上那道竖直白线、那些小白点：按「又细又长」的形状认出来，横向补平。旁边的门框、柱子不会被动。",
    build() {
      // 面板里存原始数值域（跟滑杆一致），只在显示层调 normalize
      let ds = { ...ws.descratch };
      let fmt = "jpeg";
      let quality = 0.92;

      const sample = el("canvas.px-pic");
      sample.width = SAMPLE;
      sample.height = SAMPLE_H;

      const strengthSlider = slider({
        min: 0,
        max: 100,
        step: 1,
        value: ds.strength,
        format: (v) => (v === 0 ? "不修" : `${v}%`),
        onInput: (v) => {
          ds.strength = v;
          apply();
        },
      });

      const toleranceSlider = slider({
        min: 0,
        max: 100,
        step: 1,
        value: ds.tolerance,
        format: (v) => (v < 25 ? "很敏感" : v > 70 ? "很保守" : `阈值 ${thresholdOf(v).toFixed(0)}`),
        onInput: (v) => {
          ds.tolerance = v;
          apply();
        },
      });

      const widthSlider = slider({
        min: 1,
        max: MAX_WIDTH,
        step: 1,
        value: ds.width,
        format: (v) => `${v} 像素宽`,
        onInput: (v) => {
          ds.width = v;
          apply();
        },
      });

      const lengthSlider = slider({
        min: 5,
        max: 100,
        step: 1,
        value: ds.length,
        format: (v) => runLabel(v),
        onInput: (v) => {
          ds.length = v;
          apply();
        },
      });

      const dustSlider = slider({
        min: 0,
        max: 100,
        step: 1,
        value: ds.dust,
        format: (v) => (v === 0 ? "不找" : `${v}%`),
        onInput: (v) => {
          ds.dust = v;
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
        if (isIdentity(ds)) {
          ws.toast("强度是 0，一个像素都没修，跟直接导出没区别");
          return;
        }
        ws.export({ format: fmt, quality, suffix: "descratch" });
      });

      const resetBtn = ghostBtn("恢复原样", () => {
        Object.assign(ds, DEFAULT);
        syncSliders();
        ws.descratch = { ...ds };
        apply();
      });

      const qualityField = field("质量", qualitySlider.input, qualitySlider.out);

      function runLabel(v) {
        const h = ws.doc?.height ?? 1000;
        const px = minRunOf(v, h);
        return `至少 ${px} 像素${ws.doc ? "" : "（按 1000 高估）"}`;
      }

      function dustLabel(v) {
        if (v === 0) return "不找";
        const thr = dustThresholdOf(normalize(ds).tolerance) * (0.4 + (v / 100) * 1.6);
        return `差 ${thr.toFixed(1)} 级就抹`;
      }

      function syncSliders() {
        strengthSlider.set(ds.strength);
        toleranceSlider.set(ds.tolerance);
        widthSlider.set(ds.width);
        lengthSlider.set(ds.length);
        dustSlider.set(ds.dust);
      }

      function syncInfo() {
        paintSample(sample, ds);
        const o = normalize(ds);
        info.replaceChildren(
          statRow("状态", isIdentity(ds) ? "未改动" : `修 ${o.strength}%`),
          statRow("划痕阈值", `${thresholdOf(o.tolerance).toFixed(1)} 级（离两侧差这么多才算）`),
          statRow("最短长度", runLabel(o.length)),
          statRow("灰尘", dustLabel(o.dust)),
          statRow("最宽", `${o.width} 像素`),
          statRow("输出尺寸", ws.doc ? `${ws.doc.width} × ${ws.doc.height}` : "还没有图"),
        );
      }

      function apply() {
        ws.descratch = { ...ds };
        syncInfo();
        ws.render();
      }

      function onImage() {
        ds = { ...ws.descratch };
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
          group("小样", sample, hint("左半原样，右半修过：那道竖线和小白点没了，右边那条门框（颜色差很大的竖边）还在。")),
          group(
            "修多少",
            strengthSlider.input,
            strengthSlider.out,
            hint("半强度是「补一半」—— 把补进来的颜色和原来的划痕混一半，痕迹变淡但不消失。底片太脆的时候用得着。"),
          ),
          group(
            "认得多严",
            toleranceSlider.input,
            toleranceSlider.out,
            hint("容差越大越保守：要离两侧高出更多才算划痕。划痕很淡就往下调，误伤真实的细线就往上调。"),
          ),
          group(
            "多宽多长",
            field("最大划痕宽度", widthSlider.input, widthSlider.out),
            field("最短划痕长度", lengthSlider.input, lengthSlider.out),
            hint("宽度是划痕最多几像素宽 —— 划痕都是细的，再宽就是别的东西，用「修补」更合适。长度决定一根线要连续多长才算，短的那是细节不是划痕。"),
          ),
          group(
            "灰尘",
            dustSlider.input,
            dustSlider.out,
            hint("比八个邻居都亮出一截的小点当灰尘抹掉。调到 0 就只修划痕，不碰点。"),
          ),
          group("输出格式", formatBox, qualityField),
          group("结果", info),
          group(
            "带走",
            exportBtn,
            resetBtn,
            hint("修完用 PNG 存 —— JPEG 会把补平的地方再压出新的块状痕迹，等于白修。"),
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
