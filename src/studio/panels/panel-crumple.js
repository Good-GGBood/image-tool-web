import { chips, field, formatSeg, ghostBtn, group, hint, primaryBtn, slider, statRow } from "../controls.js";
import { el } from "../../ui/dom.js";
import { DEFAULT, foldCellOf, isIdentity, normalize, crumple } from "../../core/crumple.js";

const SAMPLE = 236;
const SAMPLE_H = 150;
const DEMO = { ...DEFAULT, amount: 100 };

// 小样要有一块「平涂的大面」、一条「渐变」和一列「细碎图案」：
// 揉纸的明暗只由折痕决定，跟画面画的是什么完全无关 —— 一片纯色最能看出折面朝向，
// 渐变能看出折痕不会把渐变方向带歪，细碎图案能看出折痕压在细节上而不是替换细节。
function paintSource() {
  const img = new ImageData(SAMPLE, SAMPLE_H);
  const d = img.data;
  for (let y = 0; y < SAMPLE_H; y++) {
    for (let x = 0; x < SAMPLE; x++) {
      const i = (y * SAMPLE + x) * 4;
      const t = y / (SAMPLE_H - 1);
      let r = 150 + t * 60;
      let g = 148 + t * 58;
      let b = 140 + t * 56;
      // 左下大块平涂（看清折面朝向）
      if (x < 96 && y > 74) {
        r = 128;
        g = 126;
        b = 120;
      }
      // 右上一列细碎斜纹（看清折痕压在细节上）
      if (x > 150 && y < 70 && (x + y) % 12 < 5) {
        r = 60;
        g = 58;
        b = 56;
      }
      // 中部一条亮带
      if (x > 100 && x < 142 && y > 20 && y < 130) {
        r = 236;
        g = 232;
        b = 222;
      }
      d[i] = r;
      d[i + 1] = g;
      d[i + 2] = b;
      d[i + 3] = 255;
    }
  }
  return img;
}

// 左半原图、右半揉过，中间一条深线：折痕是什么形状、明暗怎么来的，一眼看清。
function paintSample(canvas, src, o) {
  const ctx = canvas.getContext("2d");
  if (!ctx || !src) return;
  const half = SAMPLE >> 1;
  const out = new ImageData(new Uint8ClampedArray(src.data), SAMPLE, SAMPLE_H);
  crumple(out.data, SAMPLE, SAMPLE_H, o);
  const img = new ImageData(new Uint8ClampedArray(src.data), SAMPLE, SAMPLE_H);
  for (let y = 0; y < SAMPLE_H; y++) {
    for (let x = half; x < SAMPLE; x++) {
      const i = (y * SAMPLE + x) * 4;
      img.data[i] = out.data[i];
      img.data[i + 1] = out.data[i + 1];
      img.data[i + 2] = out.data[i + 2];
    }
    const j = (y * SAMPLE + half) * 4;
    img.data[j] = 40;
    img.data[j + 1] = 36;
    img.data[j + 2] = 32;
  }
  ctx.putImageData(img, 0, 0);
}

