import { chips, field, formatSeg, ghostBtn, group, hint, primaryBtn, seg, slider, statRow } from "../controls.js";
import { el } from "../../ui/dom.js";
import { DEFAULT, KINDS, PRESETS, isIdentity, leOf, normalize, presetOf, crackle } from "../../core/crackle.js";

const SAMPLE = 240;
const SAMPLE_H = 152;
const DEMO = { ...DEFAULT, amount: 100 };

// 小样要像一块上过漆的板子：中间一片受光、右下角沉下去、左边有一道直边。
// 龟裂压上去之后，「缝里有暗、缝边有亮唇」和「直边上照样裂」这两件事一眼能看出来。
function paintSource() {
  const img = new ImageData(SAMPLE, SAMPLE_H);
  const d = img.data;
  for (let y = 0; y < SAMPLE_H; y++) {
    for (let x = 0; x < SAMPLE; x++) {
      const i = (y * SAMPLE + x) * 4;
      const u = x / (SAMPLE - 1);
      const v = y / (SAMPLE_H - 1);
      // 底色：赭石漆面，中间受光
      const dx = u - 0.42;
      const dy = v - 0.38;
      const light = Math.max(0, 1 - Math.sqrt(dx * dx + dy * dy) * 2.4);
      let r = 158 + light * 52;
      let g = 126 + light * 46;
      let b = 96 + light * 36;
      // 右下角沉进阴影
      const shadow = Math.max(0, (u + v - 1.15) * 1.6);
      r -= shadow * 70;
      g -= shadow * 66;
      b -= shadow * 58;
      // 左边一道直边（画框或板边），边上压一条暗线
      if (x < 26) {
        r = 96;
        g = 88;
        b = 80;
      }
      if (x >= 26 && x < 30) {
        r = 128;
        g = 118;
        b = 106;
      }
      // 一条高光斜带：漆面反光，缝跨过去时最明显
      const band = Math.abs(u * 1.7 - v * 1.1 - 0.28);
      if (band < 0.035) {
        r += 46;
        g += 44;
        b += 40;
      }
      d[i] = r;
      d[i + 1] = g;
      d[i + 2] = b;
      d[i + 3] = 255;
    }
  }
  return img;
}

let last = null;

// 左半原图、右半裂开，中间一道缝。
function paintSample(canvas, src, o) {
  const ctx = canvas.getContext("2d");
  if (!ctx || !src) return;
  const half = SAMPLE >> 1;
  const out = new ImageData(new Uint8ClampedArray(src.data), SAMPLE, SAMPLE_H);
  last = crackle(out.data, SAMPLE, SAMPLE_H, o);
  const img = new ImageData(new Uint8ClampedArray(src.data), SAMPLE, SAMPLE_H);
  for (let y = 0; y < SAMPLE_H; y++) {
    for (let x = half; x < SAMPLE; x++) {
      const i = (y * SAMPLE + x) * 4;
      img.data[i] = out.data[i];
      img.data[i + 1] = out.data[i + 1];
      img.data[i + 2] = out.data[i + 2];
    }
    const j = (y * SAMPLE + half) * 4;
    img.data[j] = 96;
    img.data[j + 1] = 92;
    img.data[j + 2] = 88;
  }
  ctx.putImageData(img, 0, 0);
}

