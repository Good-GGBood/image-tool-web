import { chips, field, formatSeg, ghostBtn, group, hint, primaryBtn, slider, statRow } from "../controls.js";
import { el } from "../../ui/dom.js";
import { PRESETS, isIdentity, itersFor, normalize, presetOf, watercolor } from "../../core/watercolor.js";

const SAMPLE = 236;
const SAMPLE_H = 150;

// 小样要有大块的颜色和清楚的边界：水彩洗的就是"色块怎么并、边界怎么积色"，
// 一片细节繁密的噪点洗出来只是一团灰，看不出这个效果在干什么。
function paintSample(canvas, o) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const img = ctx.createImageData(SAMPLE, SAMPLE_H);
  const d = img.data;
  for (let y = 0; y < SAMPLE_H; y++) {
    for (let x = 0; x < SAMPLE; x++) {
      const i = (y * SAMPLE + x) * 4;
      const t = y / (SAMPLE_H - 1);
      // 天空：上深下浅的蓝
      let r = 96 + t * 70;
      let g = 146 + t * 60;
      let b = 198 + t * 40;
      // 一片地：暖黄绿
      if (y > 96) {
        const k = (y - 96) / (SAMPLE_H - 96);
        r = 196 - k * 40;
        g = 186 - k * 46;
        b = 96 - k * 30;
      }
      // 一轮太阳（亮块）
      const sx = (x - 168) / 26;
      const sy = (y - 44) / 26;
      if (sx * sx + sy * sy < 1) {
        r = 250;
        g = 232;
        b = 168;
      }
      // 一棵树（暗块，边界要清楚）
      const tx = (x - 74) / 20;
      const ty = (y - 92) / 30;
      if (tx * tx + ty * ty < 1) {
        r = 58;
        g = 92;
        b = 64;
      }
      // 一条中灰的路（让积色看得出压在哪）
      if (x > 118 && x < 146 && y > 96) {
        r = 150;
        g = 146;
        b = 138;
      }
      d[i] = r;
      d[i + 1] = g;
      d[i + 2] = b;
      d[i + 3] = 255;
    }
  }
  if (isIdentity(o)) {
    // 空态也要看得出「洗出来是什么样」，给一档演示再压暗
    watercolor(d, SAMPLE, SAMPLE_H, { spread: 62, edge: 58, grain: 44, seed: 7 });
    for (let i = 0; i < d.length; i += 4) {
      d[i] *= 0.7;
      d[i + 1] *= 0.7;
      d[i + 2] *= 0.7;
    }
  } else {
    watercolor(d, SAMPLE, SAMPLE_H, o);
  }
  ctx.putImageData(img, 0, 0);
}

export function watercolorPanel(ws) {
  return {
    title: "水彩",
    desc: "把照片洗成一片一片的色块：颜色顺着水走、在分界处停下并积一圈深色，纸纹从薄的地方透出来。",
    build() {
      let wc = { ...ws.watercolor };
      let fmt = "jpeg";
      let quality = 0.92;

      const sample = el("canvas.px-pic");
      sample.width = SAMPLE;
      sample.height = SAMPLE_H;

      const spread = slider({
        min: 0,
        max: 100,
        step: 1,
        value: wc.spread,
        format: (v) => (v === 0 ? "不洗" : `${v}%`),
        onInput: (v) => {
          wc.spread = v;
          apply();
        },
      });

      const edge = slider({
        min: 0,
        max: 100,
        step: 1,
        value: wc.edge,
        format: (v) => (v === 0 ? "不积色" : `${v}%`),
        onInput: (v) => {
          wc.edge = v;
          apply();
        },
      });

      const grain = slider({
        min: 0,
        max: 100,
        step: 1,
        value: wc.grain,
        format: (v) => (v === 0 ? "没有纸纹" : `${v}%`),
        onInput: (v) => {
          wc.grain = v;
          apply();
        },
      });

      const seed = slider({
        min: 1,
        max: 99,
        step: 1,
        value: wc.seed,
        format: (v) => `第 ${v} 张`,
        onInput: (v) => {
          wc.seed = v;
          apply();
        },
      });

      const presetBox = chips(
        PRESETS.map((p) => [p.key, p.label]),
        isIdentity(ws.watercolor) ? "none" : "",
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

      const formatBox = formatSeg(["jpeg", "png", "webp"], fmt, (f) => {
        fmt = f;
        qualityField.hidden = f === "png";
      });

      const info = el("div.stats");

      const exportBtn = primaryBtn("这样导出", () => {
        if (isIdentity(wc)) {
          ws.toast("洗开是 0，跟直接导出没区别");
          return;
        }
        ws.export({ format: fmt, quality, suffix: "watercolor" });
      });

      const resetBtn = ghostBtn("不洗", () => {
        Object.assign(wc, { spread: 0 });
        syncSliders();
        ws.watercolor = { ...wc };
        apply();
      });

      function syncSliders() {
        spread.set(wc.spread);
        edge.set(wc.edge);
        grain.set(wc.grain);
        seed.set(wc.seed);
      }

      function syncPresets() {
        const hit = PRESETS.find(
          (p) => p.spread === wc.spread && p.edge === wc.edge && p.grain === wc.grain && p.seed === wc.seed,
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
          statRow("状态", isIdentity(wc) ? "未改动" : `洗开 ${n.spread}% · 积色 ${n.edge}%`),
          statRow("洗几轮", isIdentity(wc) ? "—" : `${itersFor(n.spread)} 轮扩散`),
          statRow("洗的尺寸", isIdentity(wc) ? "—" : "短边先缩到 220，洗开再放大"),
          statRow("纸纹", n.grain > 0 ? `第 ${n.seed} 张纸，亮处更明显` : "没有纸纹"),
        );
      }

      function apply() {
        ws.watercolor = { ...wc };
        syncPresets();
        syncInfo();
        ws.render();
      }

      function onImage() {
        wc = { ...ws.watercolor };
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
          group("小样", sample, hint("一大块天、一块地、一个暗的树、一条灰的路：水彩洗完之后，天色会并成两三层，树和天的交界会积一条深边。")),
          group(
            "预设",
            presetBox,
            hint("「湿画」把颜色并得最狠、边界最淡；「粗纸」几乎不并色，只在纸上留满纹理。"),
          ),
          group(
            "洗开",
            field("洗开程度", spread.input, spread.out),
            hint("洗开只改「多大的色块」，不等于模糊：模糊会把边界抹成一层均匀过渡，水彩是颜色成块并起来，边界还在，只是变缓。"),
          ),
          group(
            "积色",
            field("边界积色", edge.input, edge.out),
            hint("水退的时候把颜料带到边界上，那一线因此最深 —— 这是水彩最像水彩的一处。开到 0 就只剩并色。"),
          ),
          group(
            "纸",
            field("纸纹", grain.input, grain.out),
            hint("颜料沉在纸的凹处：洗得越淡（越亮）纸纹越明显，重色块里几乎看不见。"),
          ),
          group(
            "随机",
            field("纸号", seed.input, seed.out),
            hint("纸纹的纹理全靠这个号算出来：同一号每次一样（预览和导出对得上），换号就是另一张纸。"),
          ),
          group("输出格式", formatBox, qualityField, hint("水彩是大块的颜色，JPEG 压得动；想留纸纹细节就选 PNG。")),
          group("结果", info),
          group(
            "带走",
            exportBtn,
            resetBtn,
            hint("它会把细节洗掉、再也回不来 —— 想留住主体，先用局部蒙版圈出主体再只洗背景。"),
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
