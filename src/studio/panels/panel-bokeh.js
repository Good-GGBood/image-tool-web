import { chips, field, formatSeg, ghostBtn, group, hint, primaryBtn, seg, slider, statRow } from "../controls.js";
import { el } from "../../ui/dom.js";
import {
  MAX_BLADES,
  MAX_RADIUS,
  PRESETS,
  apertureAt,
  blurOf,
  bokeh,
  isIdentity,
  normalize,
  presetOf,
  tapCountFor,
} from "../../core/bokeh.js";

const SAMPLE = 236;
const SAMPLE_H = 120;
const APERTURE = 44;

const BLADE_OPTIONS = [
  ["0", "圆孔"],
  ["3", "三边"],
  ["5", "五边"],
  ["6", "六边"],
  ["8", "八边"],
  ["9", "九边"],
];

// 小样：一块暗底 + 几颗不同亮度的点。散景要看的不是「糊没糊」，
// 而是亮点散开后的光斑形状 —— 所以点要小、要比底色亮得多。
function paintSample(canvas, o) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const img = ctx.createImageData(SAMPLE, SAMPLE_H);
  const d = img.data;
  for (let y = 0; y < SAMPLE_H; y++) {
    for (let x = 0; x < SAMPLE; x++) {
      const i = (y * SAMPLE + x) * 4;
      const t = y / (SAMPLE_H - 1);
      d[i] = 18 + t * 14;
      d[i + 1] = 20 + t * 16;
      d[i + 2] = 26 + t * 20;
      d[i + 3] = 255;
    }
  }
  const dots = [
    [46, 34, 3, [255, 246, 214]],
    [96, 62, 2, [235, 245, 255]],
    [150, 30, 3, [255, 226, 190]],
    [186, 78, 2, [252, 250, 240]],
    [70, 92, 2, [255, 236, 205]],
    [124, 100, 3, [244, 248, 255]],
  ];
  for (const [cx, cy, r, rgb] of dots) {
    for (let y = cy - r; y <= cy + r; y++) {
      for (let x = cx - r; x <= cx + r; x++) {
        if (x < 0 || y < 0 || x >= SAMPLE || y >= SAMPLE_H) continue;
        const i = (y * SAMPLE + x) * 4;
        d[i] = rgb[0];
        d[i + 1] = rgb[1];
        d[i + 2] = rgb[2];
      }
    }
  }
  if (isIdentity(o)) {
    // 空态也要看得出长什么样：用一档演示参数跑一遍再压暗
    bokeh(d, SAMPLE, SAMPLE_H, { radius: 52, blades: 6, boost: 40, threshold: 62 });
    for (let i = 0; i < d.length; i += 4) {
      d[i] *= 0.55;
      d[i + 1] *= 0.55;
      d[i + 2] *= 0.55;
    }
  } else {
    bokeh(d, SAMPLE, SAMPLE_H, o);
  }
  ctx.putImageData(img, 0, 0);
}

// 光圈形状：把多边形画出来，边数改了能一眼看到
function paintAperture(canvas, blades) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const n = APERTURE;
  ctx.clearRect(0, 0, n, n);
  const cx = n / 2;
  const cy = n / 2;
  const r = n / 2 - 4;
  ctx.beginPath();
  if (!blades) {
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
  } else {
    for (let i = 0; i < 64; i++) {
      const a = (i / 64) * Math.PI * 2;
      const k = apertureAt(a, blades);
      const x = cx + Math.cos(a) * r * k;
      const y = cy + Math.sin(a) * r * k;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();
  }
  ctx.fillStyle = "#2b3448";
  ctx.fill();
  ctx.strokeStyle = "#8fb6ff";
  ctx.lineWidth = 1.5;
  ctx.stroke();
}

