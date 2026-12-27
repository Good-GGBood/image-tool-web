import { chips, field, formatSeg, ghostBtn, group, hint, primaryBtn, slider, statRow } from "../controls.js";
import { el } from "../../ui/dom.js";
import { DEFAULT, PRESETS, emboss, isIdentity, normalize, offsetOf, presetOf } from "../../core/emboss.js";

const SAMPLE = 236;
const SAMPLE_H = 132;
const DEMO = { depth: 62, angle: 135, softness: 26, keep: 0 };

// 小样左半是原样、右半是压过之后。图案要挑「有立体感的东西」：一个球、一条圆角条、
// 一个三角 —— 平面渐变压出来是一整片均匀的灰，看不出所以然。
function paintBase(ctx) {
  ctx.fillStyle = "#3c4150";
  ctx.fillRect(0, 0, SAMPLE, SAMPLE_H);
  const g1 = ctx.createRadialGradient(70, 52, 4, 70, 52, 46);
  g1.addColorStop(0, "#f2efe6");
  g1.addColorStop(1, "#6d7183");
  ctx.fillStyle = g1;
  ctx.beginPath();
  ctx.arc(70, 52, 46, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#c8552f";
  ctx.beginPath();
  ctx.roundRect(132, 74, 84, 34, 9);
  ctx.fill();
  ctx.fillStyle = "#2f6d8c";
  ctx.beginPath();
  ctx.moveTo(176, 12);
  ctx.lineTo(216, 66);
  ctx.lineTo(136, 66);
  ctx.closePath();
  ctx.fill();
}

function paintSample(canvas, o) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  paintBase(ctx);
  const img = ctx.getImageData(0, 0, SAMPLE, SAMPLE_H);
  const d = img.data;
  const half = SAMPLE >> 1;
  const rightAll = new Uint8ClampedArray(SAMPLE_H * half * 4);
  for (let y = 0; y < SAMPLE_H; y++) {
    for (let x = 0; x < half; x++) {
      const from = (y * SAMPLE + half + x) * 4;
      const to = (y * half + x) * 4;
      rightAll[to] = d[from];
      rightAll[to + 1] = d[from + 1];
      rightAll[to + 2] = d[from + 2];
      rightAll[to + 3] = 255;
    }
  }
  emboss(rightAll, half, SAMPLE_H, isIdentity(o) ? DEMO : o);
  for (let y = 0; y < SAMPLE_H; y++) {
    for (let x = 0; x < half; x++) {
      const to = (y * SAMPLE + half + x) * 4;
      const from = (y * half + x) * 4;
      d[to] = rightAll[from];
      d[to + 1] = rightAll[from + 1];
      d[to + 2] = rightAll[from + 2];
    }
  }
  for (let y = 0; y < SAMPLE_H; y++) {
    const i = (y * SAMPLE + half) * 4;
    d[i] = 250;
    d[i + 1] = 250;
    d[i + 2] = 250;
  }
  ctx.putImageData(img, 0, 0);
}

