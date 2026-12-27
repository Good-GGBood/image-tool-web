import { chips, field, formatSeg, ghostBtn, group, hint, primaryBtn, slider, statRow } from "../controls.js";
import { el } from "../../ui/dom.js";
import { PRESETS, isIdentity, normalize, presetOf, cyanotype } from "../../core/cyanotype.js";

const W = 260;
const H = 176;

// 小样要同时有亮部、中间调和暗部：蓝晒的密度条在三段上完全不是一种颜色，
// 只给一片中灰就看不出「薄层透纸发灰蓝、厚了才发红发黑」这件事。
function paintSource() {
  const canvas = el("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d");
  if (!ctx) return canvas;

  const img = ctx.createImageData(W, H);
  const d = img.data;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4;
      const u = x / (W - 1);
      const v = y / (H - 1);
      let lum = 232 - v * 74;
      // 一片叶子：中间调，叶脉是暗线
      const lx = (u - 0.34) / 0.22;
      const ly = (v - 0.58) / 0.3;
      const inLeaf = lx * lx + ly * ly < 1;
      if (inLeaf) lum = 150 - Math.abs(Math.sin((u - 0.34) * 34)) * 26;
      // 一枚亮的花瓣
      const px = (u - 0.72) / 0.15;
      const py = (v - 0.3) / 0.19;
      if (px * px + py * py < 1) lum = 236 - Math.hypot(px, py) * 22;
      // 右下角的暗块
      if (u > 0.62 && v > 0.72) lum = 26 + (u - 0.62) * 40;
      // 一点点起伏，别让大面积像涂的
      lum += Math.sin(u * 41) * Math.cos(v * 37) * 3;
      const c = Math.max(0, Math.min(255, Math.round(lum)));
      d[i] = c;
      d[i + 1] = c;
      d[i + 2] = c;
      d[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return canvas;
}

// 左边原图、右边晒出来，中缝一道白线
function paintSample(canvas, source, o) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const half = W >> 1;
  ctx.clearRect(0, 0, W, H);
  ctx.drawImage(source, 0, 0, half, H, 0, 0, half, H);

  const buf = ctx.getImageData(0, 0, W, H);
  cyanotype(buf.data, W, H, o);
  const right = ctx.createImageData(half, H);
  for (let y = 0; y < H; y++) {
    const from = (y * W + half) * 4;
    right.data.set(buf.data.subarray(from, from + half * 4), y * half * 4);
  }
  ctx.putImageData(right, half, 0);

  ctx.fillStyle = "rgba(246,248,252,0.9)";
  ctx.fillRect(half - 1, 0, 2, H);

  ctx.font = "600 11px system-ui, sans-serif";
  ctx.fillStyle = "rgba(255,255,255,0.82)";
  ctx.textAlign = "left";
  ctx.fillText("原图", 8, H - 9);
  ctx.textAlign = "right";
  ctx.fillText("晒出来", W - 8, H - 9);
}

