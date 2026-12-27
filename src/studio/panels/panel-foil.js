import { chips, field, formatSeg, ghostBtn, group, hint, primaryBtn, slider, statRow } from "../controls.js";
import { el } from "../../ui/dom.js";
import { DEFAULT, METALS, foil, isIdentity, normalize, presetOf } from "../../core/foil.js";

const SAMPLE = 236;
const SAMPLE_H = 150;
const DEMO = { ...DEFAULT, amount: 100 };

// 小样要有大块亮面、大块暗面和一条硬边：烫金是按亮度查表，一片灰的图上
// 只能看见一个颜色；必须让暗部、中间调、镜面高光三段同时出现，才看得出
// 「暗部沉成青铜、亮部冲到近白」这条色阶。
function paintSource() {
  const img = new ImageData(SAMPLE, SAMPLE_H);
  const d = img.data;
  for (let y = 0; y < SAMPLE_H; y++) {
    for (let x = 0; x < SAMPLE; x++) {
      const i = (y * SAMPLE + x) * 4;
      const t = y / (SAMPLE_H - 1);
      let r = 26 + t * 40;
      let g = 28 + t * 44;
      let b = 36 + t * 50;
      // 中间一块亮面（会落到镜面高光那一段）
      if (y > 40 && y < 104 && x > 46 && x < 150) {
        r = 226;
        g = 224;
        b = 214;
      }
      // 右下角一个中间调圆盘
      const cx = (x - 176) / 34;
      const cy = (y - 104) / 34;
      if (cx * cx + cy * cy < 1) {
        r = 138;
        g = 136;
        b = 130;
      }
      // 左上角一个很暗的块
      if (x < 40 && y < 34) {
        r = 14;
        g = 14;
        b = 16;
      }
      d[i] = r;
      d[i + 1] = g;
      d[i + 2] = b;
      d[i + 3] = 255;
    }
  }
  return img;
}

