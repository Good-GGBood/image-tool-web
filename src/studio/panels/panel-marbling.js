import { chips, field, formatSeg, ghostBtn, group, hint, primaryBtn, slider, statRow } from "../controls.js";
import { el } from "../../ui/dom.js";
import { PRESETS, isIdentity, marbling, normalize, presetOf } from "../../core/marbling.js";

const SAMPLE = 236;
const SAMPLE_H = 150;
const DEMO = { amount: 100, scale: 58, swirl: 62, bands: 7, vein: 62, seed: 13 };

// 小样要有大块明暗和一条硬边：大理石纹是把像素从别处挪过来，一片平的地方
// 挪完还是那片平的，什么都看不出来。所以这里画一半天一半地，再放一个亮块
// 和一条暗的树，让「像素挪了、色档收了、石脉压了」三件事都能看出来。
function paintSource() {
  const img = new ImageData(SAMPLE, SAMPLE_H);
  const d = img.data;
  for (let y = 0; y < SAMPLE_H; y++) {
    for (let x = 0; x < SAMPLE; x++) {
      const i = (y * SAMPLE + x) * 4;
      const t = y / (SAMPLE_H - 1);
      let r = 96 + t * 74;
      let g = 148 + t * 58;
      let b = 204 + t * 30;
      if (y > 96) {
        const k = (y - 96) / (SAMPLE_H - 96);
        r = 194 - k * 40;
        g = 180 - k * 46;
        b = 104 - k * 34;
      }
      const sx = (x - 176) / 22;
      const sy = (y - 38) / 22;
      if (sx * sx + sy * sy < 1) {
        r = 250;
        g = 240;
        b = 196;
      }
      const tx = (x - 64) / 16;
      const ty = (y - 92) / 30;
      if (tx * tx + ty * ty < 1) {
        r = 54;
        g = 82;
        b = 58;
      }
      d[i] = r;
      d[i + 1] = g;
      d[i + 2] = b;
      d[i + 3] = 255;
    }
  }
  return img;
}