export function cracklePanel(ws) {
  return {
    title: "龟裂",
    desc: "漆层老了会裂成一张网：裂缝按应力起头、顶到老缝就停，缝里留暗或者拿金补上。密度、深浅、老化、走向都能调。",
    build() {
      let cr = { ...ws.crackle };
      let fmt = "png";
      let quality = 0.92;
      const source = paintSource();

      const sample = el("canvas.px-pic");
      sample.width = SAMPLE;
      sample.height = SAMPLE_H;

      const kindBox = seg(KINDS, cr.kind, (k) => {
        cr.kind = k;
        apply();
      });

      const amount = slider({
        min: 0,
        max: 100,
        step: 1,
        value: cr.amount,
        format: (v) => (v === 0 ? "不动" : `${v}%`),
        onInput: (v) => {
          cr.amount = v;
          apply();
        },
      });

      const density = slider({
        min: 0,
        max: 100,
        step: 1,
        value: cr.density,
        format: (v) => (v === 0 ? "大块" : v === 100 ? "细碎" : `${v}%`),
        onInput: (v) => {
          cr.density = v;
          apply();
        },
      });

      const depth = slider({
        min: 0,
        max: 100,
        step: 1,
        value: cr.depth,
        format: (v) => (v === 0 ? "发丝" : `${v}%`),
        onInput: (v) => {
          cr.depth = v;
          apply();
        },
      });

      const age = slider({
        min: 0,
        max: 100,
        step: 1,
        value: cr.age,
        format: (v) => (v === 0 ? "新漆" : `${v}%`),
        onInput: (v) => {
          cr.age = v;
          apply();
        },
      });

      const angle = slider({
        min: 0,
        max: 180,
        step: 5,
        value: cr.angle,
        format: (v) => (v === 0 || v === 180 ? "横" : v === 90 ? "竖" : `${v}°`),
        onInput: (v) => {
          cr.angle = v;
          apply();
        },
      });

      const aniso = slider({
        min: 0,
        max: 100,
        step: 1,
        value: cr.aniso,
        format: (v) => (v === 0 ? "等方" : `${v}%`),
        onInput: (v) => {
          cr.aniso = v;
          apply();
        },
      });

      const seed = slider({
        min: 1,
        max: 99,
        step: 1,
        value: cr.seed,
        format: (v) => `第 ${v} 张`,
        onInput: (v) => {
          cr.seed = v;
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

      const qualityField = field("质量", qualitySlider.input, qualitySlider.out);

      const formatBox = formatSeg(["png", "jpeg", "webp"], fmt, (f) => {
        fmt = f;
        qualityField.hidden = f === "png";
      });
      qualityField.hidden = true;

      const presetBox = chips(
        PRESETS.map((p) => [p.key, p.label]),
        "",
        (key) => {
          cr = { ...cr, ...presetOf(key) };
          syncSliders();
          ws.toast(`换成了「${PRESETS.find((p) => p.key === key).label}」`);
          apply();
        },
      );

      const info = el("div.stats");

      const exportBtn = primaryBtn("裂开并导出", () => {
        if (isIdentity(cr)) {
          ws.toast("强度是 0，一条缝都没裂，跟直接导出没区别");
          return;
        }
        ws.export({ format: fmt, quality, suffix: "crackle" });
      });

      const resetBtn = ghostBtn("换回原图", () => {
        cr = { ...DEFAULT };
        syncSliders();
        ws.crackle = { ...cr };
        apply();
      });

      function syncSliders() {
        kindBox.set(cr.kind);
        amount.set(cr.amount);
        density.set(cr.density);
        depth.set(cr.depth);
        age.set(cr.age);
        angle.set(cr.angle);
        aniso.set(cr.aniso);
        seed.set(cr.seed);
      }

      function syncInfo() {
        paintSample(sample, source, isIdentity(cr) ? DEMO : normalize(cr));
        const n = normalize(cr);
        if (!ws.doc) {
          info.replaceChildren(statRow("输出尺寸", "还没有图"));
          return;
        }
        const w = ws.doc.width;
        const h = ws.doc.height;
        const kind = KINDS.find((k) => k[0] === n.kind);
        const le = leOf(n.density, w, h);
        const island = Math.max(4, Math.round(le * 2.7));
        info.replaceChildren(
          statRow("状态", isIdentity(cr) ? "未改动" : `强度 ${n.amount}%`),
          statRow("补法", kind ? kind[1] : n.kind),
          statRow("剪切滞后 le", `约 ${Math.round(le)} 像素`),
          statRow("岛的大小", `约 ${island} 像素（${Math.max(1, Math.round(Math.min(w, h) / island))} 块过短边）`),
          statRow("裂缝条数", last ? `${last.cracks} 条` : "—"),
          statRow("走向", n.aniso === 0 ? "等方（没有主方向）" : `${n.angle}° / 各向 ${n.aniso}%`),
          statRow("老化", n.age === 0 ? "新漆（只有一层网）" : `${n.age}%（多一层细网 + 亮唇）`),
          statRow("输出尺寸", `${w} × ${h}`),
        );
      }

      function apply() {
        ws.crackle = { ...cr };
        syncInfo();
        ws.render();
      }

      function onImage() {
        cr = { ...ws.crackle };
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
            hint("左半原图、右半裂开。缝里是暗的、缝的一侧有一道亮唇；左边那道直边照样会被裂穿 —— 裂纹不认识画面内容，只认应力。"),
          ),
          group(
            "补法",
            kindBox,
            hint("留缝是老漆面，金缮是拿金补上：金线宽窄跟着缝走，不是给整幅镀金（那是烫金）。"),
          ),
          group(
            "裂缝",
            field("强度", amount.input, amount.out),
            field("密度", density.input, density.out),
            field("深浅", depth.input, depth.out),
            hint("密度决定岛的大小：应力在裂缝两侧 le 内恢复，下一条只能起在 2~3 个 le 之外，所以拉满密度是缝变多、岛变小，不是同一条缝加粗。"),
          ),
          group(
            "老化",
            field("老化", age.input, age.out),
            field("走向", angle.input, angle.out),
            field("各向异性", aniso.input, aniso.out),
            hint("老化叠一层更密的细网，并把缝边顶起来。走向 0° 是横裂、90° 是竖裂；各向异性拉满时裂缝顺着走向排、岔口横着交，岛变成矩形。"),
          ),
          group(
            "随机",
            field("裂纹号", seed.input, seed.out),
            presetBox,
            hint("起头的位置、岔口、强度散布都由这个号算：同一号预览和导出对得上，换号就是另一张网。"),
          ),
          group("输出格式", formatBox, qualityField, hint("发丝缝最怕 JPEG：浅色底上会糊成一片脏；要留缝就选 PNG。")),
          group("结果", info),
          group(
            "带走",
            exportBtn,
            resetBtn,
            hint("它排在木纹之后、锐化之前：先有这块料，料老了才裂；锐化会把发丝缝描成硬边，看着像拿铅笔描的。"),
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
