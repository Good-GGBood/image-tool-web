import { chips, field, formatSeg, ghostBtn, group, hint, primaryBtn, slider, statRow } from "../controls.js";
import { el } from "../../ui/dom.js";
import { BACKGROUNDS, DEFAULT, PRESETS, bgOf, fracture, isIdentity, normalize, presetOf } from "../../core/fracture.js";

const SAMPLE = 240;
const SAMPLE_H = 152;

// 小样要有三样东西：
//   · 一片有细节的结构（网格线）—— 碎块被整块搬走的证据，原地换色会把网格抹平；
//   · 一块纯色区 —— 缝里的底色在纯色背景上一眼能看出来；
//   · 一条渐变 —— 块内是刚体搬运，渐变在块里该保持方向，不该被重算成平的。
function paintSource() {
  const img = new ImageData(SAMPLE, SAMPLE_H);
  const d = img.data;
  for (let y = 0; y < SAMPLE_H; y++) {
    for (let x = 0; x < SAMPLE; x++) {
      const i = (y * SAMPLE + x) * 4;
      const t = x / (SAMPLE - 1);
      const u = y / (SAMPLE_H - 1);
      // 底色渐变
      let r = 48 + t * 170;
      let g = 92 + u * 118;
      let b = 196 - t * 84;
      // 青色网格：块内刚体搬运之后，网格会跟着块一起歪，不会消失
      if (x % 30 < 2 || y % 26 < 2) {
        r = 236;
        g = 244;
        b = 250;
      }
      // 左下角一块纯色砖红：看缝里底色
      if (x < 62 && y > 92) {
        r = 172;
        g = 56;
        b = 48;
      }
      // 右上角一块纯色深蓝
      if (x > 176 && y < 52) {
        r = 28;
        g = 34;
        b = 96;
      }
      d[i] = r;
      d[i + 1] = g;
      d[i + 2] = b;
      d[i + 3] = 255;
    }
  }
  return img;
}

