import { chips, field, formatSeg, ghostBtn, group, hint, primaryBtn, slider, statRow } from "../controls.js";
import { el } from "../../ui/dom.js";
import { DEFAULT, PRESETS, isIdentity, normalize, presetOf, radiusPx, retouch } from "../../core/retouch.js";

const SAMPLE = 236;
const SAMPLE_H = 132;
const DEMO = { strength: 70, radius: 55, edge: 42 };

// 小样分左右两半：左原样、右磨后，中间一条细线。
// 皮肤用带颗粒的肤色渐变，再点几颗深浅不一的斑点，底色偏红一点（真脸就是这个色偏）；
// 底下压一条硬边（发际线）—— 磨皮该把斑点摊平，但这条边必须还在。
function paintSample(canvas, o) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const img = ctx.createImageData(SAMPLE, SAMPLE_H);
  const d = img.data;
  const half = SAMPLE >> 1;
  const edgeY = Math.round(SAMPLE_H * 0.78);
  for (let y = 0; y < SAMPLE_H; y++) {
    for (let x = 0; x < SAMPLE; x++) {
      const i = (y * SAMPLE + x) * 4;
      const across = x / (SAMPLE - 1);
      // 一颗颗的斑点：3×3 一组，靠整数哈希定位置
      const gx = x >> 1;
      const gy = y >> 1;
      const h = ((gx * 73856093) ^ (gy * 19349663)) >>> 0;
      let spot = 0;
      if (h % 37 === 0) spot = -26;
      else if (h % 29 === 0) spot = 16;
      const grain = (h % 11) - 5;
      let r = 214 + across * 16 + spot + grain;
      let g = 168 + across * 14 + spot * 0.8 + grain;
      let b = 146 + across * 12 + spot * 0.6 + grain;
      if (y > edgeY) {
        // 发际线以下的头发：硬边，磨皮不该动它
        r = 42 + grain * 0.6;
        g = 34 + grain * 0.6;
        b = 32 + grain * 0.6;
      }
      d[i] = r;
      d[i + 1] = g;
      d[i + 2] = b;
      d[i + 3] = 255;
    }
  }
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
  retouch(rightAll, half, SAMPLE_H, isIdentity(o) ? DEMO : o);
  for (let y = 0; y < SAMPLE_H; y++) {
    for (let x = 0; x < half; x++) {
      const to = (y * SAMPLE + half + x) * 4;
      const from = (y * half + x) * 4;
      let v0 = rightAll[from];
      let v1 = rightAll[from + 1];
      let v2 = rightAll[from + 2];
      if (isIdentity(o)) {
        // 空态也压暗一档，跟别的面板一样"演示但不当真"
        v0 *= 0.62;
        v1 *= 0.62;
        v2 *= 0.62;
      }
      d[to] = v0;
      d[to + 1] = v1;
      d[to + 2] = v2;
    }
  }
  // 分界线
  for (let y = 0; y < SAMPLE_H; y++) {
    const i = (y * SAMPLE + half) * 4;
    d[i] = 250;
    d[i + 1] = 250;
    d[i + 2] = 250;
  }
  ctx.putImageData(img, 0, 0);
}

export function retouchPanel(ws) {
  return {
    title: "磨皮",
    desc: "把皮肤上的斑块摊平，同时把该有的边留住。它按局部方差判断哪里平、哪里有边，所以不是一味地糊。",
    build() {
      // 面板里存的是原始数值域（0–100），跟滑杆一致；只在显示层调 normalize，
      // 否则 core 再除一次百，强度会缩成 1%
      let rt = { ...ws.retouch };
      let fmt = "jpeg";
      let quality = 0.92;

      const sample = el("canvas.px-pic");
      sample.width = SAMPLE;
      sample.height = SAMPLE_H;

      const strength = slider({
        min: 0,
        max: 100,
        step: 1,
        value: rt.strength,
        format: (v) => (v === 0 ? "不磨" : `${v}%`),
        onInput: (v) => {
          rt.strength = v;
          apply();
        },
      });

      const radius = slider({
        min: 0,
        max: 100,
        step: 1,
        value: rt.radius,
        format: (v) => (v === 0 ? "不磨" : `${v}%`),
        onInput: (v) => {
          rt.radius = v;
          apply();
        },
      });

      const edge = slider({
        min: 0,
        max: 100,
        step: 1,
        value: rt.edge,
        format: (v) => `${v}%`,
        onInput: (v) => {
          rt.edge = v;
          apply();
        },
      });

      const presetBox = chips(
        PRESETS.map((p) => [p.key, p.label]),
        isIdentity(ws.retouch) ? "none" : "",
        (key) => {
          const preset = presetOf(key);
          if (!preset) return;
          Object.assign(rt, preset);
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
        if (isIdentity(rt)) {
          ws.toast("强度是 0，一点都没磨，跟直接导出没区别");
          return;
        }
        ws.export({ format: fmt, quality, suffix: "skin" });
      });

      const resetBtn = ghostBtn("不磨", () => {
        Object.assign(rt, DEFAULT);
        syncSliders();
        ws.retouch = { ...rt };
        apply();
      });

      const qualityField = field("质量", qualitySlider.input, qualitySlider.out);

      function syncSliders() {
        strength.set(rt.strength);
        radius.set(rt.radius);
        edge.set(rt.edge);
      }

      function syncPresets() {
        const hit = PRESETS.find(
          (p) => p.strength === rt.strength && p.radius === rt.radius && p.edge === rt.edge,
        );
        presetBox.set(hit ? hit.key : "");
      }

      function syncInfo() {
        paintSample(sample, rt);
        if (!ws.doc) {
          info.replaceChildren(statRow("尺寸", "还没有图"));
          return;
        }
        const o = normalize(rt);
        const px = radiusPx(o.radius, ws.doc.width, ws.doc.height);
        info.replaceChildren(
          statRow("状态", isIdentity(rt) ? "未改动" : `${o.strength}% · 半径 ${o.radius}%`),
          statRow("实际半径", px > 0 ? `约 ${px} 像素` : "—"),
          statRow("边缘保留", o.edge >= 60 ? "很高（只抹很小的起伏）" : o.edge >= 30 ? "中等" : "很低（容易把细节也抹掉）"),
        );
      }

      function apply() {
        ws.retouch = { ...rt };
        syncPresets();
        syncInfo();
        ws.render();
      }

      function onImage() {
        rt = { ...ws.retouch };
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
          group("小样", sample, hint("左半是原样，右半是磨过之后：斑点被摊平了，底下那条发际线还在。")),
          group(
            "预设",
            presetBox,
            hint("「塑料感」就是社交软件那种磨法 —— 皮肤像抛过光，只能当风格用，不是修图。"),
          ),
          group(
            "磨多少",
            field("强度", strength.input, strength.out),
            field("半径", radius.input, radius.out),
            hint("半径按画面短边折算，跟导出尺寸无关，所以预览和成片的颗粒大小一致。"),
          ),
          group(
            "留多少边",
            edge.input,
            edge.out,
            hint("这一档是「多大的起伏才算边」：调高，细纹也会被当成边留下；调低，连睫毛都抹平。"),
          ),
          group("输出格式", formatBox, qualityField),
          group("结果", info),
          group(
            "带走",
            exportBtn,
            resetBtn,
            hint("磨皮不是越多越好：脸上该有的结构（鼻影、法令纹）抹掉之后，人就变成另一个人了。"),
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
