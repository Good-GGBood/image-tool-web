import { chips, field, formatSeg, ghostBtn, group, hint, primaryBtn, seg, slider, statRow } from "../controls.js";
import { el } from "../../ui/dom.js";
import { DEFAULT, INKS, PAPERS, PRESETS, isIdentity, misregAt, normalize, presetOf, riso, splitAt } from "../../core/riso.js";

const SAMPLE = 240;
const SAMPLE_H = 152;
const DEMO = { ...DEFAULT, amount: 100 };

// 小样要有渐变、有一块暗、一块亮、还有一条细线：
// 孔版的墨量是按亮度分的，纯色看不出两罐墨怎么分工；渐变能看出分界在哪，
// 细线能看出两版的网角不一样（同角会叠出规则龟纹）。
function paintSource() {
  const img = new ImageData(SAMPLE, SAMPLE_H);
  const d = img.data;
  for (let y = 0; y < SAMPLE_H; y++) {
    for (let x = 0; x < SAMPLE; x++) {
      const i = (y * SAMPLE + x) * 4;
      const t = y / (SAMPLE_H - 1);
      let r = 232 - t * 170;
      let g = 228 - t * 168;
      let b = 218 - t * 160;
      // 左上角一块很暗的（阴影全归第一罐墨）
      if (x < 74 && y < 46) {
        r = 38;
        g = 36;
        b = 44;
      }
      // 右下角一块很亮的（亮部全归第二罐墨）
      if (x > 176 && y > 108) {
        r = 246;
        g = 244;
        b = 236;
      }
      // 中间一条斜细线（看两版网角）
      if (Math.abs(x - 60 - y * 0.8) < 1.6 && y > 20 && y < 120) {
        r = 30;
        g = 52;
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

// 左半原图、右半印出来，中间一条纸白缝：两罐墨怎么分工、网点多大，一眼看清。
function paintSample(canvas, src, o) {
  const ctx = canvas.getContext("2d");
  if (!ctx || !src) return;
  const half = SAMPLE >> 1;
  const out = new ImageData(new Uint8ClampedArray(src.data), SAMPLE, SAMPLE_H);
  riso(out.data, SAMPLE, SAMPLE_H, o);
  const img = new ImageData(new Uint8ClampedArray(src.data), SAMPLE, SAMPLE_H);
  for (let y = 0; y < SAMPLE_H; y++) {
    for (let x = half; x < SAMPLE; x++) {
      const i = (y * SAMPLE + x) * 4;
      img.data[i] = out.data[i];
      img.data[i + 1] = out.data[i + 1];
      img.data[i + 2] = out.data[i + 2];
    }
    const j = (y * SAMPLE + half) * 4;
    img.data[j] = 252;
    img.data[j + 1] = 250;
    img.data[j + 2] = 244;
  }
  ctx.putImageData(img, 0, 0);
}

export function risoPanel(ws) {
  return {
    title: "孔版印刷",
    desc: "两罐专色墨、一张有纹理的纸、第二块版被纸带偏一点：暗的地方归第一罐墨、亮的地方归第二罐，中间按过渡带分开，网点看得见。",
    build() {
      let rs = { ...ws.riso };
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
        value: rs.amount,
        format: (v) => (v === 0 ? "不动" : `${v}%`),
        onInput: (v) => {
          rs.amount = v;
          apply();
        },
      });

      const split = slider({
        min: 0,
        max: 100,
        step: 1,
        value: rs.split,
        format: (v) => `亮度 ${Math.round(splitAt(v) * 100)}%`,
        onInput: (v) => {
          rs.split = v;
          apply();
        },
      });

      const contrast = slider({
        min: 0,
        max: 100,
        step: 1,
        value: rs.contrast,
        format: (v) => (v === 50 ? "原样" : v < 50 ? "更平" : `反差 ${v}`),
        onInput: (v) => {
          rs.contrast = v;
          apply();
        },
      });

      const cell = slider({
        min: 2,
        max: 12,
        step: 1,
        value: rs.cell,
        format: (v) => `${v} 像素`,
        onInput: (v) => {
          rs.cell = v;
          apply();
        },
      });

      const misreg = slider({
        min: 0,
        max: 100,
        step: 1,
        value: rs.misreg,
        format: (v) => (v === 0 ? "对准" : `${v}%`),
        onInput: (v) => {
          rs.misreg = v;
          apply();
        },
      });

      const mottle = slider({
        min: 0,
        max: 100,
        step: 1,
        value: rs.mottle,
        format: (v) => (v === 0 ? "匀" : `${v}%`),
        onInput: (v) => {
          rs.mottle = v;
          apply();
        },
      });

      const angle = slider({
        min: 0,
        max: 45,
        step: 1,
        value: rs.angle,
        format: (v) => (v === 0 ? "相差 90°" : `相差 ${90 - v * 2}°`),
        onInput: (v) => {
          rs.angle = v;
          apply();
        },
      });

      const seed = slider({
        min: 1,
        max: 99,
        step: 1,
        value: rs.seed,
        format: (v) => `第 ${v} 张`,
        onInput: (v) => {
          rs.seed = v;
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

      const ink1Seg = seg(INKS.map(([key, label]) => [key, label]), rs.ink1, (v) => {
        rs.ink1 = v;
        apply();
      });

      const ink2Seg = seg(INKS.map(([key, label]) => [key, label]), rs.ink2, (v) => {
        rs.ink2 = v;
        apply();
      });

      const paperSeg = seg(PAPERS.map(([key, label]) => [key, label]), rs.paper, (v) => {
        rs.paper = v;
        apply();
      });

      const presetBox = chips(
        PRESETS.map((p) => [p.key, p.label]),
        "",
        (key) => {
          const next = presetOf(key);
          rs = { ...rs, ink1: next.ink1, ink2: next.ink2, paper: next.paper };
          ink1Seg.set(rs.ink1);
          ink2Seg.set(rs.ink2);
          paperSeg.set(rs.paper);
          ws.toast(`换成了「${PRESETS.find((p) => p.key === key).label}」的墨与纸`);
          apply();
        },
      );

      const info = el("div.stats");

      const exportBtn = primaryBtn("印出来导出", () => {
        if (isIdentity(rs)) {
          ws.toast("强度是 0，纸还是白的，跟直接导出没区别");
          return;
        }
        ws.export({ format: fmt, quality, suffix: "riso" });
      });

      const resetBtn = ghostBtn("不印", () => {
        rs = { ...DEFAULT };
        syncSliders();
        ws.riso = { ...rs };
        apply();
      });

      function syncSliders() {
        amount.set(rs.amount);
        split.set(rs.split);
        contrast.set(rs.contrast);
        cell.set(rs.cell);
        misreg.set(rs.misreg);
        mottle.set(rs.mottle);
        angle.set(rs.angle);
        seed.set(rs.seed);
        ink1Seg.set(rs.ink1);
        ink2Seg.set(rs.ink2);
        paperSeg.set(rs.paper);
      }

      function syncInfo() {
        paintSample(sample, source, isIdentity(rs) ? DEMO : normalize(rs));
        const n = normalize(rs);
        if (!ws.doc) {
          info.replaceChildren(statRow("输出尺寸", "还没有图"));
          return;
        }
        const offset = misregAt(n.misreg, ws.doc.width, ws.doc.height);
        const ink1 = INKS.find((x) => x[0] === n.ink1);
        const ink2 = INKS.find((x) => x[0] === n.ink2);
        info.replaceChildren(
          statRow("状态", isIdentity(rs) ? "未改动" : `强度 ${n.amount}%`),
          statRow("两罐墨", `${ink1 ? ink1[1] : n.ink1} + ${ink2 ? ink2[1] : n.ink2}`),
          statRow("纸", (PAPERS.find((x) => x[0] === n.paper) || [n.paper, n.paper])[1]),
          statRow("分界", `亮度 ${Math.round(splitAt(n.split) * 100)}% 以下归第一罐`),
          statRow("网点", `${n.cell} 像素一格 · 两版相差 ${90 - n.angle * 2}°`),
          statRow("错位", offset === 0 ? "对准" : `挪 ${offset} 像素`),
          statRow("输出尺寸", `${ws.doc.width} × ${ws.doc.height}`),
        );
      }

      function apply() {
        ws.riso = { ...rs };
        syncInfo();
        ws.render();
      }

      function onImage() {
        rs = { ...ws.riso };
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
            hint("左半原图、右半印出来：左上那块暗的应该只剩第一罐墨，右下那块亮的只剩第二罐，中间那条细线最能看出两版网角不一样。"),
          ),
          group(
            "墨",
            field("第一罐（暗处）", ink1Seg),
            field("第二罐（亮处）", ink2Seg),
            field("纸", paperSeg),
            presetBox,
            hint("孔版一次只过一张版、一罐墨，所以颜色不是调出来的，是两罐墨在纸上叠出来的：第二罐墨是半透明的，叠在第一罐上会变深。"),
          ),
          group(
            "分界",
            field("强度", amount.input, amount.out),
            field("分界位置", split.input, split.out),
            field("反差", contrast.input, contrast.out),
            hint("阴影归第一罐、亮部归第二罐，这条带挪到哪，两罐墨就在哪换手。反差拉大会让中间的过渡带变窄，看着更「硬」。"),
          ),
          group(
            "印刷",
            field("网点大小", cell.input, cell.out),
            field("套印错位", misreg.input, misreg.out),
            field("墨量不匀", mottle.input, mottle.out),
            field("两版夹角", angle.input, angle.out),
            hint("网点必须看得见，这是孔版和数码渐变的分界；两版同角会叠出规则龟纹，比印刷缺陷还假，所以默认差 30° 以上。"),
          ),
          group(
            "随机",
            field("纹理号", seed.input, seed.out),
            hint("墨量不匀的斑块与纸纤维都按这个号算：同一号预览和导出对得上，换号就是另一张纸。"),
          ),
          group("输出格式", formatBox, qualityField, hint("网点是规律的高频图案，JPEG 会把点啃成脏边；要留网点就选 PNG。")),
          group("结果", info),
          group(
            "带走",
            exportBtn,
            resetBtn,
            hint("它排在网点之后、速度线之前：这是「这张纸印出来长什么样」，画上去的笔触应该在它后面。"),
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