export function bokehPanel(ws) {
  return {
    title: "镜头散景",
    desc: "大光圈下的焦外：整幅按光圈形状散开，亮点会膨成一块块同形状的光斑。和移轴、径向、动感那几种模糊不是一回事。",
    build() {
      let bk = { ...ws.bokeh };
      let fmt = "jpeg";
      let quality = 0.92;

      const sample = el("canvas.px-pic");
      sample.width = SAMPLE;
      sample.height = SAMPLE_H;

      const aperture = el("canvas.aperture-pic");
      aperture.width = APERTURE;
      aperture.height = APERTURE;

      const radius = slider({
        min: 0,
        max: MAX_RADIUS,
        step: 1,
        value: bk.radius,
        format: (v) => (v === 0 ? "不散" : `${v}%`),
        onInput: (v) => {
          bk.radius = v;
          apply();
        },
      });

      const bladeBox = seg(BLADE_OPTIONS, String(bk.blades), (v) => {
        bk.blades = Number(v);
        apply();
      });

      const boost = slider({
        min: 0,
        max: 100,
        step: 1,
        value: bk.boost,
        format: (v) => (v === 0 ? "平摊" : `${v}%`),
        onInput: (v) => {
          bk.boost = v;
          apply();
        },
      });

      const threshold = slider({
        min: 0,
        max: 100,
        step: 1,
        value: bk.threshold,
        format: (v) => `亮度 ${v}%`,
        onInput: (v) => {
          bk.threshold = v;
          apply();
        },
      });

      const presetBox = chips(
        PRESETS.map((p) => [p.key, p.label]),
        isIdentity(ws.bokeh) ? "none" : "",
        (key) => {
          const preset = presetOf(key);
          if (!preset) return;
          Object.assign(bk, preset);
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
          syncInfo();
        },
      });

      const formatBox = formatSeg(["jpeg", "png", "webp"], fmt, (f) => {
        fmt = f;
        qualityField.hidden = f === "png";
      });

      const info = el("div.stats");

      const exportBtn = primaryBtn("这样导出", () => {
        if (isIdentity(bk)) {
          ws.toast("半径是 0，画面一点没散，跟直接导出没区别");
          return;
        }
        ws.export({ format: fmt, quality, suffix: "bokeh" });
      });

      const resetBtn = ghostBtn("不散", () => {
        Object.assign(bk, { radius: 0, blades: 0, boost: 45, threshold: 70 });
        syncSliders();
        ws.bokeh = { ...bk };
        apply();
      });

      const qualityField = field("质量", qualitySlider.input, qualitySlider.out);

      function syncSliders() {
        radius.set(bk.radius);
        bladeBox.set(String(bk.blades));
        boost.set(bk.boost);
        threshold.set(bk.threshold);
      }

      function syncPresets() {
        const hit = PRESETS.find(
          (p) =>
            p.radius === bk.radius &&
            p.blades === bk.blades &&
            p.boost === bk.boost &&
            p.threshold === bk.threshold,
        );
        presetBox.set(hit ? hit.key : "");
      }

      function syncInfo() {
        paintSample(sample, bk);
        paintAperture(aperture, normalize(bk).blades);
        if (!ws.doc) {
          info.replaceChildren(statRow("尺寸", "还没有图"));
          return;
        }
        const o = normalize(bk);
        const px = blurOf(o.radius, ws.doc.width, ws.doc.height);
        info.replaceChildren(
          statRow("状态", isIdentity(bk) ? "未改动" : `${o.blades ? `${o.blades} 边形` : "圆孔"} · 半径 ${o.radius}%`),
          statRow("展开半径", px > 0 ? `约 ${px} 像素` : "—"),
          statRow("采样点", px > 0 ? `${tapCountFor(px)} 个` : "—"),
          statRow("亮点加权", o.boost === 0 ? "不加权" : `${o.boost}%`),
        );
      }

      function apply() {
        ws.bokeh = { ...bk };
        syncPresets();
        syncInfo();
        ws.render();
      }

      function onImage() {
        bk = { ...ws.bokeh };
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
            hint("几颗小亮点散在暗底上。半径一推大，它们会膨成一块块同形状的光斑，而不是一团灰。"),
          ),
          group(
            "预设",
            presetBox,
            hint("「夜景光斑」把亮点加权开到很大，路灯、车灯会自己亮成一团；「人像散景」边数少一点，背景更软。"),
          ),
          group(
            "光圈",
            radius.input,
            radius.out,
            bladeBox,
            hint("边数是这片光斑的形状：圆孔最柔，五边六边能看出棱角 —— 很多老镜头的焦外就是六边形。"),
          ),
          group(
            "亮点的分量",
            field("加权", boost.input, boost.out),
            field("阈值", threshold.input, threshold.out),
            hint("阈值以上的部分才算「亮点」，加权越大，亮点散开时越亮、边缘越硬。阈值调低等于把所有中间调也当亮点。"),
          ),
          group("光圈形状", aperture),
          group("输出格式", formatBox, qualityField),
          group("结果", info),
          group(
            "带走",
            exportBtn,
            resetBtn,
            hint("散景是镜头成像的一部分，所以它跑在移轴、径向、动感这些「快门期间」的效果之前。"),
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