export function embossPanel(ws) {
  return {
    title: "浮雕压印",
    desc: "把画面压成浅浮雕：亮的地方凸出来、暗的地方凹下去，光从左上打过来就在斜面上留一道亮边、反方向留一道暗边。",
    build() {
      // 面板里存原始 0–100 数值域，只在显示层调 normalize，
      // 否则 core 再除一次百，强度会缩成 1%
      let em = { ...ws.emboss };
      let fmt = "jpeg";
      let quality = 0.92;

      const sample = el("canvas.px-pic");
      sample.width = SAMPLE;
      sample.height = SAMPLE_H;

      const depth = slider({
        min: 0,
        max: 100,
        step: 1,
        value: em.depth,
        format: (v) => (v === 0 ? "不压" : `${v}%`),
        onInput: (v) => {
          em.depth = v;
          apply();
        },
      });

      const angle = slider({
        min: 0,
        max: 359,
        step: 1,
        value: em.angle,
        format: (v) => `${v}°`,
        onInput: (v) => {
          em.angle = v;
          apply();
        },
      });

      const softness = slider({
        min: 0,
        max: 100,
        step: 1,
        value: em.softness,
        format: (v) => (v === 0 ? "硬边" : `${v}%`),
        onInput: (v) => {
          em.softness = v;
          apply();
        },
      });

      const keep = slider({
        min: 0,
        max: 100,
        step: 1,
        value: em.keep,
        format: (v) => (v === 0 ? "纯浮雕" : `留 ${v}%`),
        onInput: (v) => {
          em.keep = v;
          apply();
        },
      });

      const presetBox = chips(
        PRESETS.map((p) => [p.key, p.label]),
        isIdentity(ws.emboss) ? "none" : "",
        (key) => {
          const preset = presetOf(key);
          if (!preset) return;
          Object.assign(em, { depth: preset.depth, angle: preset.angle, softness: preset.softness, keep: preset.keep });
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
        if (isIdentity(em)) {
          ws.toast("强度是 0，一点浮雕都没压，跟直接导出没区别");
          return;
        }
        ws.export({ format: fmt, quality, suffix: "emboss" });
      });

      const resetBtn = ghostBtn("不压", () => {
        Object.assign(em, DEFAULT);
        syncSliders();
        ws.emboss = { ...em };
        apply();
      });

      const qualityField = field("质量", qualitySlider.input, qualitySlider.out);

      function syncSliders() {
        depth.set(em.depth);
        angle.set(em.angle);
        softness.set(em.softness);
        keep.set(em.keep);
      }

      function syncPresets() {
        const hit = PRESETS.find(
          (p) => p.depth === em.depth && p.angle === em.angle && p.softness === em.softness && p.keep === em.keep,
        );
        presetBox.set(hit ? hit.key : "");
      }

      function syncInfo() {
        paintSample(sample, em);
        if (!ws.doc) {
          info.replaceChildren(statRow("尺寸", "还没有图"));
          return;
        }
        const o = normalize(em);
        const px = offsetOf(o.softness, ws.doc.width, ws.doc.height);
        info.replaceChildren(
          statRow("状态", isIdentity(em) ? "未改动" : `${o.depth}% · 角度 ${o.angle}°`),
          statRow("取样距离", px > 0 ? `约 ${px} 像素` : "—"),
          statRow("底色", o.keep === 0 ? "中性灰（只剩凹凸）" : `保留 ${o.keep}% 原色`),
        );
      }

      function apply() {
        ws.emboss = { ...em };
        syncPresets();
        syncInfo();
        ws.render();
      }

      function onImage() {
        em = { ...ws.emboss };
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
          group("小样", sample, hint("左半是原样，右半是压过的：球面鼓起来、条子翘起来，都是明暗被当成斜坡算出来的。")),
          group("预设", presetBox, hint("「彩色浮雕」留着原来的颜色，只加一层明暗 —— 适合当底纹用。")),
          group(
            "压多深",
            field("强度", depth.input, depth.out),
            hint("强度拉满会压成一块死灰的板子；一般三到六成就看得出立体感，又不至于把细节全糊掉。"),
          ),
          group("光从哪来", angle.input, angle.out, hint("135° 是左上打光，这是默认；换成 315° 就整个反过来，凸的地方看着凹下去。")),
          group(
            "斜面的宽窄",
            softness.input,
            softness.out,
            hint("取样距离按画面短边折算：这个值越大，取样点离得越远、斜面越宽，细节反而越少。"),
          ),
          group("留不留颜色", keep.input, keep.out, hint("留 0 就是纯灰浮雕；留得多一点，原来的颜色会当底子透出来。")),
          group("输出格式", formatBox, qualityField),
          group("结果", info),
          group(
            "带走",
            exportBtn,
            resetBtn,
            hint("浮雕只认明暗，所以彩色图压完基本只剩灰 —— 想留住颜色就把「留不留颜色」调上去。"),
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
