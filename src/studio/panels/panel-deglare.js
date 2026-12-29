import { field, formatSeg, ghostBtn, group, hint, primaryBtn, slider, statRow } from "../controls.js";
import { el } from "../../ui/dom.js";
import { BASE_SPAN, DEFAULT, isIdentity, normalize, radiusOf, deglare } from "../../core/deglare.js";

const SAMPLE = 236;
const SAMPLE_H = 132;
const DEMO = { ...DEFAULT, strength: 70 };

/**
 * 小样：左半原样、右半剥掉反光。
 * 画面里放四层东西 —— 暗房间（木纹 + 桌沿硬边）、一块暖色的画（亮而艳，不该被动）、
 * 左上那片平滑的亮纱（玻璃反光，就是要剥掉的东西）、一层细颗粒。
 */
function buildObs() {
  const out = new Uint8ClampedArray(SAMPLE * SAMPLE_H * 4);
  for (let y = 0; y < SAMPLE_H; y++) {
    for (let x = 0; x < SAMPLE; x++) {
      const i = (y * SAMPLE + x) * 4;
      const grain = ((x * 7 + y * 13) % 5) - 2;
      const wood = 9 * Math.sin(x / 7) + 5 * Math.sin(y / 11);
      let r = 48 + wood + grain;
      let g = 41 + wood * 0.9 + grain;
      let b = 36 + wood * 0.8 + grain;
      // 墙上挂着一幅暖色的画：又亮又艳，反光判据不该碰它
      // （必须落在左半那一块里 —— 两半取的都是源图左半边）
      if (x > 18 && y > 78 && x < 52 && y < 94) {
        r = 190;
        g = 92;
        b = 42;
      }
      // 桌沿：一条硬边，剥完反光也必须还在
      if (y > 104) {
        r = 74 + grain;
        g = 66 + grain;
        b = 60 + grain;
      }
      // 玻璃反光：左上大片平滑的亮纱，几乎不带颜色
      const dx = x - 48;
      const dy = y - 22;
      const veil = 165 * Math.exp(-(dx * dx) / (2 * 60 * 60) - (dy * dy) / (2 * 34 * 34));
      r += veil;
      g += veil * 0.99;
      b += veil * 1.01;
      out[i] = r;
      out[i + 1] = g;
      out[i + 2] = b;
      out[i + 3] = 255;
    }
  }
  return out;
}

const OBS = buildObs();

/** 剥完的小样（跑一次，面板里复用）。 */
function deglared(obs, o) {
  const half = SAMPLE >> 1;
  const buf = new Uint8ClampedArray(half * SAMPLE_H * 4);
  for (let y = 0; y < SAMPLE_H; y++) {
    for (let x = 0; x < half; x++) {
      const from = (y * SAMPLE + x) * 4;
      const to = (y * half + x) * 4;
      buf[to] = obs[from];
      buf[to + 1] = obs[from + 1];
      buf[to + 2] = obs[from + 2];
      buf[to + 3] = 255;
    }
  }
  const res = deglare(buf, half, SAMPLE_H, o);
  return { buf, half, covered: res.covered };
}

function paintSample(canvas, o) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  const img = ctx.createImageData(SAMPLE, SAMPLE_H);
  const d = img.data;
  const { buf, half, covered } = deglared(OBS, o);
  for (let y = 0; y < SAMPLE_H; y++) {
    for (let x = 0; x < half; x++) {
      const from = (y * SAMPLE + x) * 4; // 两半取的是同一块源像素
      const to = (y * SAMPLE + x) * 4;
      const toR = (y * SAMPLE + half + x) * 4;
      const src = (y * half + x) * 4;
      d[to] = OBS[from];
      d[to + 1] = OBS[from + 1];
      d[to + 2] = OBS[from + 2];
      d[to + 3] = 255;
      d[toR] = buf[src];
      d[toR + 1] = buf[src + 1];
      d[toR + 2] = buf[src + 2];
      d[toR + 3] = 255;
    }
  }
  // 中线
  for (let y = 0; y < SAMPLE_H; y++) {
    const i = (y * SAMPLE + half) * 4;
    d[i] = 250;
    d[i + 1] = 250;
    d[i + 2] = 250;
  }
  ctx.putImageData(img, 0, 0);
  return covered;
}

