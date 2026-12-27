import { chips, field, formatSeg, ghostBtn, group, hint, primaryBtn, slider, statRow } from "../controls.js";
import { el } from "../../ui/dom.js";
import { PRESETS, crayon, isIdentity, normalize, presetOf } from "../../core/crayon.js";

const SAMPLE = 236;
const SAMPLE_H = 150;
const DEMO = { amount: 100, colors: 6, grain: 55, pressure: 72, paper: 86, seed: 9 };

// 小样要有大块的亮面和暗面：蜡笔是「纸齿挂住多少蜡」，一片灰的图上根本看不出
// 纸孔在哪儿。所以这里画一半天一半地，再放一个亮块和一条暗的树干。
function paintSource() {
  const img = new ImageData(SAMPLE, SAMPLE_H);
  const d = img.data;
  for (let y = 0; y < SAMPLE_H; y++) {
    for (let x = 0; x < SAMPLE; x++) {
      const i = (y * SAMPLE + x) * 4;
      const t = y / (SAMPLE_H - 1);
      let r = 104 + t * 66;
      let g = 152 + t * 56;
      let b = 202 + t * 36;
      if (y > 92) {
        const k = (y - 92) / (SAMPLE_H - 92);
        r = 198 - k * 44;
        g = 184 - k * 48;
        b = 98 - k * 30;
      }
      const sx = (x - 172) / 24;
      const sy = (y - 40) / 24;
      if (sx * sx + sy * sy < 1) {
        r = 252;
        g = 236;
        b = 172;
      }
      const tx = (x - 70) / 18;
      const ty = (y - 88) / 26;
      if (tx * tx + ty * ty < 1) {
        r = 56;
        g = 88;
        b = 62;
      }
      d[i] = r;
      d[i + 1] = g;
      d[i + 2] = b;
      d[i + 3] = 255;
    }
  }
  return img;
}

// 左半原图、右半画完，中间一条白线：一眼看得出「蜡只挂在齿上、孔里露纸色」。
function paintSample(canvas, src, o) {
  const ctx = canvas.getContext("2d");
  if (!ctx || !src) return;
  const half = SAMPLE >> 1;
  const out = new ImageData(new Uint8ClampedArray(src.data), SAMPLE, SAMPLE_H);
  crayon(out.data, SAMPLE, SAMPLE_H, o);
  const img = new ImageData(new Uint8ClampedArray(src.data), SAMPLE, SAMPLE_H);
  for (let y = 0; y < SAMPLE_H; y++) {
    for (let x = half; x < SAMPLE; x++) {
      const i = (y * SAMPLE + x) * 4;
      img.data[i] = out.data[i];
      img.data[i + 1] = out.data[i + 1];
      img.data[i + 2] = out.data[i + 2];
    }
    const j = (y * SAMPLE + half) * 4;
    img.data[j] = 250;
    img.data[j + 1] = 250;
    img.data[j + 2] = 250;
  }
  ctx.putImageData(img, 0, 0);
}