export function crumplePanel(ws) {
  return {
    title: "揉纸",
    desc: "把画面当成印在一张揉过又摊平的纸上：折痕有方向、有面、有先后，光从侧面打过来就留下亮面与暗面 —— 折痕跟画面画的是什么无关。",
    build() {
      let cp = { ...ws.crumple };
      let fmt = "png";
      let quality = 0.92;
      const source = paintSource();

      const sample = el("canvas.px-pic");
      sample.width = SAMPLE;
      sample.height = SAMPLE_H;

      const amount = slider({
        min: 0,
        max: 100,
        step: 1,
        value: cp.amount,
        format: (v) => (v === 0 ? "不动" : `${v}%`),
        onInput: (v) => {
          cp.amount = v;
          apply();
        },
      });

      const scale = slider({
        min: 4,
        max: 100,
        step: 1,
        value: cp.scale,
        format: (v) => (v < 26 ? "大褶" : v > 70 ? "细褶" : "中等"),
        onInput: (v) => {
          cp.scale = v;
          apply();
        },
      });

      const relief = slider({
        min: 0,
        max: 100,
        step: 1,
        value: cp.relief,
        format: (v) => (v === 0 ? "只有暗线" : `立体 ${v}%`),
        onInput: (v) => {
          cp.relief = v;
          apply();
        },
      });

      const angle = slider({
        min: 0,
        max: 179,
        step: 1,
        value: cp.angle,
        format: (v) => `${v}°`,
        onInput: (v) => {
          cp.angle = v;
          apply();
        },
      });

      const creases = slider({
        min: 0,
        max: 100,
        step: 1,
        value: cp.creases,
        format: (v) => (v === 0 ? "不压暗" : `${v}%`),
        onInput: (v) => {
          cp.creases = v;
          apply();
        },
      });

      const seed = slider({
        min: 1,
        max: 99,
        step: 1,
        value: cp.seed,
        format: (v) => `第 ${v} 张`,
        onInput: (v) => {
          cp.seed = v;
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
          syncInfo();
        },
      });

      const qualityField = field("质量", qualitySlider.input, qualitySlider.out);

      const formatBox = formatSeg(["png", "jpeg", "webp"], fmt, (f) => {
        fmt = f;
        qualityField.hidden = f === "png";
      });

      const info = el("div.stats");

      const exportBtn = primaryBtn("压平导出", () => {
        if (isIdentity(cp)) {
          ws.toast("强度是 0，纸还是平的，跟直接导出没区别");
          return;
        }
        ws.export({ format: fmt, quality, suffix: "crumple" });
      });

      const resetBtn = ghostBtn("摊平", () => {
        cp = { ...DEFAULT };
        syncSliders();
        ws.crumple = { ...cp };
        apply();
      });

      function syncSliders() {
        amount.set(cp.amount);
        scale.set(cp.scale);
        relief.set(cp.relief);
        angle.set(cp.angle);
        creases.set(cp.creases);
        seed.set(cp.seed);
      }

      function syncInfo() {
        paintSample(sample, source, isIdentity(cp) ? DEMO : normalize(cp));
        const n = normalize(cp);
        if (!ws.doc) {
          info.replaceChildren(statRow("输出尺寸", "还没有图"));
          return;
        }
        const cell = foldCellOf(n.scale, ws.doc.width, ws.doc.height);
        info.replaceChildren(
          statRow("状态", isIdentity(cp) ? "未改动" : `强度 ${n.amount}%`),
          statRow("折面", `${Math.round(cell)} 像素一格`),
          statRow("细褶", `约 ${Math.round(cell * 0.34)} 像素`),
          statRow("光照", `来自 ${n.angle}° 方向`),
          statRow("折痕暗线", n.creases === 0 ? "不压暗" : `${n.creases}%`),
          statRow("输出尺寸", `${ws.doc.width} × ${ws.doc.height}`),
        );
      }

      function apply() {
        ws.crumple = { ...cp };
        syncInfo();
        ws.render();
      }

      function onImage() {
        cp = { ...ws.crumple };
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
            hint("左半原图、右半揉过：左下那块平涂最能看清折面朝向，右上那列斜纹能看出折痕是压在细节上、不是把细节换掉。"),
          ),
          group(
            "强度",
            field("强度", amount.input, amount.out),
            hint("折痕是单独算的一层，跟画面画的是什么无关：同一组参数在任何图上都是同一套折痕，就像同一张纸。"),
          ),
          group(
            "折面",
            field("疏密", scale.input, scale.out),
            hint("往左是大褶（一张纸团两下），往右是细褶（揉得很碎）；细褶永远跟着大褶走，不是另一套独立花纹。"),
            field("立体感", relief.input, relief.out),
            hint("明暗来自折面的朝向，不是来自画面亮度：拉到 0 就只剩折痕暗线，像一张被压过但没打光的纸。"),
          ),
          group(
            "光",
            field("方向", angle.input, angle.out),
            hint("光源的方向。135° 是左上来（和浮雕、立体阴影同一套约定），跟方向成 90° 的两侧一明一暗。"),
          ),
          group(
            "折痕",
            field("暗线", creases.input, creases.out),
            hint("纸在折过的地方纤维被压断、透光更差，所以脊线本身要再压一道暗 —— 只按面朝向算的话脊线反而比两侧亮，看着像塑料。"),
          ),
          group(
            "随机",
            field("纹理号", seed.input, seed.out),
            hint("折痕与细褶的走向全靠这个号算出来：同一号预览和导出对得上，换号就是另一团褶皱。"),
          ),
          group("输出格式", formatBox, qualityField, hint("折痕是细密的高频，JPEG 会在折线两侧渗灰；要干净就选 PNG。")),
          group("结果", info),
          group(
            "带走",
            exportBtn,
            resetBtn,
            hint("它给整幅加一层凹凸 —— 想只让一部分看起来皱，先用局部蒙版圈出那块，再回到这里拉强度。"),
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
