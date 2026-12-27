import { field, formatSeg, ghostBtn, group, hint, primaryBtn, slider, statRow } from "../controls.js";
import { el } from "../../ui/dom.js";
import { DEFAULT, MAX_PERIOD, MIN_PERIOD, descreen, isIdentity, normalize, radiusOf } from "../../core/descreen.js";

const W = 260;
const H = 176;
const DEMO = { ...DEFAULT, amount: 80 };

/**
 * 小样：一张被印出来又扫进去的照片 —— 底色有渐变，上面盖着一层网点。
 * 左半原样、右半去过网纹，中缝一条白线分开。
 */
function paintSample(canvas, o) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const img = ctx.createImageData(W, H);
  const d = img.data;
  const half = W >> 1;
  const p = Math.max(MIN_PERIOD, Math.round(o.period || DEFAULT.period));

  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4;
      // 底图：一张有明暗过渡的照片，中间偏亮一块（当脸），四角压暗
      const dx = (x - W * 0.46) / (W * 0.42);
      const dy = (y - H * 0.48) / (H * 0.5);
      const face = Math.max(0, 1 - Math.sqrt(dx * dx + dy * dy));
      const base = 96 + (x / W) * 54 + (y / H) * 18 + face * 46;
      const warm = face * 14;
      // 网点：棋盘相间的两档亮度，亮处点小、暗处点大 —— 这里用固定的幅度，
      // 重要的是它周期重复，肉眼一看就知道「这是印出来的」
      const on = (x % p) < p / 2 !== (y % p) < p / 2;
      const amp = 15 + (1 - face) * 9;
      const v = base + (on ? amp : -amp);
      d[i] = v;
      d[i + 1] = v + warm * 0.4;
      d[i + 2] = v + warm;
      d[i + 3] = 255;
    }
  }

  // 右半：拷出来跑一遍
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
  const out = descreen(buf, half, H, o);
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

export function descreenPanel(ws) {
  return {
    title: "去网纹",
    desc: "抹掉扫描印刷品时糊上来的那层网点龟纹：只认周期性重复的花纹，真实细节和边缘不动。",
    build() {
      let ds = { ...ws.descreen };
      let fmt = "png";
      let quality = 0.92;

      const sample = el("canvas.px-pic");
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

      const periodSlider = slider({
        min: MIN_PERIOD,
        max: MAX_PERIOD,
        step: 1,
        value: ds.period,
        format: (v) => `${v} 像素`,
        onInput: (v) => {
          ds.period = v;
          apply();
        },
      });

      const thresholdSlider = slider({
        min: 0,
        max: 90,
        step: 1,
        value: ds.threshold,
        format: (v) => (v === 0 ? "全都算" : `相关度 ${v}% 以上`),
        onInput: (v) => {
          ds.threshold = v;
          apply();
        },
      });

      const edgeSlider = slider({
        min: 1,
        max: 60,
        step: 1,
        value: ds.edge,
        format: (v) => `${v} 级`,
        onInput: (v) => {
          ds.edge = v;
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

      const formatBox = formatSeg(["png", "jpeg", "webp"], fmt, (f) => {
        fmt = f;
        qualityField.hidden = f === "png";
      });

      const info = el("div.stats");

      const exportBtn = primaryBtn("这样导出", () => {
        if (isIdentity(ds)) {
          ws.toast("强度是 0，网点一个都没动，跟直接导出没区别");
          return;
        }
        ws.export({ format: fmt, quality, suffix: "descreen" });
      });

      const resetBtn = ghostBtn("恢复原样", () => {
        Object.assign(ds, DEFAULT);
        syncSliders();
        ws.descreen = { ...ds };
        apply();
      });

      const qualityField = field("质量", qualitySlider.input, qualitySlider.out);
      qualityField.hidden = fmt === "png";

      function syncSliders() {
        amountSlider.set(ds.amount);
        periodSlider.set(ds.period);
        thresholdSlider.set(ds.threshold);
        edgeSlider.set(ds.edge);
      }

      function syncInfo() {
        const o = normalize(ds);
        // 强度 0 时用演示参数跑一遍，否则小样上什么都看不出来
        const out = paintSample(sample, isIdentity(ds) ? DEMO : o);
        const rows = [
          statRow("状态", isIdentity(ds) ? "未改动" : `压 ${o.amount}%`),
          statRow("点距", `${o.period} 像素（取样窗口 ${radiusOf(o.period) * 2 + 1}）`),
          statRow("判定门槛", o.threshold === 0 ? "只要像自己就算" : `相关度 ${o.threshold}% 以上`),
          statRow("边缘容差", `${o.edge} 级`),
          statRow("小样命中", out && out.touched ? `${out.touched} 像素` : "一个都没认出来"),
          statRow("输出尺寸", ws.doc ? `${ws.doc.width} × ${ws.doc.height}` : "还没有图"),
        ];
        info.replaceChildren(...rows);
      }

      function apply() {
        ws.descreen = { ...ds };
        syncInfo();
        ws.render();
      }

      function onImage() {
        ds = { ...ws.descreen };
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
            hint("左边原样，右边去过网纹。网点是「隔一段就重复一次」的花纹，靠这个才认得出。"),
          ),
          group("强度", amountSlider.input, amountSlider.out),
          group(
            "点距",
            periodSlider.input,
            periodSlider.out,
            hint(
              "两个网点之间隔多少像素。量不准就拿强度去试：能抹平的那个值差不多就是它。填错只会少动手，不会把画面弄坏。",
            ),
          ),
          group(
            "判定门槛",
            thresholdSlider.input,
            thresholdSlider.out,
            hint("「平移一个点距之后还像不像自己」。越往右越严，宁可漏也不误伤。"),
          ),
          group(
            "边缘容差",
            edgeSlider.input,
            edgeSlider.out,
            hint("周边明暗变化超过这个数的地方一律不动 —— 真边缘也常常「看起来周期重复」，靠这一条挡掉。数越小越保守。"),
          ),
          group("输出格式", formatBox, qualityField),
          group("结果", info),
          group(
            "带走",
            exportBtn,
            resetBtn,
            hint("网纹是高频的细花纹，存成 JPEG 会被它自己再压出花来，一般选 PNG 更稳。"),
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
