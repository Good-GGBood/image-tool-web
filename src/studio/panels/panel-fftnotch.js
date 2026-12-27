import { field, formatSeg, ghostBtn, group, hint, primaryBtn, slider, statRow } from "../controls.js";
import { el } from "../../ui/dom.js";
import { DEFAULT, MAX_PERIOD, MIN_PERIOD, analyze, describe, fftnotch, isIdentity, normalize } from "../../core/fftnotch.js";
import { currentCanvas } from "../workspace.js";

const W = 264;
const H = 178;
const DEMO = { ...DEFAULT, amount: 100 };

/** 小样：一张有明暗过渡的「照片」，上面压着走纸条纹 + 斜向摩尔纹，左半原样、右半滤过。 */
function paintSample(canvas, o) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  const img = ctx.createImageData(W, H);
  const d = img.data;
  const half = W >> 1;

  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4;
      const dx = (x - W * 0.44) / (W * 0.46);
      const dy = (y - H * 0.5) / (H * 0.58);
      const face = Math.max(0, 1 - Math.sqrt(dx * dx + dy * dy));
      const base = 104 + (x / W) * 40 + (y / H) * 14 + face * 42;
      // 走纸条纹：每 7 px 一条，横向整条偏亮 —— 扫描件最常见的那种
      const stripe = 13 * Math.cos((2 * Math.PI * x) / 7);
      // 斜向摩尔纹：纱窗 / 网格压在传感器上
      const moire = 9 * Math.cos((2 * Math.PI * (x + y * 2)) / 13);
      const v = base + stripe + moire;
      d[i] = v + face * 8;
      d[i + 1] = v + face * 3;
      d[i + 2] = v;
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
  const out = fftnotch(buf, half, H, o);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < half; x++) {
      const to = (y * W + half + x) * 4;
      const from = (y * half + x) * 4;
      d[to] = buf[from];
      d[to + 1] = buf[from + 1];
      d[to + 2] = buf[from + 2];
    }
    const i = (y * W + half) * 4;
    d[i] = 250;
    d[i + 1] = 250;
    d[i + 2] = 250;
  }
  ctx.putImageData(img, 0, 0);
  return out;
}

export function fftnotchPanel(ws) {
  return {
    title: "频域陷波",
    desc: "掐掉扫描件、抄板、手机频闪留下的周期性干扰：不管条纹是横的、竖的还是斜的，只要它在整幅图上节奏一致，就去频率域里把它那根尖峰削掉。",
    build() {
      let fs = { ...ws.fftnotch };
      let fmt = "png";
      let quality = 0.92;

      const sample = el("canvas.px-pic");
      sample.width = W;
      sample.height = H;

      const amountSlider = slider({
        min: 0,
        max: 100,
        step: 1,
        value: fs.amount,
        format: (v) => (v === 0 ? "不动" : `${v}%`),
        onInput: (v) => {
          fs.amount = v;
          apply();
        },
      });

      const sensSlider = slider({
        min: 0,
        max: 100,
        step: 1,
        value: fs.sensitivity,
        format: (v) => `${v}`,
        onInput: (v) => {
          fs.sensitivity = v;
          apply();
        },
      });

      const periodSlider = slider({
        min: MIN_PERIOD,
        max: 64,
        step: 1,
        value: fs.minPeriod,
        format: (v) => `${v} 像素以上`,
        onInput: (v) => {
          fs.minPeriod = v;
          apply();
        },
      });

      const spikesSlider = slider({
        min: 1,
        max: 24,
        step: 1,
        value: fs.maxSpikes,
        format: (v) => `最多 ${v} 处`,
        onInput: (v) => {
          fs.maxSpikes = v;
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
        },
      });

      const formatBox = formatSeg(["png", "jpeg", "webp"], fmt, (f) => {
        fmt = f;
        qualityField.hidden = f === "png";
      });

      const info = el("div.stats");

      const exportBtn = primaryBtn("这样导出", () => {
        if (isIdentity(fs)) {
          ws.toast("强度是 0，一个频率都没削，跟直接导出没区别");
          return;
        }
        ws.export({ format: fmt, quality, suffix: "fftnotch" });
      });

      const resetBtn = ghostBtn("归零", () => {
        Object.assign(fs, DEFAULT);
        syncSliders();
        ws.fftnotch = { ...fs };
        apply();
      });

      const qualityField = field("质量", qualitySlider.input, qualitySlider.out);
      qualityField.hidden = fmt === "png";

      function syncSliders() {
        amountSlider.set(fs.amount);
        sensSlider.set(fs.sensitivity);
        periodSlider.set(fs.minPeriod);
        spikesSlider.set(fs.maxSpikes);
      }

      /** 在**当前画面**上做一次分析 —— 强度拉满之后这个数会掉到 0，正好当验收用。 */
      function scan() {
        if (!ws.doc) return null;
        const canvas = currentCanvas(ws, 320);
        if (!canvas || !canvas.width) return null;
        const data = canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height).data;
        return analyze(data, canvas.width, canvas.height, {
          ...normalize(fs),
          // 读数要看得见全部候选，否则强度拉高时读数是 0、看不出「本来有几处」
          amount: 0,
        });
      }

      function syncInfo() {
        const o = normalize(fs);
        paintSample(sample, isIdentity(fs) ? DEMO : o);
        const r = scan();
        const rows = [
          statRow("状态", describe(fs)),
          statRow("当前画面", r ? `${r.width} × ${r.height}` : "还没有图"),
          statRow(
            "检出干扰",
            r ? (r.peaks.length ? `${r.peaks.length} 处` : "没有周期性干扰") : "—",
          ),
        ];
        if (r && r.peaks.length) {
          const top = r.peaks[0];
          rows.push(
            statRow(
              "最强的一处",
              `周期 ${top.period.toFixed(1)} px · 方向 ${top.angle.toFixed(0)}°`,
            ),
          );
          rows.push(statRow("高出平均", `${Math.exp(top.score).toFixed(0)} 倍`));
        }
        if (r && r.stride > 1) {
          rows.push(statRow("分析步长", `每 ${r.stride} 像素取样（图太大）`));
        }
        info.replaceChildren(...rows);
      }

      function apply() {
        ws.fftnotch = { ...fs };
        syncInfo();
        ws.render();
      }

      function onImage() {
        fs = { ...ws.fftnotch };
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
            hint("左边原样，右边滤过。横条是走纸条纹，斜纹是网格摩尔纹 —— 两种方向不同、节奏不同的干扰可以一起削掉。"),
          ),
          group("强度", amountSlider.input, amountSlider.out),
          group(
            "灵敏度",
            sensSlider.input,
            sensSlider.out,
            hint("往右更敢下手：门槛从「要比整片频谱平均亮一千万倍」松到「亮二十倍」。误删了细节就往左收。"),
          ),
          group(
            "最短周期",
            periodSlider.input,
            periodSlider.out,
            hint("比这个更密的波动当纹理（发丝、布纹、织物），不当干扰。填小了会去削细节。"),
          ),
          group(
            "最多几处",
            spikesSlider.input,
            spikesSlider.out,
            hint("一张图上同时存在几种周期的干扰都能分开削，逐个峰值处理。"),
          ),
          group("输出格式", formatBox, qualityField),
          group("结果", info),
          group(
            "带走",
            exportBtn,
            resetBtn,
            hint("干涉条纹是硬边的高频，重压成 JPEG 会再压出花来，一般选 PNG。"),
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
