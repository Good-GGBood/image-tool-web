import { field, formatSeg, ghostBtn, group, hint, primaryBtn, seg, slider, statRow } from "../controls.js";
import { el } from "../../ui/dom.js";
import { DEFAULT, MODES, defringe, isIdentity, normalize, thresholdOf } from "../../core/defringe.js";

const W = 240;
const H = 168;
const DEMO = { ...DEFAULT, strength: 70, threshold: 50 };

/**
 * 小样：一张逆光的画面 —— 深色背景上几道高对比的亮边（窗框、枝条），
 * 亮暗交界处各带一像素紫边。左半原样、右半去过紫边。
 */
function paintSample(canvas, o) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const img = ctx.createImageData(W, H);
  const d = img.data;
  const half = W >> 1;

  // 先定「哪里是亮的」：横梁两根 + 一根斜梁，都是逆光下过曝的结构
  const lit = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const inH = (y >= 42 && y < 56) || (y >= 106 && y < 116);
      const inV = x >= 88 && x < 100 && y >= 20;
      const inD = x > 150 && y > 130 && x - 150 < (y - 130) * 1.6;
      if (inH || inV || inD) lit[y * W + x] = 1;
    }
  }

  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4;
      const on = lit[y * W + x];
      let r;
      let g;
      let b;
      if (on) {
        // 过曝的亮面：偏冷的高光
        r = 246;
        g = 248;
        b = 250;
      } else {
        // 暗背景：一点点渐变，别做成死平
        r = 26 + (y / H) * 14;
        g = 28 + (y / H) * 15;
        b = 36 + (y / H) * 18;
      }

      // 紫边：亮暗交界两侧两三像素，红蓝抬起来、绿压下去
      const around = lit[y * W + x];
      let near = 0;
      for (let dy = -2; dy <= 2 && !near; dy++) {
        const yy = y + dy;
        if (yy < 0 || yy >= H) continue;
        for (let dx = -2; dx <= 2; dx++) {
          const xx = x + dx;
          if (xx < 0 || xx >= W) continue;
          if (lit[yy * W + xx] !== around) {
            near = 1;
            break;
          }
        }
      }
      if (near) {
        const k = on ? 0.45 : 0.62;
        r = Math.min(255, r * (1 - k) + 214 * k);
        g = Math.min(255, g * (1 - k) + 104 * k);
        b = Math.min(255, b * (1 - k) + 236 * k);
      }

      d[i] = r;
      d[i + 1] = g;
      d[i + 2] = b;
      d[i + 3] = 255;
    }
  }

  // 右半：拷出来跑一遍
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
  defringe(buf, half, H, o);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < half; x++) {
      const to = (y * W + half + x) * 4;
      const from = (y * half + x) * 4;
      d[to] = buf[from];
      d[to + 1] = buf[from + 1];
      d[to + 2] = buf[from + 2];
    }
  }
  // 中缝：一条细线，看得清哪边是处理过的
  for (let y = 0; y < H; y++) {
    const i = (y * W + half) * 4;
    d[i] = 250;
    d[i + 1] = 250;
    d[i + 2] = 250;
  }
  ctx.putImageData(img, 0, 0);
}

export function defringePanel(ws) {
  return {
    title: "去紫边",
    desc: "压掉逆光高反差边缘上那圈紫边 / 绿边：只动彩边那几像素，物体的颜色和亮度都不变。",
    build() {
      let dr = { ...ws.defringe };
      let fmt = "jpeg";
      let quality = 0.92;

      const sample = el("canvas.px-pic");
      sample.width = W;
      sample.height = H;

      const modeBox = seg(
        MODES.map((m) => [m.key, m.label]),
        dr.mode,
        (k) => {
          dr.mode = k;
          apply();
        },
      );

      const strengthSlider = slider({
        min: 0,
        max: 100,
        step: 1,
        value: dr.strength,
        format: (v) => (v === 0 ? "不动" : `${v}%`),
        onInput: (v) => {
          dr.strength = v;
          apply();
        },
      });

      const thresholdSlider = slider({
        min: 0,
        max: 100,
        step: 1,
        value: dr.threshold,
        format: (v) => {
          const t = thresholdOf(v);
          return v === 0 ? `只抓最明显的（色差 ${t.toFixed(0)} 级）` : `色差 ${t.toFixed(0)} 级以上`;
        },
        onInput: (v) => {
          dr.threshold = v;
          apply();
        },
      });

      const bandSlider = slider({
        min: 1,
        max: 14,
        step: 1,
        value: dr.band,
        format: (v) => `${v} 像素`,
        onInput: (v) => {
          dr.band = v;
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
        if (isIdentity(dr)) {
          ws.toast("强度是 0，一点彩边都没动，跟直接导出没区别");
          return;
        }
        ws.export({ format: fmt, quality, suffix: "defringe" });
      });

      const resetBtn = ghostBtn("恢复原样", () => {
        Object.assign(dr, DEFAULT);
        syncSliders();
        ws.defringe = { ...dr };
        apply();
      });

      const qualityField = field("质量", qualitySlider.input, qualitySlider.out);

      function syncSliders() {
        modeBox.set(dr.mode);
        strengthSlider.set(dr.strength);
        thresholdSlider.set(dr.threshold);
        bandSlider.set(dr.band);
      }

      function syncInfo() {
        // 强度 0 时用演示参数跑一遍，否则小样上什么都看不出来
        paintSample(sample, isIdentity(dr) ? DEMO : normalize(dr));
        const o = normalize(dr);
        const label = (MODES.find((m) => m.key === o.mode) ?? MODES[0]).label;
        const rows = [
          statRow("状态", isIdentity(dr) ? "未改动" : `压 ${o.strength}%`),
          statRow("判定", label),
          statRow("起压门槛", `色差 ${thresholdOf(o.threshold).toFixed(0)} 级以上`),
          statRow("取样带宽", `${o.band} 像素`),
          statRow("输出尺寸", ws.doc ? `${ws.doc.width} × ${ws.doc.height}` : "还没有图"),
        ];
        info.replaceChildren(...rows);
      }

      function apply() {
        ws.defringe = { ...dr };
        syncInfo();
        ws.render();
      }

      function onImage() {
        dr = { ...ws.defringe };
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
            hint("左边原样，右边去过彩边。紫边就长在亮暗交界那一两像素上 —— 中间那块紫和整片紫衣服都不会被碰。"),
          ),
          group(
            "去哪种",
            modeBox,
            hint("逆光高反差大多是紫边（红蓝一起涨）；玻璃后拍、老镜头也可能出绿边。拿不准就选两者都要。"),
          ),
          group("强度", strengthSlider.input, strengthSlider.out),
          group(
            "起压门槛",
            thresholdSlider.input,
            thresholdSlider.out,
            hint("色差小于这条线的不动，保护画面里本来就有的紫色。往右拉抓得更狠，也更容易碰到紫花、紫衣服。"),
          ),
          group(
            "取样带宽",
            bandSlider.input,
            bandSlider.out,
            hint("判断「这一带的平均色」看多宽。边越粗、图越大，带宽要跟着放大；太大就分不清彩边和物体本色了。"),
          ),
          group("输出格式", formatBox, qualityField),
          group("结果", info),
          group(
            "带走",
            exportBtn,
            resetBtn,
            hint("它只压彩边的色差、亮度不动，所以拉过头不会把边缘压暗，只会让交界处变干净。"),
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
