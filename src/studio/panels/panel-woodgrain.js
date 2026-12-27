import { chips, field, formatSeg, ghostBtn, group, hint, primaryBtn, seg, slider, statRow } from "../controls.js";
import { el } from "../../ui/dom.js";
import { DEFAULT, KINDS, PRESETS, isIdentity, normalize, periodOf, presetOf, woodgrain } from "../../core/woodgrain.js";

const SAMPLE = 240;
const SAMPLE_H = 152;
const DEMO = { ...DEFAULT, amount: 100 };

// 小样要像一张照片：有墙、有窗、有桌上的暗物。木纹压上去之后，
// 「亮处烙得浅、暗处烙得深」这件事一眼能看出来 —— 纯色块看不出这个。
function paintSource() {
  const img = new ImageData(SAMPLE, SAMPLE_H);
  const d = img.data;
  for (let y = 0; y < SAMPLE_H; y++) {
    for (let x = 0; x < SAMPLE; x++) {
      const i = (y * SAMPLE + x) * 4;
      const u = y / (SAMPLE_H - 1);
      // 墙：上亮下暗的暖灰
      let r = 206 - u * 46;
      let g = 198 - u * 52;
      let b = 184 - u * 56;
      // 左上角一扇亮窗
      if (x > 22 && x < 92 && y > 14 && y < 70) {
        r = 246;
        g = 242;
        b = 228;
        if (x % 35 < 3 || y % 28 < 3) {
          r = 168;
          g = 162;
          b = 150;
        }
      }
      // 桌面：一条更暖的横带
      if (u > 0.68) {
        r = 150 - (u - 0.68) * 60;
        g = 120 - (u - 0.68) * 52;
        b = 92 - (u - 0.68) * 44;
      }
      // 桌上一个深色瓶子
      const dx = x - 168;
      const dy = y - 96;
      if (dx * dx / 900 + dy * dy / 1900 < 1) {
        r = 54;
        g = 62;
        b = 74;
      }
      // 瓶口
      if (x > 161 && x < 175 && y > 58 && y < 76) {
        r = 44;
        g = 50;
        b = 60;
      }
      d[i] = r;
      d[i + 1] = g;
      d[i + 2] = b;
      d[i + 3] = 255;
    }
  }
  return img;
}

// 左半原图、右半木板，中间一道缝。
function paintSample(canvas, src, o) {
  const ctx = canvas.getContext("2d");
  if (!ctx || !src) return;
  const half = SAMPLE >> 1;
  const out = new ImageData(new Uint8ClampedArray(src.data), SAMPLE, SAMPLE_H);
  woodgrain(out.data, SAMPLE, SAMPLE_H, o);
  const img = new ImageData(new Uint8ClampedArray(src.data), SAMPLE, SAMPLE_H);
  for (let y = 0; y < SAMPLE_H; y++) {
    for (let x = half; x < SAMPLE; x++) {
      const i = (y * SAMPLE + x) * 4;
      img.data[i] = out.data[i];
      img.data[i + 1] = out.data[i + 1];
      img.data[i + 2] = out.data[i + 2];
    }
    const j = (y * SAMPLE + half) * 4;
    img.data[j] = 96;
    img.data[j + 1] = 90;
    img.data[j + 2] = 82;
  }
  ctx.putImageData(img, 0, 0);
}

