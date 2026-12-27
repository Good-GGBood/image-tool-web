import { chips, field, formatSeg, ghostBtn, group, hint, primaryBtn, seg, slider, statRow } from "../controls.js";
import { el } from "../../ui/dom.js";
import { DEFAULT, KINDS, PRESETS, cellOf, isIdentity, normalize, presetOf, rust } from "../../core/rust.js";

const SAMPLE = 240;
const SAMPLE_H = 152;
const DEMO = { ...DEFAULT, amount: 100 };

// 小样要有一块平整的金属面、几条划痕、一个边角：
// 锈是从结构边缘（划痕、转角、孔洞）起头的，平整的地方起得晚；
// 划痕本身够亮够细，锈一盖上去立刻能看出「锈爬边缘」还是「整幅蒙一层」。
function paintSource() {
  const img = new ImageData(SAMPLE, SAMPLE_H);
  const d = img.data;
  for (let y = 0; y < SAMPLE_H; y++) {
    for (let x = 0; x < SAMPLE; x++) {
      const i = (y * SAMPLE + x) * 4;
      const t = x / (SAMPLE - 1);
      const u = y / (SAMPLE_H - 1);
      // 拉丝钢板：横向细纹 + 一道高光带
      const brush = ((y * 37 + x * 3) % 11) - 5;
      let r = 124 + brush + t * 26;
      let g = 128 + brush + t * 24;
      let b = 134 + brush + t * 22;
      if (u > 0.28 && u < 0.42) {
        r += 46;
        g += 46;
        b += 44;
      }
      // 右下角一块压暗的转角（锈容易从这里起）
      if (x > 176 && y > 108) {
        r -= 44;
        g -= 44;
        b -= 42;
      }
      // 三条横向划痕
      if (y % 46 < 2 && x > 24 && x < 210) {
        r = 216;
        g = 218;
        b = 222;
      }
      // 一个螺栓孔
      const dx = x - 62;
      const dy = y - 118;
      if (dx * dx + dy * dy < 100) {
        r = 58;
        g = 60;
        b = 66;
      }
      d[i] = r;
      d[i + 1] = g;
      d[i + 2] = b;
      d[i + 3] = 255;
    }
  }
  return img;
}

// 左半原图、右半长锈，中间一条金属缝：锈的斑块大小、沿边缘堆积的厚薄，一眼看清。
function paintSample(canvas, src, o) {
  const ctx = canvas.getContext("2d");
  if (!ctx || !src) return;
  const half = SAMPLE >> 1;
  const out = new ImageData(new Uint8ClampedArray(src.data), SAMPLE, SAMPLE_H);
  rust(out.data, SAMPLE, SAMPLE_H, o);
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
    img.data[j + 1] = 98;
    img.data[j + 2] = 104;
  }
  ctx.putImageData(img, 0, 0);
}