function paintSample(canvas, src, o) {
  const ctx = canvas.getContext("2d");
  if (!ctx || !src) return;
  const half = SAMPLE >> 1;
  const out = new ImageData(new Uint8ClampedArray(src.data), SAMPLE, SAMPLE_H);
  fracture(out.data, SAMPLE, SAMPLE_H, o);
  const img = new ImageData(new Uint8ClampedArray(src.data), SAMPLE, SAMPLE_H);
  for (let y = 0; y < SAMPLE_H; y++) {
    for (let x = half; x < SAMPLE; x++) {
      const i = (y * SAMPLE + x) * 4;
      img.data[i] = out.data[i];
      img.data[i + 1] = out.data[i + 1];
      img.data[i + 2] = out.data[i + 2];
      img.data[i + 3] = out.data[i + 3];
    }
    // 中缝一条深灰线，标出原图 / 结果的边界
    const j = (y * SAMPLE + half) * 4;
    img.data[j] = 42;
    img.data[j + 1] = 40;
    img.data[j + 2] = 46;
    img.data[j + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
}

export function fracturePanel(ws) {
  return {
    title: "碎裂",
    desc: "把画面敲碎成一块块碎片，每块整块被推开、歪一点，缝里透出底色 —— 块里的内容是搬过去的，不是重新上色。",
    build() {
      let fr = { ...ws.fracture };
      let fmt = "png";
      let quality = 0.92;
      const source = paintSource();

      const sample = el("canvas.px-pic");
      sample.width = SAMPLE;
      sample.height = SAMPLE_H;

      const amount = slider({
        min: 0,
        max: 100,
        step: 1,
        value: fr.amount,
        format: (v) => (v === 0 ? "不动" : `${v}%`),
        onInput: (v) => {
          fr.amount = v;
          apply();
        },
      });

      const cell = slider({
        min: 3,
        max: 60,
        step: 1,
        value: fr.cell,
        format: (v) => `${v} 像素一块`,
        onInput: (v) => {
          fr.cell = v;
          apply();
        },
      });

      const gap = slider({
        min: 0,
        max: 40,
        step: 1,
        value: fr.gap,
        format: (v) => (v === 0 ? "不留缝" : `${v}`),
        onInput: (v) => {
          fr.gap = v;
          apply();
        },
      });

      const shift = slider({
        min: 0,
        max: 100,
        step: 1,
        value: fr.shift,
        format: (v) => (v === 0 ? "不挪" : `${v}%`),
        onInput: (v) => {
          fr.shift = v;
          apply();
        },
      });

      const spin = slider({
        min: 0,
        max: 100,
        step: 1,
        value: fr.spin,
        format: (v) => (v === 0 ? "不转" : `${v}%`),
        onInput: (v) => {
          fr.spin = v;
          apply();
        },
      });

      const bevel = slider({
        min: 0,
        max: 100,
        step: 1,
        value: fr.bevel,
        format: (v) => (v === 0 ? "平的" : `${v}%`),
        onInput: (v) => {
          fr.bevel = v;
          apply();
        },
      });

      const seed = slider({
        min: 1,
        max: 200,
        step: 1,
        value: fr.seed,
        format: (v) => `#${v}`,
        onInput: (v) => {
          fr.seed = v;
          apply();
        },
      });

      const bgBox = chips(
        BACKGROUNDS.map(([k, label]) => [k, label]),
        fr.bg,
        (k) => {
          fr.bg = k;
          apply();
        },
      );

      const presetBox = chips(
        PRESETS.map((p) => [p.key, p.label]),
        "",
        (k) => {
          fr = { ...fr, ...presetOf(k) };
          delete fr.key;
          delete fr.label;
          syncSliders();
          apply();
        },
      );

      const formatBox = formatSeg(["png", "jpeg", "webp"], fmt, (f) => {
        fmt = f;
        qualityField.hidden = f === "png";
      });

      const qualitySlider = slider({
        min: 40,
        max: 95,
        step: 1,
        value: quality * 100,
        format: (v) => `${v}%`,
        onInput: (v) => {
          quality = v / 100;
        },
      });
      const qualityField = field("质量", qualitySlider.input, qualitySlider.out);
      qualityField.hidden = true;

      const info = el("div.stats");

      // 碎块数按面积估：抖动格点的 Voronoi 平均块面积 ≈ cell²，
      // 小样实测 240×152 / 30² ≈ 40，跟真跑出来的块数对得上，够显示用了。
      function estimatePieces(o) {
        const w = ws.doc?.width ?? 0;
        const h = ws.doc?.height ?? 0;
        if (!w || !h) return "—";
        return Math.max(1, Math.round((w * h) / (o.cell * o.cell)));
      }

      function syncSliders() {
        amount.set(fr.amount);
        cell.set(fr.cell);
        gap.set(fr.gap);
        shift.set(fr.shift);
        spin.set(fr.spin);
        bevel.set(fr.bevel);
        seed.set(fr.seed);
        bgBox.set(fr.bg);
      }

      function syncInfo() {
        const o = normalize(fr);
        const w = ws.preview?.out?.width ?? 0;
        const h = ws.preview?.out?.height ?? 0;
        const rows = [
          statRow("强度", o.amount === 0 ? "不动" : `${o.amount}%`),
          statRow("碎块", o.amount === 0 ? "—" : `约 ${estimatePieces(o)} 块`),
          statRow("块宽", `${o.cell} 像素`),
          statRow("缝宽", o.gap === 0 ? "不留缝" : `${((o.gap / 100) * o.cell).toFixed(1)} 像素`),
          statRow("最大位移", `${((o.shift / 100) * o.cell * 1.15).toFixed(1)} 像素`),
          statRow("底", bgOf(o.bg)[1]),
        ];
        if (w && h) rows.push(statRow("输出", `${w} × ${h}`));
        if (o.amount > 0 && o.shift > 0) {
          rows.push(statRow("提示", "块内的内容是整块搬过去的，边缘会被裁掉一点"));
        }
        info.replaceChildren(...rows);
      }

      function apply() {
        paintSample(sample, source, { ...normalize(fr), amount: fr.amount });
        syncInfo();
        ws.render();
      }

      function onImage() {
        // 这个效果不依赖当前图（面板自带小样），但导出要跟着当前图刷新
        syncInfo();
      }

      const resetBtn = ghostBtn("回到默认", () => {
        fr = { ...DEFAULT };
        syncSliders();
        apply();
      });

      const exportBtn = primaryBtn("用这套参数导出", () => {
        if (isIdentity(fr)) {
          ws.toast("强度是 0，画面还没碎，跟直接导出没区别");
          return;
        }
        ws.fracture = { ...fr };
        ws.render();
        ws.export({ format: fmt, quality, suffix: "fracture" });
      });

      const offLoad = ws.on("load", onImage);
      const offSelect = ws.on("select", onImage);
      const offHistory = ws.on("history", onImage);

      syncSliders();
      paintSample(sample, source, normalize(fr));
      syncInfo();

      return {
        nodes: [
          group(
            "小样",
            sample,
            hint("左半原图、右半碎裂。看三处：网格线跟着碎块一起歪（说明是整块搬走的），砖红与深蓝两块的边上有底色（那是缝），渐变在块里还保持方向（不是被重算成平的）。"),
          ),
          group(
            "敲碎",
            field("强度", amount.input, amount.out),
            field("块大小", cell.input, cell.out),
            hint("块是按「离哪个格点最近」划的，格点本身抖过，所以不是方格。块越小碎得越细。"),
          ),
          group(
            "推开",
            field("缝宽", gap.input, gap.out),
            field("位移", shift.input, shift.out),
            field("转角", spin.input, spin.out),
            hint("缝不是描出来的线：块被推开这件事本身就会露出底。位移和转角按块各算各的，所以每块歪的方向都不一样。"),
          ),
          group(
            "断面",
            field("断面明暗", bevel.input, bevel.out),
            hint("碎片边缘在光下会亮一点或暗一点 —— 一半的块朝光、一半背光，不然整幅像贴纸。"),
          ),
          group(
            "底与随机",
            bgBox,
            field("图样号", seed.input, seed.out),
            presetBox,
            hint("「透空」不填底色，露出来的是透明 —— 叠到别的图上时用这个。"),
          ),
          group("输出格式", formatBox, qualityField),
          group("结果", info),
          group(
            "带走",
            exportBtn,
            resetBtn,
            hint("它排在所有调色之后、锐化之前：锐化会把碎片断面拉出一圈硬边，看着像塑料。"),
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
