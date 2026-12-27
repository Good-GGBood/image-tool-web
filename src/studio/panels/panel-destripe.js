import { field, formatSeg, ghostBtn, group, hint, primaryBtn, seg, slider, statRow } from "../controls.js";
import { el } from "../../ui/dom.js";
import { currentCanvas } from "../workspace.js";
import { AXES, DEFAULT, destripe, detect, isIdentity, normalize, thresholdOf, windowOf } from "../../core/destripe.js";

const W = 260;
const H = 176;
const DEMO = { ...DEFAULT, amount: 100 };

/**
 * 小样：一张「每隔五行就暗一格」的扫描件 —— 左边原样，右半用同一块源像素去条纹。
 * 两半必须取同一块源，才看得出「那些横带没了」而不是「换了一张图」。
 */
function paintSample(canvas, o) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  const img = ctx.createImageData(W, H);
  const d = img.data;
  const half = W >> 1;

  // 造一张干净的「扫描件」：米白纸 + 几片灰底 + 两行小字块
  const clean = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4;
      let r = 238;
      let g = 235;
      let b = 226;
      // 一块浅灰的插图
      if (x > 150 && x < 232 && y > 96 && y < 156) {
        r = 196;
        g = 200;
        b = 205;
      }
      // 两行小字块
      if ((y > 28 && y < 44) || (y > 62 && y < 78)) {
        if (x > 18 && x < 144 && x % 9 < 5) {
          r = 58;
          g = 56;
          b = 52;
        }
      }
      clean[i] = r;
      clean[i + 1] = g;
      clean[i + 2] = b;
      clean[i + 3] = 255;
    }
  }

  // 每 5 行整体压暗 22%：这就是条纹。左右两半都带上，右半再修回来。
  const striped = new Uint8ClampedArray(clean.length);
  for (let y = 0; y < H; y++) {
    const k = y % 5 === 3 ? 0.78 : 1;
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4;
      striped[i] = clean[i] * k;
      striped[i + 1] = clean[i + 1] * k;
      striped[i + 2] = clean[i + 2] * k;
      striped[i + 3] = 255;
    }
  }
  d.set(striped);

  // 右半：拷同一块源像素跑一遍去条纹
  const buf = new Uint8ClampedArray(half * H * 4);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < half; x++) {
      const from = (y * W + x) * 4;
      const to = (y * half + x) * 4;
      buf[to] = striped[from];
      buf[to + 1] = striped[from + 1];
      buf[to + 2] = striped[from + 2];
      buf[to + 3] = 255;
    }
  }
  const out = destripe(buf, half, H, o);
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