export function deglarePanel(ws) {
  return {
    title: "去反光",
    desc: "隔着玻璃拍的照片，画面上会叠一层玻璃反射过来的「另一幅画面」。这里把这层平滑的亮估出来减掉，玻璃后面的东西就出来了。",
    build() {
      // 面板里存原始数值域（跟滑杆一致），只在显示层调 normalize
      let dg = { ...ws.deglare };
      let fmt = "jpeg";
      let quality = 0.92;

      const sample = el("canvas.px-pic");
      sample.width = SAMPLE;
      sample.height = SAMPLE_H;

      const strengthSlider = slider({
        min: 0,
        max: 100,
        step: 1,
        value: dg.strength,
        format: (v) => (v === 0 ? "不动" : `减 ${v}%`),
        onInput: (v) => {
          dg.strength = v;
          apply();
        },
      });

      const thresholdSlider = slider({
        min: 120,
        max: 250,
        step: 1,
        value: dg.threshold,
        format: (v) => `${v} 级`,
        onInput: (v) => {
          dg.threshold = v;
          apply();
        },
      });

      const satSlider = slider({
        min: 0,
        max: 60,
        step: 1,
        value: dg.satTol,
        format: (v) => `${v}%`,
        onInput: (v) => {
          dg.satTol = v;
          apply();
        },
      });

      const radiusSlider = slider({
        min: 4,
        max: 120,
        step: 1,
        value: dg.radius,
        format: (v) => scaleLabel(v),
        onInput: (v) => {
          dg.radius = v;
          apply();
        },
      });

      const restoreSlider = slider({
        min: 0,
        max: 100,
        step: 1,
        value: dg.restore,
        format: (v) => (v === 0 ? "只减不加" : `质感 ${v}%`),
        onInput: (v) => {
          dg.restore = v;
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
        if (isIdentity(dg)) {
          ws.toast("强度是 0，一层都没剥，跟直接导出没区别");
          return;
        }
        ws.export({ format: fmt, quality, suffix: "deglare" });
      });

      const resetBtn = ghostBtn("恢复原样", () => {
        Object.assign(dg, DEFAULT);
        syncSliders();
        ws.deglare = { ...dg };
        apply();
      });

      const qualityField = field("质量", qualitySlider.input, qualitySlider.out);

      function scaleLabel(v) {
        const px = radiusOf(v, ws.doc?.width ?? 1000, ws.doc?.height ?? 1000);
        return `约 ${px} 像素`;
      }

      function syncSliders() {
        strengthSlider.set(dg.strength);
        thresholdSlider.set(dg.threshold);
        satSlider.set(dg.satTol);
        radiusSlider.set(dg.radius);
        restoreSlider.set(dg.restore);
      }

      function syncInfo() {
        const o = normalize(dg);
        // 强度是 0 时小样先用演示参数跑一遍，否则「什么都没剥」看不出这工具干的是什么
        const shown = isIdentity(dg) ? DEMO : o;
        const covered = paintSample(sample, shown);
        // 没有图时也把跟滑杆有关的几行显出来
        const refW = ws.doc?.width ?? 1000;
        const refH = ws.doc?.height ?? 1000;
        const px = radiusOf(o.radius, refW, refH);
        const rows = [
          statRow("状态", isIdentity(dg) ? "未改动" : `反光减 ${o.strength}%`),
          statRow("反光判据", `亮过 ${o.threshold} 级且饱和度低于 ${o.satTol}%`),
          statRow("半径", `${px} 像素（底色看 ${px * BASE_SPAN} 像素${ws.doc ? "" : "，按 1000 像素估"}）`),
          statRow("小样里的反光占比", `${(covered * 100).toFixed(1)}%`),
          statRow("输出尺寸", ws.doc ? `${ws.doc.width} × ${ws.doc.height}` : "还没有图"),
        ];
        info.replaceChildren(...rows);
      }

      function apply() {
        ws.deglare = { ...dg };
        syncInfo();
        ws.render();
      }

      function onImage() {
        dg = { ...ws.deglare };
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
            hint("左半原样，右半剥过：左上那片亮纱退下去了，墙上的木纹和桌沿还在；右边那幅暖色的画本来就亮，但它不灰，所以不该被动。"),
          ),
          group(
            "减多少",
            strengthSlider.input,
            strengthSlider.out,
            hint("把估出来的那层反光按比例减掉。减过头会把玻璃后面的暗部一起压黑，一般六到八成够。"),
          ),
          group(
            "什么算反光",
            field("最低亮度", thresholdSlider.input, thresholdSlider.out),
            field("最高饱和度", satSlider.input, satSlider.out),
            hint("两个条件要同时成立才算反光：亮过这个级数，并且饱和度低于这个比例。只认亮度会把灯和白衣一起吃掉，只认低饱和会把整幅灰调子都算进去。"),
          ),
          group(
            "半径",
            radiusSlider.input,
            radiusSlider.out,
            hint("「这一带平均」的窗口大小，按画面短边折算。反光是一大片平滑的亮，所以窗口要够大；太小会把场景本身的明暗也当成反光减掉。底色看的是比它大六倍的窗口，两者差了才估得出反光有多少。"),
          ),
          group(
            "质感",
            restoreSlider.input,
            restoreSlider.out,
            hint("剥掉的是平滑的亮，玻璃后面的细节本来就在底下。这一项把细节（原值减掉低频的部分）加回来一点，拉满会连噪点一起放大。"),
          ),
          group("输出格式", formatBox, qualityField),
          group("结果", info),
          group(
            "带走",
            exportBtn,
            resetBtn,
            hint("单张照片解不了两个画面（那需要多帧或偏振镜），这里做的是「把平滑的那层亮减掉」：反光弱的时候效果很明显，整面玻璃上全是另一幅画面时就只能勉强救。"),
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