export function rustPanel(ws) {
  return {
    title: "锈蚀",
    desc: "让金属表面从划痕、转角、孔洞这些结构边缘开始起锈，按锈的厚薄给出铁锈、铜绿或黑锈的颜色梯度。",
    build() {
      let rs = { ...ws.rust };
      let fmt = "png";
      let quality = 0.92;
      const source = paintSource();

      const sample = el("canvas.px-pic");
      sample.width = SAMPLE;
      sample.height = SAMPLE_H;

      const kindBox = seg(KINDS, rs.kind, (k) => {
        rs.kind = k;
        apply();
      });

      const amount = slider({
        min: 0,
        max: 100,
        step: 1,
        value: rs.amount,
        format: (v) => (v === 0 ? "不动" : `${v}%`),
        onInput: (v) => {
          rs.amount = v;
          apply();
        },
      });

      const scale = slider({
        min: 4,
        max: 100,
        step: 1,
        value: rs.scale,
        format: (v) => `${v}%`,
        onInput: (v) => {
          rs.scale = v;
          apply();
        },
      });

      const edge = slider({
        min: 0,
        max: 100,
        step: 1,
        value: rs.edge,
        format: (v) => (v === 0 ? "不看结构" : `${v}%`),
        onInput: (v) => {
          rs.edge = v;
          apply();
        },
      });

      const crust = slider({
        min: 0,
        max: 100,
        step: 1,
        value: rs.crust,
        format: (v) => (v === 0 ? "平" : `${v}%`),
        onInput: (v) => {
          rs.crust = v;
          apply();
        },
      });

      const seed = slider({
        min: 1,
        max: 99,
        step: 1,
        value: rs.seed,
        format: (v) => `第 ${v} 张`,
        onInput: (v) => {
          rs.seed = v;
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

      const presetBox = chips(
        PRESETS.map((p) => [p.key, p.label]),
        "",
        (key) => {
          rs = { ...rs, ...presetOf(key) };
          syncSliders();
          ws.toast(`换成了「${PRESETS.find((p) => p.key === key).label}」`);
          apply();
        },
      );

      const info = el("div.stats");

      const exportBtn = primaryBtn("长锈并导出", () => {
        if (isIdentity(rs)) {
          ws.toast("强度是 0，一点锈都没长，跟直接导出没区别");
          return;
        }
        ws.export({ format: fmt, quality, suffix: "rust" });
      });

      const resetBtn = ghostBtn("擦回金属", () => {
        rs = { ...DEFAULT };
        syncSliders();
        ws.rust = { ...rs };
        apply();
      });

      function syncSliders() {
        kindBox.set(rs.kind);
        amount.set(rs.amount);
        scale.set(rs.scale);
        edge.set(rs.edge);
        crust.set(rs.crust);
        seed.set(rs.seed);
      }

      function syncInfo() {
        paintSample(sample, source, isIdentity(rs) ? DEMO : normalize(rs));
        const n = normalize(rs);
        if (!ws.doc) {
          info.replaceChildren(statRow("输出尺寸", "还没有图"));
          return;
        }
        const w = ws.doc.width;
        const h = ws.doc.height;
        const kind = KINDS.find((k) => k[0] === n.kind);
        info.replaceChildren(
          statRow("状态", isIdentity(rs) ? "未改动" : `强度 ${n.amount}%`),
          statRow("锈种", kind ? kind[1] : n.kind),
          statRow("斑块", `约 ${Math.round(cellOf(n.scale, w, h))} 像素一块`),
          statRow("沿边起锈", n.edge === 0 ? "不看结构（整幅均匀）" : `${n.edge}%`),
          statRow("锈壳", n.crust === 0 ? "平（只有颜色）" : `起伏 ${n.crust}%`),
          statRow("纹理号", `第 ${n.seed} 张`),
          statRow("输出尺寸", `${w} × ${h}`),
        );
      }

      function apply() {
        ws.rust = { ...rs };
        syncInfo();
        ws.render();
      }

      function onImage() {
        rs = { ...ws.rust };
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
            hint("左半原图、右半长锈：三条划痕和一个螺栓孔最能看出锈是从结构边缘起头的，高光带能看出锈盖上去之后金属还留多少反光。"),
          ),
          group(
            "锈种",
            kindBox,
            hint("铁锈是橙红、铜绿是青绿、黑锈是冷灰。三种都按锈的厚薄走同一个梯度：薄的地方偏原色、厚的地方偏暗。"),
          ),
          group(
            "长在哪",
            field("强度", amount.input, amount.out),
            field("斑块大小", scale.input, scale.out),
            field("沿边起锈", edge.input, edge.out),
            hint("锈不是均匀蒙一层，是先在一块块斑里长出来、再从划痕和转角往外爬。沿边起锈拉到 0 就只按斑块随机，不看画面结构。"),
          ),
          group(
            "锈壳",
            field("起伏", crust.input, crust.out),
            hint("锈堆厚了表面是坑坑洼洼的，按锈量的梯度算明暗：凸起来的地方亮、凹下去的地方暗。拉到 0 就只剩一层平色。"),
          ),
          group(
            "随机",
            field("纹理号", seed.input, seed.out),
            presetBox,
            hint("斑块位置由这个号算出来：同一号预览和导出对得上，换号就是另一块锈。"),
          ),
          group("输出格式", formatBox, qualityField, hint("锈壳的颗粒很细，JPEG 会把它糊成一片橙；要留颗粒就选 PNG。")),
          group("结果", info),
          group(
            "带走",
            exportBtn,
            resetBtn,
            hint("它排在彩绘玻璃之后、锐化之前：锈属于材料表面，面定下来之后才长上去；锐化会把锈壳颗粒拉出硬边，那就不像锈了。"),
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
