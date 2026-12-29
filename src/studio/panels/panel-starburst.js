import { chips, field, formatSeg, ghostBtn, group, hint, primaryBtn, seg, slider, statRow } from "../controls.js";
import { el } from "../../ui/dom.js";
import { DEFAULT, MAX_SPIKES, MIN_SPIKES, PRESETS, anglesOf, isIdentity, normalize, presetOf, reachOf, starburst } from "../../core/starburst.js";

const SAMPLE = 236;
const SAMPLE_H = 132;
const SHAPE = 52;

const SPIKE_OPTIONS = [
  ["3", "三道"],
  ["4", "四道"],
  ["5", "五道"],
  ["6", "六道"],
  ["8", "八道"],
  ["10", "十道"],
  ["12", "十二道"],
];

// 小样：暗底上一颗偏亮的路灯 + 两颗弱光点。
// 星芒要看的是「一亮点甩出几条线」，所以点必须小、必须比周围亮得多，
// 否则全是亮区就看不出哪条芒是从哪颗点长出来的。
function paintSample(canvas, o) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const img = ctx.createImageData(SAMPLE, SAMPLE_H);
  const d = img.data;
  for (let y = 0; y < SAMPLE_H; y++) {
    for (let x = 0; x < SAMPLE; x++) {
      const i = (y * SAMPLE + x) * 4;
      const t = y / (SAMPLE_H - 1);
      // 上暗下更暗，模拟入夜的天空
      d[i] = 14 + (1 - t) * 10;
      d[i + 1] = 17 + (1 - t) * 12;
      d[i + 2] = 26 + (1 - t) * 16;
      d[i + 3] = 255;
    }
  }
  const dots = [
    [74, 44, 2, [255, 252, 238]],
    [158, 70, 1, [236, 246, 255]],
    [196, 32, 1, [255, 236, 208]],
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
    // 空态也要看得出长什么样：跑一档演示参数再压暗
    starburst(d, SAMPLE, SAMPLE_H, { amount: 66, spikes: 6, length: 46, threshold: 78, rotate: 0 });
    for (let i = 0; i < d.length; i += 4) {
      d[i] *= 0.62;
      d[i + 1] *= 0.62;
      d[i + 2] *= 0.62;
    }
  } else {
    starburst(d, SAMPLE, SAMPLE_H, o);
  }
  ctx.putImageData(img, 0, 0);
}

// 芒形示意：一张正多边形星，边数与旋转一眼可见
function paintShape(canvas, o) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const n = SHAPE;
  ctx.clearRect(0, 0, n, n);
  const cx = n / 2;
  const cy = n / 2;
  const r = n / 2 - 6;
  ctx.fillStyle = "#12161f";
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fill();

  const angles = anglesOf(o.spikes, o.rotate);
  const len = Math.max(6, r * (0.35 + (o.length / 100) * 0.65));
  ctx.strokeStyle = isIdentity(o) ? "#4a5a76" : "#ffd479";
  ctx.lineWidth = 2;
  ctx.lineCap = "round";
  for (const a of angles) {
    // 两头都画：芒在亮点两侧对称长出去
    for (const dir of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * 3 * dir, cy + Math.sin(a) * 3 * dir);
      ctx.lineTo(cx + Math.cos(a) * len * dir, cy + Math.sin(a) * len * dir);
      ctx.stroke();
    }
  }
  ctx.fillStyle = "#fff8e6";
  ctx.beginPath();
  ctx.arc(cx, cy, 3.5, 0, Math.PI * 2);
  ctx.fill();
}