// 左半原图、右半烫完，中间一条白线：一眼看得出暗部变青铜、亮面变镜面。
function paintSample(canvas, src, o) {
  const ctx = canvas.getContext("2d");
  if (!ctx || !src) return;
  const half = SAMPLE >> 1;
  const out = new ImageData(new Uint8ClampedArray(src.data), SAMPLE, SAMPLE_H);
  foil(out.data, SAMPLE, SAMPLE_H, o);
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

export function foilPanel(ws) {
  return {
    title: "烫金",
    desc: "把画面换成一层金属膜：亮度查表定颜色，暗部沉成青铜、亮部冲到镜面，表面再压一道方向性的反光带和拉丝。",
    build() {
      let fl = { ...ws.foil };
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
        value: fl.amount,
        format: (v) => (v === 0 ? "不动" : `${v}%`),
        onInput: (v) => {
          fl.amount = v;
          apply();
        },
      });

      const sheen = slider({
        min: 0,
        max: 100,
        step: 1,
        value: fl.sheen,
        format: (v) => (v === 0 ? "无反光" : `${v}%`),
        onInput: (v) => {
          fl.sheen = v;
          apply();
        },
      });

      const angle = slider({
        min: 0,
        max: 359,
        step: 1,
        value: fl.angle,
        format: (v) => `${v}°`,
        onInput: (v) => {
          fl.angle = v;
          apply();
        },
      });

      const brush = slider({
        min: 0,
        max: 100,
        step: 1,
        value: fl.brush,
        format: (v) => (v === 0 ? "光面" : `拉丝 ${v}%`),
        onInput: (v) => {
          fl.brush = v;
          apply();
        },
      });

      const detail = slider({
        min: 0,
        max: 100,
        step: 1,
        value: fl.detail,
        format: (v) => (v === 0 ? "纯色块" : `${v}%`),
        onInput: (v) => {
          fl.detail = v;
          apply();
        },
      });

      const seed = slider({
        min: 1,
        max: 99,
        step: 1,
        value: fl.seed,
        format: (v) => `第 ${v} 张`,
        onInput: (v) => {
          fl.seed = v;
          apply();
        },
      });

      const metalBox = chips(
        METALS.map((m) => [m.key, m.label]),
        fl.metal,
        (key) => {
          fl.metal = key;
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
        if (isIdentity(fl)) {
          ws.toast("强度是 0，一点箔都没压，跟直接导出没区别");
          return;
        }
        ws.export({ format: fmt, quality, suffix: "foil" });
      });

      const resetBtn = ghostBtn("不上箔", () => {
        fl = { ...presetOf("none") ?? { ...DEFAULT } };
        syncSliders();
        ws.foil = { ...fl };
        apply();
      });

      function syncSliders() {
        amount.set(fl.amount);
        sheen.set(fl.sheen);
        angle.set(fl.angle);
        brush.set(fl.brush);
        detail.set(fl.detail);
        seed.set(fl.seed);
        metalBox.set(fl.metal);
      }

      function syncInfo() {
        paintSample(sample, source, isIdentity(fl) ? DEMO : normalize(fl));
        const n = normalize(fl);
        const name = METALS.find((m) => m.key === n.metal);
        if (!ws.doc) {
          info.replaceChildren(statRow("输出尺寸", "还没有图"));
          return;
        }
        info.replaceChildren(
          statRow("状态", isIdentity(fl) ? "未改动" : `压箔 ${n.amount}%`),
          statRow("箔色", name ? name.label : n.metal),
          statRow("反光带", n.sheen === 0 ? "关掉了" : `沿 ${n.angle}° 一道`),
          statRow("表面", n.brush === 0 ? "光面" : `拉丝 ${n.brush}%`),
          statRow("细节", n.detail === 0 ? "纯色块，没有起伏" : `保留 ${n.detail}%`),
          statRow("输出尺寸", `${ws.doc.width} × ${ws.doc.height}`),
        );
      }

      function apply() {
        ws.foil = { ...fl };
        syncInfo();
        ws.render();
      }

      function onImage() {
        fl = { ...ws.foil };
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
            hint("左半原图、右半烫完：看暗部沉成青铜、亮面冲到镜面白，而中间那道亮带是位置决定的，跟画面内容无关。"),
          ),
          group(
            "箔色",
            metalBox,
            hint("五种箔是五条独立的色阶，不是「原色乘一个黄」：白银是冷灰走到底，黑金最暗那端几乎全黑。"),
          ),
          group(
            "压多少",
            field("强度", amount.input, amount.out),
            hint("强度是和原图混合，不是替换：拉到中间能同时看见照片和金属两层。"),
          ),
          group(
            "反光",
            field("反光带", sheen.input, sheen.out),
            field("角度", angle.input, angle.out),
            hint("反光带是平面上的环境反射，只跟位置和角度有关 —— 转角度时整条亮带会横着扫过画面。"),
          ),
          group(
            "表面",
            field("拉丝", brush.input, brush.out),
            hint("拉丝是一维噪声，顺着反光带的方向拉长；关掉就是镜面。"),
            field("细节", detail.input, detail.out),
            hint("细节是把原图的高通加回金属上：拉到 0 就是一块纯色金属板，什么都不剩。"),
          ),
          group(
            "随机",
            field("箔号", seed.input, seed.out),
            hint("拉丝的纹理全靠这个号算出来：同一号每次一样（预览和导出对得上），换号就是另一张箔。"),
          ),
          group("输出格式", formatBox, qualityField, hint("金属有大片平滑渐变，JPEG 拉太狠会出现色带；想保险就选 PNG。")),
          group("结果", info),
          group(
            "带走",
            exportBtn,
            resetBtn,
            hint("它是印后工序，会把整幅的颜色换掉 —— 想留住主体，先用局部蒙版圈出来再只烫背景。"),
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