export function cyanotypePanel(ws) {
  const source = paintSource();
  const DEMO = { ...normalize({}), amount: 100 };

  return {
    title: "蓝晒印相",
    desc: "把照片晒成一张蓝晒：铁盐感光后生成普鲁士蓝，薄的地方透出纸色发灰蓝、厚的地方发红发黑，边上留着手涂的边。",
    build() {
      let cy = { ...ws.cyanotype };
      let fmt = "png";
      let quality = 0.92;

      const sample = el("canvas.px-pic");
      sample.width = W;
      sample.height = H;

      const amount = slider({
        min: 0,
        max: 100,
        step: 1,
        value: cy.amount,
        format: (v) => (v === 0 ? "不晒" : `${v}%`),
        onInput: (v) => {
          cy.amount = v;
          apply();
        },
      });

      const exposure = slider({
        min: -100,
        max: 100,
        step: 1,
        value: cy.exposure,
        format: (v) => (v === 0 ? "正常" : v > 0 ? `多晒 ${v}%` : `少晒 ${-v}%`),
        onInput: (v) => {
          cy.exposure = v;
          apply();
        },
      });

      const contrast = slider({
        min: 0,
        max: 100,
        step: 1,
        value: cy.contrast,
        format: (v) => (v === 0 ? "平" : v > 70 ? "硬" : `${v}%`),
        onInput: (v) => {
          cy.contrast = v;
          apply();
        },
      });

      const paper = slider({
        min: 0,
        max: 100,
        step: 1,
        value: cy.paper,
        format: (v) => (v < 20 ? "冷白" : v > 70 ? "暖白" : `${v}%`),
        onInput: (v) => {
          cy.paper = v;
          apply();
        },
      });

      const fiber = slider({
        min: 0,
        max: 100,
        step: 1,
        value: cy.fiber,
        format: (v) => (v === 0 ? "光滑" : `${v}%`),
        onInput: (v) => {
          cy.fiber = v;
          apply();
        },
      });

      const brush = slider({
        min: 0,
        max: 100,
        step: 1,
        value: cy.brush,
        format: (v) => (v === 0 ? "满幅" : `${v}%`),
        onInput: (v) => {
          cy.brush = v;
          apply();
        },
      });

      const seed = slider({
        min: 1,
        max: 99,
        step: 1,
        value: cy.seed,
        format: (v) => `第 ${v} 张`,
        onInput: (v) => {
          cy.seed = v;
          apply();
        },
      });

      const presetBox = chips(
        PRESETS.map((p) => [p.key, p.label]),
        isIdentity(ws.cyanotype) ? "none" : "",
        (key) => {
          const preset = presetOf(key);
          if (!preset) return;
          Object.assign(cy, preset);
          syncSliders();
          apply();
        },
      );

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

      const info = el("div.stats");

      const exportBtn = primaryBtn("这样导出", () => {
        if (isIdentity(cy)) {
          ws.toast("强度是 0，跟直接导出没区别");
          return;
        }
        ws.export({ format: fmt, quality, suffix: "cyanotype" });
      });

      const resetBtn = ghostBtn("不晒", () => {
        Object.assign(cy, { ...normalize({}), amount: 0 });
        syncSliders();
        ws.cyanotype = { ...cy };
        apply();
      });

      function syncSliders() {
        amount.set(cy.amount);
        exposure.set(cy.exposure);
        contrast.set(cy.contrast);
        paper.set(cy.paper);
        fiber.set(cy.fiber);
        brush.set(cy.brush);
        seed.set(cy.seed);
      }

      function syncPresets() {
        const hit = PRESETS.find(
          (p) =>
            p.exposure === cy.exposure &&
            p.contrast === cy.contrast &&
            p.paper === cy.paper &&
            p.fiber === cy.fiber &&
            p.brush === cy.brush &&
            p.seed === cy.seed,
        );
        presetBox.set(hit ? hit.key : "");
      }

      function syncInfo() {
        paintSample(sample, source, isIdentity(cy) ? DEMO : normalize(cy));
        if (!ws.doc) {
          info.replaceChildren(statRow("尺寸", "还没有图"));
          return;
        }
        const n = normalize(cy);
        const out = ws.doc.source;
        info.replaceChildren(
          statRow("状态", isIdentity(cy) ? "未改动" : `晒 ${n.amount}% · 曝 ${n.exposure > 0 ? "+" : ""}${n.exposure}%`),
          statRow("密度曲线", `反差 ${n.contrast}% → 伽马 ${(1.9 - n.contrast * 0.013).toFixed(2)}`),
          statRow("纸", n.paper < 20 ? "冷白纸" : n.paper > 70 ? "暖白纸" : "中性纸"),
          statRow("涂布", n.brush === 0 ? "满幅" : `边上约 ${Math.round((n.brush / 100) * Math.min(out.width, out.height) * 0.085)} 像素`),
          statRow("输出尺寸", `${out.width} × ${out.height}`),
        );
      }

      function apply() {
        ws.cyanotype = { ...cy };
        syncPresets();
        syncInfo();
        ws.render();
      }

      function onImage() {
        cy = { ...ws.cyanotype };
        syncSliders();
        syncPresets();
        syncInfo();
      }

      const offLoad = ws.on("load", onImage);
      const offSelect = ws.on("select", onImage);
      const offHistory = ws.on("history", onImage);

      syncPresets();
      syncInfo();

      return {
        nodes: [
          group(
            "小样",
            sample,
            hint("左边是原图、右边是晒出来的。蓝晒的暗部不是蓝，是一层压上去的红黑 —— 只有薄的地方才是蓝的。"),
          ),
          group(
            "预设",
            presetBox,
            hint("「晒过了」会把高光也晒出颜色来，整体沉下去，像一张在太阳底下忘了收的相纸。"),
          ),
          group(
            "晒",
            field("强度", amount.input, amount.out),
            field("晒多久", exposure.input, exposure.out),
            field("反差", contrast.input, contrast.out),
            hint("强度是整道工艺的总开关。晒得越久整幅越沉；反差改的是密度曲线的弯法，两端不太动、中间拉得最狠。"),
          ),
          group(
            "纸",
            field("纸色", paper.input, paper.out),
            field("纤维", fiber.input, fiber.out),
            hint("纸色只影响亮部 —— 蓝薄的地方透出的是纸。纤维是纸上的细毛，越亮的地方越看得见。"),
          ),
          group(
            "涂布",
            field("手涂边", brush.input, brush.out),
            hint("真实的蓝晒是拿刷子刷的，边上会留下不齐的轮廓。开到 0 就是满幅平涂。"),
          ),
          group(
            "随机",
            field("第几张", seed.input, seed.out),
            hint("纤维的走向、刷子的抖动全靠这个号算出来：同一号每次一样（预览和导出对得上）。"),
          ),
          group("输出格式", formatBox, qualityField, hint("蓝晒只有蓝和纸两色，PNG 一般比 JPEG 更小、也不会有色度块。")),
          group("结果", info),
          group(
            "带走",
            exportBtn,
            resetBtn,
            hint("它是按「原底的密度」翻颜色的，所以前面调过黑白、曲线、色阶都会改变晒出来的浓淡。"),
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