export function starburstPanel(ws) {
  return {
    title: "星芒",
    desc: "镜头前加十字滤镜那种：画面里每个亮点都甩出几道细线。线条的条数、长短、方向都能调，和光晕那种圆晕不是一回事。",
    build() {
      let sb = { ...ws.starburst };
      let fmt = "jpeg";
      let quality = 0.92;

      const sample = el("canvas.px-pic");
      sample.width = SAMPLE;
      sample.height = SAMPLE_H;

      const shape = el("canvas.star-pic");
      shape.width = SHAPE;
      shape.height = SHAPE;

      const amount = slider({
        min: 0,
        max: 100,
        step: 1,
        value: sb.amount,
        format: (v) => (v === 0 ? "不甩" : `${v}%`),
        onInput: (v) => {
          sb.amount = v;
          apply();
        },
      });

      const spikes = slider({
        min: MIN_SPIKES,
        max: MAX_SPIKES,
        step: 1,
        value: sb.spikes,
        format: (v) => `${v} 道`,
        onInput: (v) => {
          sb.spikes = v;
          apply();
        },
      });

      const length = slider({
        min: 0,
        max: 100,
        step: 1,
        value: sb.length,
        format: (v) => (v === 0 ? "不出芒" : `${v}%`),
        onInput: (v) => {
          sb.length = v;
          apply();
        },
      });

      const threshold = slider({
        min: 40,
        max: 99,
        step: 1,
        value: sb.threshold,
        format: (v) => `亮度 ${v}%`,
        onInput: (v) => {
          sb.threshold = v;
          apply();
        },
      });

      const rotate = slider({
        min: 0,
        max: 179,
        step: 1,
        value: sb.rotate,
        format: (v) => `${v}°`,
        onInput: (v) => {
          sb.rotate = v;
          apply();
        },
      });

      const spikeBox = seg(SPIKE_OPTIONS, String(sb.spikes), (v) => {
        sb.spikes = Number(v);
        syncSliders();
        apply();
      });

      const presetBox = chips(
        PRESETS.map((p) => [p.key, p.label]),
        isIdentity(ws.starburst) ? "none" : "",
        (key) => {
          const preset = presetOf(key);
          if (!preset) return;
          Object.assign(sb, preset);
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
        if (isIdentity(sb)) {
          ws.toast("强度是 0，一点芒都没甩，跟直接导出没区别");
          return;
        }
        ws.export({ format: fmt, quality, suffix: "star" });
      });

      const resetBtn = ghostBtn("不甩", () => {
        Object.assign(sb, DEFAULT);
        syncSliders();
        ws.starburst = { ...sb };
        apply();
      });

      const qualityField = field("质量", qualitySlider.input, qualitySlider.out);

      function syncSliders() {
        amount.set(sb.amount);
        spikes.set(sb.spikes);
        length.set(sb.length);
        threshold.set(sb.threshold);
        rotate.set(sb.rotate);
        spikeBox.set(String(sb.spikes));
      }

      function syncPresets() {
        const hit = PRESETS.find(
          (p) =>
            p.amount === sb.amount &&
            p.spikes === sb.spikes &&
            p.length === sb.length &&
            p.threshold === sb.threshold &&
            p.rotate === sb.rotate,
        );
        presetBox.set(hit ? hit.key : "");
      }

      function syncInfo() {
        paintSample(sample, sb);
        paintShape(shape, normalize(sb));
        if (!ws.doc) {
          info.replaceChildren(statRow("尺寸", "还没有图"));
          return;
        }
        const o = normalize(sb);
        const reach = reachOf(o.length, ws.doc.width, ws.doc.height);
        info.replaceChildren(
          statRow("状态", isIdentity(sb) ? "未改动" : `${o.spikes} 道 · 强度 ${o.amount}%`),
          statRow("长度", reach > 0 ? `约 ${Math.round(reach)} 像素` : "—"),
          statRow("方向", o.rotate === 0 ? "水平起头" : `转 ${o.rotate}°`),
          statRow("算多亮算亮点", `亮度 ${o.threshold}% 以上`),
        );
      }

      function apply() {
        ws.starburst = { ...sb };
        syncPresets();
        syncInfo();
        ws.render();
      }

      function onImage() {
        sb = { ...ws.starburst };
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
            hint("三颗小光点散在夜色里。强度一推，每颗都甩出自己的芒 —— 亮的那颗长，暗的那颗几乎不出。"),
          ),
          group(
            "预设",
            presetBox,
            hint("「十字滤镜」是最常见的那种，四道芒；「太阳星芒」八道并整体转了个角度，像正对太阳拍。"),
          ),
          group(
            "芒",
            field("星芒强度", amount.input, amount.out),
            field("星芒长度", length.input, length.out),
            hint("长度按短边折算，所以横图竖图看起来一样长。长度归零等于不出芒，只剩原来的光点。"),
          ),
          group(
            "条数",
            spikeBox,
            spikes.input,
            spikes.out,
            hint("镜头光圈的叶片是偶数就成对抵消，是奇数芒数翻倍 —— 所以常见的十字是四道、六芒是六道。这里直接给条数。"),
          ),
          group(
            "谁算亮点",
            threshold.input,
            threshold.out,
            hint("只有比四邻都亮的点才甩芒。一片亮天空不该整片甩，阈值调低会让更多中间调参与。"),
          ),
          group("方向", rotate.input, rotate.out, hint("整体转一下。光芒与地平线的关系一眼就看出来，正着拍和斜着拍不一样。")),
          group("芒形", shape),
          group("输出格式", formatBox, qualityField),
          group("结果", info),
          group(
            "带走",
            exportBtn,
            resetBtn,
            hint("星芒是镜头里的衍射，所以它跑在光晕之后、移轴和散景之前 —— 芒该被景深糊掉才对。"),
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