export function crayonPanel(ws) {
  return {
    title: "蜡笔",
    desc: "当成拿蜡笔重画一遍：颜色收进盒子里那几支，蜡只挂在纸的凸起上，纸孔露出来还是纸色。",
    build() {
      let cy = { ...ws.crayon };
      let fmt = "jpeg";
      let quality = 0.92;
      const source = paintSource();

      const sample = el("canvas.px-pic");
      sample.width = SAMPLE;
      sample.height = SAMPLE_H;

      const amount = slider({
        min: 0,
        max: 100,
        step: 1,
        value: cy.amount,
        format: (v) => (v === 0 ? "不动" : `${v}%`),
        onInput: (v) => {
          cy.amount = v;
          apply();
        },
      });

      const colors = slider({
        min: 3,
        max: 16,
        step: 1,
        value: cy.colors,
        format: (v) => `${v} 支`,
        onInput: (v) => {
          cy.colors = v;
          apply();
        },
      });

      const grain = slider({
        min: 0,
        max: 100,
        step: 1,
        value: cy.grain,
        format: (v) => (v === 0 ? "平纸" : `粗 ${v}%`),
        onInput: (v) => {
          cy.grain = v;
          apply();
        },
      });

      const pressure = slider({
        min: 0,
        max: 100,
        step: 1,
        value: cy.pressure,
        format: (v) => (v === 0 ? "几乎不上色" : `${v}%`),
        onInput: (v) => {
          cy.pressure = v;
          apply();
        },
      });

      const paper = slider({
        min: 0,
        max: 100,
        step: 1,
        value: cy.paper,
        format: (v) => (v === 0 ? "发灰的旧纸" : `偏白 ${v}%`),
        onInput: (v) => {
          cy.paper = v;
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
        isIdentity(ws.crayon) ? "none" : "",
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
          syncInfo();
        },
      });

      const qualityField = field("质量", qualitySlider.input, qualitySlider.out);

      const formatBox = formatSeg(["jpeg", "png", "webp"], fmt, (f) => {
        fmt = f;
        qualityField.hidden = f === "png";
      });

      const info = el("div.stats");

      const exportBtn = primaryBtn("这样导出", () => {
        if (isIdentity(cy)) {
          ws.toast("强度是 0，一点蜡都没上，跟直接导出没区别");
          return;
        }
        ws.export({ format: fmt, quality, suffix: "crayon" });
      });

      const resetBtn = ghostBtn("不画", () => {
        Object.assign(cy, { amount: 0 });
        syncSliders();
        ws.crayon = { ...cy };
        apply();
      });

      function syncSliders() {
        amount.set(cy.amount);
        colors.set(cy.colors);
        grain.set(cy.grain);
        pressure.set(cy.pressure);
        paper.set(cy.paper);
        seed.set(cy.seed);
      }

      function syncPresets() {
        const hit = PRESETS.find(
          (p) =>
            p.amount === cy.amount &&
            p.colors === cy.colors &&
            p.grain === cy.grain &&
            p.pressure === cy.pressure &&
            p.paper === cy.paper &&
            p.seed === cy.seed,
        );
        presetBox.set(hit ? hit.key : "");
      }

      function syncInfo() {
        paintSample(sample, source, isIdentity(cy) ? DEMO : normalize(cy));
        if (!ws.doc) {
          info.replaceChildren(statRow("输出尺寸", "还没有图"));
          return;
        }
        const n = normalize(cy);
        info.replaceChildren(
          statRow("状态", isIdentity(cy) ? "未改动" : `上蜡 ${n.amount}%`),
          statRow("颜色", `${n.colors} 支蜡笔`),
          statRow("纸齿", n.grain === 0 ? "平纸，全涂满" : `粗 ${n.grain}%，孔里露纸色`),
          statRow("下压力度", `${n.pressure}%`),
          statRow("纸色", n.paper >= 90 ? "很白" : n.paper >= 50 ? "暖白" : "发灰的旧纸"),
          statRow("输出尺寸", `${ws.doc.width} × ${ws.doc.height}`),
        );
      }

      function apply() {
        ws.crayon = { ...cy };
        syncPresets();
        syncInfo();
        ws.render();
      }

      function onImage() {
        cy = { ...ws.crayon };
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
            hint("左半原图、右半画完：看纸孔里露出来的那层纸色，和颜色被收进几支蜡笔之后的落差。"),
          ),
          group("预设", presetBox, hint("「儿童蜡笔」只有 5 支色、纸最粗；「色粉」最细最软；「旧纸」纸色发灰。")),
          group(
            "上多少蜡",
            field("强度", amount.input, amount.out),
            hint("强度是和原图混合，不是替换：拉到中间能同时看见照片和蜡笔两层的味道。"),
          ),
          group(
            "颜色",
            field("几支蜡笔", colors.input, colors.out),
            hint("支数越少，颜色越被收拢成几个色阶 —— 蜡笔画的「色块感」就是从这儿来的，不是模糊。"),
          ),
          group(
            "纸",
            field("纸齿粗细", grain.input, grain.out),
            hint("纸齿越粗，挂上的蜡越少、露出来的纸孔越多；平纸等于整片涂满。"),
            field("纸色", paper.input, paper.out),
            hint("纸孔里露的是这张纸本身的颜色，不是白色：选旧纸时整幅会蒙一层暖灰。"),
          ),
          group(
            "手",
            field("下压力度", pressure.input, pressure.out),
            hint("压力只决定「蜡压进纸孔多少」，不改颜色深浅 —— 想更浓应该调强度。"),
          ),
          group(
            "随机",
            field("纸号", seed.input, seed.out),
            hint("纸齿的纹理全靠这个号算出来：同一号每次一样（预览和导出对得上），换号就是另一张纸。"),
          ),
          group("输出格式", formatBox, qualityField, hint("蜡笔画色阶少，JPEG 压得动；想留纸齿细节就选 PNG。")),
          group("结果", info),
          group(
            "带走",
            exportBtn,
            resetBtn,
            hint("它会把细节换成色块、再也回不来 —— 想留住主体，先用局部蒙版圈出主体再只画背景。"),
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
