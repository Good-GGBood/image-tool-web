import { chips, field, formatSeg, ghostBtn, group, hint, primaryBtn, slider, statRow } from "../controls.js";
import { el } from "../../ui/dom.js";
import { PRESETS, isIdentity, normalize, presetOf, woodcut } from "../../core/woodcut.js";

const SAMPLE = 236;
const SAMPLE_H = 150;

// 小样要有人物一样的层次：中间调（该出排线的地方）占大头。
// 纯灰阶做版画看不出排线的意义 —— 它全靠中间调怎么排线来还原灰。
function paintSample(canvas, o) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const img = ctx.createImageData(SAMPLE, SAMPLE_H);
  const d = img.data;
  for (let y = 0; y < SAMPLE_H; y++) {
    for (let x = 0; x < SAMPLE; x++) {
      const i = (y * SAMPLE + x) * 4;
      const t = y / (SAMPLE_H - 1);
      // 背景：上亮下暗的渐变
      let v = 228 - t * 96;
      // 一个亮的面（脸）
      const fx = (x - 96) / 44;
      const fy = (y - 62) / 52;
      const fd = fx * fx + fy * fy;
      if (fd < 1) v = 206 - fd * 34;
      // 一个暗的块（头发/衣服）
      if (x > 130 && x < 214 && y > 74 && y < 150) v = 52;
      // 一条中灰的带（让排线看得清）
      if (y > 108 && y < 126) v = 128;
      d[i] = v;
      d[i + 1] = v;
      d[i + 2] = v;
      d[i + 3] = 255;
    }
  }
  if (isIdentity(o)) {
    // 空态也要看得出「刻出来是什么样」，给一档演示再压暗
    woodcut(d, SAMPLE, SAMPLE_H, { ink: 62, hatch: 52, grain: 55, bleed: 34, seed: 7 });
    for (let i = 0; i < d.length; i += 4) {
      d[i] *= 0.66;
      d[i + 1] *= 0.66;
      d[i + 2] *= 0.66;
    }
  } else {
    woodcut(d, SAMPLE, SAMPLE_H, o);
  }
  ctx.putImageData(img, 0, 0);
}