export function destripePanel(ws) {
  return {
    title: "去条纹",
    desc: "扫描仪、复印机留下的横纹竖纹：逐行量出偏了多少，再逐行乘回去",
    build() {
      let ds = { ...ws.destripe };
      let quality = 0.9;
      let fmt = "png";
      let stat = null;

      const sample = el("canvas.ck-pic");
      sample.width = W;
      sample.height = H;

      const amountSlider = slider({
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

      const windowSlider = slider({
        min: 5,
        max: 60,
        step: 1,
        value: ds.window,
        format: (v) => `跨 ${v}% 的行（短边）`,
        onInput: (v) => {
          ds.window = v;
          apply();
        },
      });

      const thresholdSlider = slider({
        min: 0,
        max: 100,
        step: 1,
        value: ds.threshold,
        format: (v) => (v === 0 ? "只要差一点就修" : `偏 ${(thresholdOf(v) * 100).toFixed(1)}% 以上才修`),
        onInput: (v) => {
          ds.threshold = v;
          apply();
        },
      });

      const limitSlider = slider({
        min: 0,
        max: 60,
        step: 1,
        value: ds.limit,
        format: (v) => `最多补 ${v}%`,
        onInput: (v) => {
          ds.limit = v;
          apply();
        },
      });

      const axisBox = seg(AXES, ds.axis, (a) => {
        ds.axis = a;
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
          syncInfo();
        },
      });

      const qualityField = field("质量", qualitySlider.input, qualitySlider.out);

      const formatBox = formatSeg(["png", "jpeg", "webp"], fmt, (f) => {
        fmt = f;
        qualityField.hidden = f === "png";
      });
      qualityField.hidden = fmt === "png";

      const info = el("div.stats");

      const measureBtn = ghostBtn("量一遍", () => {
        measure();
        syncInfo();
        ws.toast(
          stat
            ? `查到 ${stat.lines} 条${ds.axis === "col" ? "竖" : "横"}纹，最重的一行偏 ${(Math.abs(stat.worst) * 100).toFixed(1)}%`
            : "还没载图",
        );
      });

      const exportBtn = primaryBtn("这样导出", () => {
        if (isIdentity(ds)) {
          ws.toast("强度是 0，一条纹都没动，跟直接导出没区别");
          return;
        }
        ws.export({ format: fmt, quality, suffix: "destripe" });
      });

      const resetBtn = ghostBtn("恢复原样", () => {
        Object.assign(ds, DEFAULT);
        syncSliders();
        ws.destripe = { ...ds };
        apply();
      });

      function syncSliders() {
        amountSlider.set(ds.amount);
        windowSlider.set(ds.window);
        thresholdSlider.set(ds.threshold);
        limitSlider.set(ds.limit);
        axisBox.set(ds.axis);
      }

      /** 在缩图上量一遍：这张图有多少条、最重的一条有多重。 */
      function measure() {
        stat = null;
        if (!ws.doc) return;
        const saved = ws.destripe;
        ws.destripe = { ...DEFAULT };
        let src = null;
        try {
          src = currentCanvas(ws, 900);
        } catch {
          src = null;
        }
        ws.destripe = saved;
        if (!src) return;
        const ctx = src.getContext("2d");
        if (!ctx) return;
        const shot = ctx.getImageData(0, 0, src.width, src.height);
        stat = detect(shot.data, src.width, src.height, ds);
      }

      function syncInfo() {
        const o = normalize(ds);
        const out = paintSample(sample, isIdentity(ds) ? DEMO : o);
        const rows = [
          statRow("状态", isIdentity(ds) ? "未改动" : `补 ${o.amount}%`),
          statRow("方向", o.axis === "col" ? "纵向条纹（竖着走）" : "横向条纹（横着走）"),
          statRow("基准窗口", `跨 ${windowOf(o.window, lineCount())} 行取中位数`),
          statRow("判定门槛", `偏 ${(thresholdOf(o.threshold) * 100).toFixed(1)}% 以上才动手`),
          statRow("幅度上限", `最多补 ${o.limit}%（挡住整行的内容）`),
          statRow(
            "这张图",
            stat
              ? `约 ${stat.lines} 条，最重 ${(Math.abs(stat.worst) * 100).toFixed(1)}%`
              : "点「量一遍」看看",
          ),
          statRow("输出尺寸", ws.doc ? `${ws.doc.width} × ${ws.doc.height}` : "还没有图"),
        ];
        info.replaceChildren(...rows);
        if (out) sample.hidden = false;
      }

      function lineCount() {
        if (!ws.doc) return H;
        return ds.axis === "col" ? ws.doc.width : ws.doc.height;
      }

      function apply() {
        ws.destripe = { ...ds };
        syncInfo();
        ws.render();
      }

      function onImage() {
        ds = { ...ws.destripe };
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
            hint("左边是带条纹的，右边修过的。横带该消失，纸的米色和字的深浅要原样留着。"),
          ),
          group(
            "条纹方向",
            axisBox,
            hint("扫描仪的传感器是一排一排读的，脏了、老化了就出横向条纹；复印机的进纸辊不圆，出的是纵向的。选错方向一点都修不掉。"),
          ),
          group("强度", amountSlider.input, amountSlider.out, hint("补多少。条纹明显的图可以拉满，只想去掉一点淡淡纱蒙的调到五六成。")),
          group(
            "基准窗口",
            windowSlider.input,
            windowSlider.out,
            hint("拿多长一段的「正常亮度」当参照。取中位数，条纹本身占不到一半就拽不动它。窗口太短会跟条纹一起起伏，太长会跟不上真实的光照变化。"),
          ),
          group(
            "判定门槛",
            thresholdSlider.input,
            thresholdSlider.out,
            hint("偏得比这个少的行不动。调到最左边会把整张图每一行的细微差异都当条纹修，画面会变得很平。"),
          ),
          group(
            "幅度上限",
            limitSlider.input,
            limitSlider.out,
            hint("一行偏得比这个还多，多半是内容（表格线、下划线、横贯全幅的暗边），不是条纹，不补。"),
          ),
          group("输出格式", formatBox, qualityField, hint("默认 PNG：JPEG 的 8×8 块会在修完之后自己造出一层新的网格。")),
          group("结果", info, measureBtn),
          group(
            "带走",
            exportBtn,
            resetBtn,
            hint("条纹是「整行一起偏」，跟噪点、网点都不同。这张图如果还有颗粒，先用「降噪」清一遍再来修条纹。"),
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