export function woodgrainPanel(ws) {
  return {
    title: "木纹",
    desc: "把画面压成一块木板：年轮当底子、画面当烙上去的深浅，木种、年轮密度、棕眼和木面起伏都能调。",
    build() {
      let wg = { ...ws.woodgrain };
      let fmt = "png";
      let quality = 0.92;
      const source = paintSource();

      const sample = el("canvas.px-pic");
      sample.width = SAMPLE;
      sample.height = SAMPLE_H;

      const kindBox = seg(KINDS, wg.kind, (k) => {
        wg.kind = k;
        apply();
      });

      const amount = slider({
        min: 0,
        max: 100,
        step: 1,
        value: wg.amount,
        format: (v) => (v === 0 ? "不动" : `${v}%`),
        onInput: (v) => {
          wg.amount = v;
          apply();
        },
      });

      const ring = slider({
        min: 0,
        max: 100,
        step: 1,
        value: wg.ring,
        format: (v) => (v === 0 ? "大圈" : v === 100 ? "密圈" : `${v}%`),
        onInput: (v) => {
          wg.ring = v;
          apply();
        },
      });

      const warp = slider({
        min: 0,
        max: 100,
        step: 1,
        value: wg.warp,
        format: (v) => (v === 0 ? "直纹" : `${v}%`),
        onInput: (v) => {
          wg.warp = v;
          apply();
        },
      });

      const pore = slider({
        min: 0,
        max: 100,
        step: 1,
        value: wg.pore,
        format: (v) => (v === 0 ? "没有" : `${v}%`),
        onInput: (v) => {
          wg.pore = v;
          apply();
        },
      });

      const relief = slider({
        min: 0,
        max: 100,
        step: 1,
        value: wg.relief,
        format: (v) => (v === 0 ? "平" : `${v}%`),
        onInput: (v) => {
          wg.relief = v;
          apply();
        },
      });

      const seed = slider({
        min: 1,
        max: 99,
        step: 1,
        value: wg.seed,
        format: (v) => `第 ${v} 块`,
        onInput: (v) => {
          wg.seed = v;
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
        },
      });

      const qualityField = field("质量", qualitySlider.input, qualitySlider.out);

      const formatBox = formatSeg(["png", "jpeg", "webp"], fmt, (f) => {
        fmt = f;
        qualityField.hidden = f === "png";
      });
      qualityField.hidden = true;

      const presetBox = chips(
        PRESETS.map((p) => [p.key, p.label]),
        "",
        (key) => {
          wg = { ...wg, ...presetOf(key) };
          syncSliders();
          ws.toast(`换成了「${PRESETS.find((p) => p.key === key).label}」`);
          apply();
        },
      );

      const info = el("div.stats");

      const exportBtn = primaryBtn("压成木板并导出", () => {
        if (isIdentity(wg)) {
          ws.toast("强度是 0，一点木纹都没压上，跟直接导出没区别");
          return;
        }
        ws.export({ format: fmt, quality, suffix: "woodgrain" });
      });

      const resetBtn = ghostBtn("换回原图", () => {
        wg = { ...DEFAULT };
        syncSliders();
        ws.woodgrain = { ...wg };
        apply();
      });

      function syncSliders() {
        kindBox.set(wg.kind);
        amount.set(wg.amount);
        ring.set(wg.ring);
        warp.set(wg.warp);
        pore.set(wg.pore);
        relief.set(wg.relief);
        seed.set(wg.seed);
      }

      function syncInfo() {
        paintSample(sample, source, isIdentity(wg) ? DEMO : normalize(wg));
        const n = normalize(wg);
        if (!ws.doc) {
          info.replaceChildren(statRow("输出尺寸", "还没有图"));
          return;
        }
        const w = ws.doc.width;
        const h = ws.doc.height;
        const kind = KINDS.find((k) => k[0] === n.kind);
        const period = periodOf(n.ring, w, h);
        const rings = Math.max(1, Math.round(Math.min(w, h) / period));
        info.replaceChildren(
          statRow("状态", isIdentity(wg) ? "未改动" : `强度 ${n.amount}%`),
          statRow("木种", kind ? kind[1] : n.kind),
          statRow("一圈宽", `约 ${Math.round(period)} 像素`),
          statRow("短边年轮", `约 ${rings} 圈`),
          statRow("棕眼", n.pore === 0 ? "没有（只有年轮）" : `${n.pore}%`),
          statRow("木面起伏", n.relief === 0 ? "平（只有颜色）" : `${n.relief}%`),
          statRow("纹理号", `第 ${n.seed} 块`),
          statRow("输出尺寸", `${w} × ${h}`),
        );
      }

      function apply() {
        ws.woodgrain = { ...wg };
        syncInfo();
        ws.render();
      }

      function onImage() {
        wg = { ...ws.woodgrain };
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
            hint("左半原图、右半木板：亮窗和暗瓶最能看出「亮处烙得浅、暗处烙得深」，瓶口那道细边能看出木纹是压上去的一层，不是把画面替换掉。"),
          ),
          group(
            "木种",
            kindBox,
            hint("橡木暖黄、松木浅白、胡桃深褐、黑檀近黑。四档都按晚材程度走同一个梯度：早材浅、晚材深。"),
          ),
          group(
            "年轮",
            field("强度", amount.input, amount.out),
            field("年轮密度", ring.input, ring.out),
            field("弯曲", warp.input, warp.out),
            hint("年轮是同心环：同一个半径上一定是同一圈。密度越大圈越窄；弯曲把环推歪，直纹时板子是弦切的、纹路几乎笔直。"),
          ),
          group(
            "表面",
            field("棕眼", pore.input, pore.out),
            field("起伏", relief.input, relief.out),
            hint("棕眼是顺着纹理拉长的细沟，不是等方噪点 —— 拉满像砂纸就是没做对。起伏按晚材的相位当高度场打明暗，拉到 0 就只剩一层平色。"),
          ),
          group(
            "随机",
            field("纹理号", seed.input, seed.out),
            presetBox,
            hint("环心和扰动都由这个号算出来：同一号预览和导出对得上，换号就是另一块板子。"),
          ),
          group("输出格式", formatBox, qualityField, hint("棕眼很细，JPEG 会把它糊成一片；要留沟壑就选 PNG。")),
          group("结果", info),
          group(
            "带走",
            exportBtn,
            resetBtn,
            hint("它排在锈蚀之后、锐化之前：木纹换的是「这块料是什么表面」，面定下来才谈得上锐化；提前锐化会把棕眼描成硬边。"),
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