// 左半原图、右半搅完，中间一条白线：一眼看得出像素被挪了、颜色被收成了几档、
// 档与档之间压了一道深色石脉。
function paintSample(canvas, src, o) {
  const ctx = canvas.getContext("2d");
  if (!ctx || !src) return;
  const half = SAMPLE >> 1;
  const out = new ImageData(new Uint8ClampedArray(src.data), SAMPLE, SAMPLE_H);
  marbling(out.data, SAMPLE, SAMPLE_H, o);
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

export function marblingPanel(ws) {
  return {
    title: "大理石纹",
    desc: "把画面搅成一层层流纹：像素从别处挪过来，颜色收进几档，档与档之间压出一道深色石脉。",
    build() {
      let mb = { ...ws.marbling };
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
        value: mb.amount,
        format: (v) => (v === 0 ? "不动" : `${v}%`),
        onInput: (v) => {
          mb.amount = v;
          apply();
        },
      });

      const scale = slider({
        min: 0,
        max: 100,
        step: 1,
        value: mb.scale,
        format: (v) => (v === 0 ? "最细" : `格宽 ${v}%`),
        onInput: (v) => {
          mb.scale = v;
          apply();
        },
      });

      const swirl = slider({
        min: 0,
        max: 100,
        step: 1,
        value: mb.swirl,
        format: (v) => (v === 0 ? "不搅" : `${v}%`),
        onInput: (v) => {
          mb.swirl = v;
          apply();
        },
      });

      const bands = slider({
        min: 3,
        max: 16,
        step: 1,
        value: mb.bands,
        format: (v) => `${v} 档`,
        onInput: (v) => {
          mb.bands = v;
          apply();
        },
      });

      const vein = slider({
        min: 0,
        max: 100,
        step: 1,
        value: mb.vein,
        format: (v) => (v === 0 ? "没石脉" : `${v}%`),
        onInput: (v) => {
          mb.vein = v;
          apply();
        },
      });

      const seed = slider({
        min: 1,
        max: 99,
        step: 1,
        value: mb.seed,
        format: (v) => `第 ${v} 张`,
        onInput: (v) => {
          mb.seed = v;
          apply();
        },
      });

      const presetBox = chips(
        PRESETS.map((p) => [p.key, p.label]),
        isIdentity(ws.marbling) ? "none" : "",
        (key) => {
          const preset = presetOf(key);
          if (!preset) return;
          Object.assign(mb, preset);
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
        if (isIdentity(mb)) {
          ws.toast("强度是 0，一点都没搅，跟直接导出没区别");
          return;
        }
        ws.export({ format: fmt, quality, suffix: "marbling" });
      });

      const resetBtn = ghostBtn("不搅", () => {
        Object.assign(mb, { amount: 0 });
        syncSliders();
        ws.marbling = { ...mb };
        apply();
      });

      function syncSliders() {
        amount.set(mb.amount);
        scale.set(mb.scale);
        swirl.set(mb.swirl);
        bands.set(mb.bands);
        vein.set(mb.vein);
        seed.set(mb.seed);
      }

      function syncPresets() {
        const hit = PRESETS.find(
          (p) =>
            p.amount === mb.amount &&
            p.scale === mb.scale &&
            p.swirl === mb.swirl &&
            p.bands === mb.bands &&
            p.vein === mb.vein &&
            p.seed === mb.seed,
        );
        presetBox.set(hit ? hit.key : "");
      }

      function syncInfo() {
        paintSample(sample, source, isIdentity(mb) ? DEMO : normalize(mb));
        if (!ws.doc) {
          info.replaceChildren(statRow("输出尺寸", "还没有图"));
          return;
        }
        const n = normalize(mb);
        info.replaceChildren(
          statRow("状态", isIdentity(mb) ? "未改动" : `搅到 ${n.amount}%`),
          statRow("格宽", n.scale <= 10 ? "最细，纹路碎" : `${n.scale}% 短边`),
          statRow("漩涡", n.swirl === 0 ? "只挪不转" : `${n.swirl}%`),
          statRow("色档", `${n.bands} 档`),
          statRow("石脉", n.vein === 0 ? "不压缝" : `压深 ${n.vein}%`),
          statRow("输出尺寸", `${ws.doc.width} × ${ws.doc.height}`),
        );
      }

      function apply() {
        ws.marbling = { ...mb };
        syncPresets();
        syncInfo();
        ws.render();
      }

      function onImage() {
        mb = { ...ws.marbling };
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
            hint("左半原图、右半搅完：看流纹的方向、颜色被收成了几档，以及档与档之间那道压深的石脉。"),
          ),
          group("预设", presetBox, hint("「轻拓」只留一点纹；「石纹」最像大理石；「浓墨」档少脉重；「流水」纹最细最长。")),
          group(
            "搅多少",
            field("强度", amount.input, amount.out),
            hint("强度是和原图混合，不是替换：拉到中间能同时看见照片和流纹两层。"),
          ),
          group(
            "纹路",
            field("格宽", scale.input, scale.out),
            field("漩涡", swirl.input, swirl.out),
            hint("格宽决定流纹有多粗；漩涡决定像素被推得有多远 —— 都是 0 就只剩色档，画面还是原来那个画面。"),
          ),
          group(
            "颜色",
            field("色档", bands.input, bands.out),
            hint("档位铺在这张图自己的亮度范围里，不是 0–255：低对比的片子不会被打成黑白几条。"),
            field("石脉", vein.input, vein.out),
            hint("石脉压的是「相邻两个像素落在不同档」的那条缝，不是按亮度阈值取的 —— 按阈值取会整片变灰。"),
          ),
          group(
            "随机",
            field("纹理号", seed.input, seed.out),
            hint("流纹全靠这个号算出来：同一号每次一样（预览和导出对得上），换号就是另一张纸。"),
          ),
          group("输出格式", formatBox, qualityField, hint("流纹边界清楚，JPEG 容易在石脉上出块；想留住那道缝就选 PNG。")),
          group("结果", info),
          group(
            "带走",
            exportBtn,
            resetBtn,
            hint("它会把主体的形状搅散、再也回不来 —— 想留住主体，先用局部蒙版圈出主体再只搅背景。"),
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