export function woodcutPanel(ws) {
  return {
    title: "木刻版画",
    desc: "把照片刻成一版木板印：中间调是排线、暗部是实块、木纹从墨里挖白、边上晕出毛茬。出来只有两种颜色。",
    build() {
      let wc = { ...ws.woodcut };
      let fmt = "png";
      let quality = 0.92;

      const sample = el("canvas.px-pic");
      sample.width = SAMPLE;
      sample.height = SAMPLE_H;

      const ink = slider({
        min: 0,
        max: 100,
        step: 1,
        value: wc.ink,
        format: (v) => (v === 0 ? "不刻" : `${v}%`),
        onInput: (v) => {
          wc.ink = v;
          apply();
        },
      });

      const hatch = slider({
        min: 0,
        max: 100,
        step: 1,
        value: wc.hatch,
        format: (v) => `${v}%`,
        onInput: (v) => {
          wc.hatch = v;
          apply();
        },
      });

      const grain = slider({
        min: 0,
        max: 100,
        step: 1,
        value: wc.grain,
        format: (v) => (v === 0 ? "没有木纹" : `${v}%`),
        onInput: (v) => {
          wc.grain = v;
          apply();
        },
      });

      const bleed = slider({
        min: 0,
        max: 100,
        step: 1,
        value: wc.bleed,
        format: (v) => (v === 0 ? "边是硬的" : `${v}%`),
        onInput: (v) => {
          wc.bleed = v;
          apply();
        },
      });

      const seed = slider({
        min: 1,
        max: 99,
        step: 1,
        value: wc.seed,
        format: (v) => `第 ${v} 块`,
        onInput: (v) => {
          wc.seed = v;
          apply();
        },
      });

      const presetBox = chips(
        PRESETS.map((p) => [p.key, p.label]),
        isIdentity(ws.woodcut) ? "none" : "",
        (key) => {
          const preset = presetOf(key);
          if (!preset) return;
          Object.assign(wc, preset);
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

      const formatBox = formatSeg(["png", "jpeg", "webp"], fmt, (f) => {
        fmt = f;
        qualityField.hidden = f === "png";
      });

      const info = el("div.stats");

      const exportBtn = primaryBtn("这样导出", () => {
        if (isIdentity(wc)) {
          ws.toast("墨量是 0，跟直接导出没区别");
          return;
        }
        ws.export({ format: fmt, quality, suffix: "woodcut" });
      });

      const resetBtn = ghostBtn("不刻", () => {
        Object.assign(wc, { ink: 0 });
        syncSliders();
        ws.woodcut = { ...wc };
        apply();
      });

      function syncSliders() {
        ink.set(wc.ink);
        hatch.set(wc.hatch);
        grain.set(wc.grain);
        bleed.set(wc.bleed);
        seed.set(wc.seed);
      }

      function syncPresets() {
        const hit = PRESETS.find(
          (p) =>
            p.ink === wc.ink && p.hatch === wc.hatch && p.grain === wc.grain && p.bleed === wc.bleed && p.seed === wc.seed,
        );
        presetBox.set(hit ? hit.key : "");
      }

      function syncInfo() {
        paintSample(sample, wc);
        if (!ws.doc) {
          info.replaceChildren(statRow("尺寸", "还没有图"));
          return;
        }
        const n = normalize(wc);
        info.replaceChildren(
          statRow("状态", isIdentity(wc) ? "未改动" : `墨 ${n.ink}% · 线 ${n.hatch}%`),
          statRow("排线间距", `${(15 - 12 * (n.hatch / 100)).toFixed(1)} 像素一道`),
          statRow("交叉线从", n.ink > 0 ? "暗到六成才补第二刀" : "—"),
          statRow("颜色", "只有两色：墨与纸（中间值是晕墨的毛边）"),
          statRow("版号", `${n.seed}（换一块板，木纹与排线的摆动全变）`),
        );
      }

      function apply() {
        ws.woodcut = { ...wc };
        syncPresets();
        syncInfo();
        ws.render();
      }

      function onImage() {
        wc = { ...ws.woodcut };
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
            hint("一条中灰的横带最能说明问题：它会被排线还原成一半墨一半纸，走近看是线，退远看是灰。"),
          ),
          group(
            "预设",
            presetBox,
            hint("「重墨」刻得粗、留墨多，「细刻」线密到接近相片的灰阶，只有凑近看才发现全是线。"),
          ),
          group(
            "墨量",
            field("下墨", ink.input, ink.out),
            hint("墨量只改中间调往哪偏：纯黑永远满墨、纯白永远不沾墨。它不调「亮度」，调的是这块板吃多少墨。"),
          ),
          group(
            "刻法",
            field("排线", hatch.input, hatch.out),
            field("木纹", grain.input, grain.out),
            hint("排线越密线越细。木纹是顺着年轮刻出的细沟，从实块里挖白 —— 真木板上总有几道这样的沟。"),
          ),
          group(
            "印",
            field("晕墨", bleed.input, bleed.out),
            hint("晕墨把墨的边界糊开再按纸纤维切一刀，得到毛茬而不是灰边。开到 0 就是刀切的硬边。"),
          ),
          group(
            "随机",
            field("版号", seed.input, seed.out),
            hint("木纹的走向、排线的摆动全靠这个号算出来：同一号每次一样（预览和导出对得上），换号就是另一块板。"),
          ),
          group("输出格式", formatBox, qualityField, hint("这个效果最多两三种颜色，PNG 一般比 JPEG 还小。")),
          group("结果", info),
          group(
            "带走",
            exportBtn,
            resetBtn,
            hint("它会把整幅压成两色，细节回不来了 —— 想留一点原色，先用局部蒙版圈出主体，再只刻背景。"),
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
