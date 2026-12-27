import { chips, field, formatSeg, ghostBtn, group, hint, primaryBtn, slider, statRow } from "../controls.js";
import { el } from "../../ui/dom.js";
import { DEFAULT, PRESETS, isIdentity, normalize, presetOf, scraperboard } from "../../core/scraperboard.js";

const SAMPLE = 236;
const SAMPLE_H = 150;
const DEMO = { ...DEFAULT, scrape: 100 };

// 小样要有大块暗面、中间调和一块亮面：刮刻是靠「刮掉多少」还原灰阶的，
// 一片均匀灰里看不出刀痕，也看不出暗部留墨、亮部刮白这条方向。
function paintSource() {
  const img = new ImageData(SAMPLE, SAMPLE_H);
  const d = img.data;
  for (let y = 0; y < SAMPLE_H; y++) {
    for (let x = 0; x < SAMPLE; x++) {
      const i = (y * SAMPLE + x) * 4;
      const t = y / (SAMPLE_H - 1);
      let r = 22 + t * 30;
      let g = 22 + t * 30;
      let b = 24 + t * 32;
      // 中间偏左一块亮面（会被刮开成白粉）
      const cx = (x - 84) / 46;
      const cy = (y - 62) / 38;
      if (cx * cx + cy * cy < 1) {
        r = 226;
        g = 224;
        b = 214;
      }
      // 右边一道中间调的竖条（半刮半留，最看得出排线）
      if (x > 158 && x < 206) {
        r = 142;
        g = 138;
        b = 130;
      }
      // 右下角一块更暗的方块（几乎全留墨）
      if (x > 158 && y > 106) {
        r = 44;
        g = 42;
        b = 40;
      }
      d[i] = r;
      d[i + 1] = g;
      d[i + 2] = b;
      d[i + 3] = 255;
    }
  }
  return img;
}

// 左半原图、右半刮完，中间一条白线：一眼看得出暗部留住墨、亮部刮成白粉。
function paintSample(canvas, src, o) {
  const ctx = canvas.getContext("2d");
  if (!ctx || !src) return;
  const half = SAMPLE >> 1;
  const out = new ImageData(new Uint8ClampedArray(src.data), SAMPLE, SAMPLE_H);
  scraperboard(out.data, SAMPLE, SAMPLE_H, o);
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

export function scraperboardPanel(ws) {
  return {
    title: "刮刻",
    desc: "黑卡纸蒙一层白粉，用刀把亮部刮出来：暗部留住墨，亮部刮成白粉，中间调靠排线的疏密和深浅还原。",
    build() {
      let sc = { ...ws.scraperboard };
      let fmt = "jpeg";
      let quality = 0.92;
      const source = paintSource();

      const sample = el("canvas.px-pic");
      sample.width = SAMPLE;
      sample.height = SAMPLE_H;

      const scrape = slider({
        min: 0,
        max: 100,
        step: 1,
        value: sc.scrape,
        format: (v) => (v === 0 ? "不动" : `${v}%`),
        onInput: (v) => {
          sc.scrape = v;
          apply();
        },
      });

      const hatch = slider({
        min: 0,
        max: 100,
        step: 1,
        value: sc.hatch,
        format: (v) => (v < 30 ? `疏 ${v}%` : v > 75 ? `密 ${v}%` : `${v}%`),
        onInput: (v) => {
          sc.hatch = v;
          apply();
        },
      });

      const flow = slider({
        min: 0,
        max: 100,
        step: 1,
        value: sc.flow,
        format: (v) => (v === 0 ? "一刀切" : `随形 ${v}%`),
        onInput: (v) => {
          sc.flow = v;
          apply();
        },
      });

      const taper = slider({
        min: 0,
        max: 100,
        step: 1,
        value: sc.taper,
        format: (v) => (v === 0 ? "齐头" : `收尖 ${v}%`),
        onInput: (v) => {
          sc.taper = v;
          apply();
        },
      });

      const grit = slider({
        min: 0,
        max: 100,
        step: 1,
        value: sc.grit,
        format: (v) => (v === 0 ? "干净" : `粉屑 ${v}%`),
        onInput: (v) => {
          sc.grit = v;
          apply();
        },
      });

      const seed = slider({
        min: 1,
        max: 99,
        step: 1,
        value: sc.seed,
        format: (v) => `第 ${v} 张`,
        onInput: (v) => {
          sc.seed = v;
          apply();
        },
      });

      const presetBox = chips(
        PRESETS.map((p) => [p.key, p.label]),
        "classic",
        (key) => {
          sc = { ...presetOf(key) };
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
        if (isIdentity(sc)) {
          ws.toast("刮的力度是 0，整幅还是原图，跟直接导出没区别");
          return;
        }
        ws.export({ format: fmt, quality, suffix: "scraperboard" });
      });

      const resetBtn = ghostBtn("不刮", () => {
        sc = { ...presetOf("none") };
        syncSliders();
        ws.scraperboard = { ...sc };
        apply();
      });

      function syncSliders() {
        scrape.set(sc.scrape);
        hatch.set(sc.hatch);
        flow.set(sc.flow);
        taper.set(sc.taper);
        grit.set(sc.grit);
        seed.set(sc.seed);
      }

      function syncInfo() {
        paintSample(sample, source, isIdentity(sc) ? DEMO : normalize(sc));
        const n = normalize(sc);
        if (!ws.doc) {
          info.replaceChildren(statRow("输出尺寸", "还没有图"));
          return;
        }
        info.replaceChildren(
          statRow("状态", isIdentity(sc) ? "未改动" : `刮掉 ${n.scrape}%`),
          statRow("刀距", `约 ${Math.round(20 - 16 * (n.hatch / 100))} 像素一道`),
          statRow("刀向", n.flow === 0 ? "全画统一一刀切" : `随明暗走 ${n.flow}%`),
          statRow("刀锋", n.taper === 0 ? "齐头齐尾" : `两头收尖 ${n.taper}%`),
          statRow("纸面", n.grit === 0 ? "干净" : `粉屑 ${n.grit}%`),
          statRow("输出尺寸", `${ws.doc.width} × ${ws.doc.height}`),
        );
      }

      function apply() {
        ws.scraperboard = { ...sc };
        syncInfo();
        ws.render();
      }

      function onImage() {
        sc = { ...ws.scraperboard };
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
            hint("左半原图、右半刮完：暗部留住墨、亮部刮成白粉，中间调那块是最典型的「排线还原灰阶」。"),
          ),
          group(
            "预设",
            presetBox,
            hint("五个档只是参数的组合，不是不同的算法：粗刮是刀距宽、起落长、纸面脏，密刻正好相反。"),
          ),
          group(
            "刮多少",
            field("强度", scrape.input, scrape.out),
            hint("强度是拿白粉盖上去的比例，不是「亮度乘一个数」：拉到一半时黑白两层同时看得见。"),
          ),
          group(
            "刀痕",
            field("排线密度", hatch.input, hatch.out),
            hint("刀距从 20 像素收窄到 4 像素：越密刮开的地方越多，整幅就越亮 —— 灰阶就是靠排线疏密还原的。"),
            field("随形", flow.input, flow.out),
            hint("有梯度的位置，刀痕会转成跟等高线平行；一片平地上没有方向可依，就退回那个固定角。"),
          ),
          group(
            "刀锋",
            field("收尖", taper.input, taper.out),
            hint("一刀下去两头是收细的，收得越尖，覆盖越少，画面会整体偏暗一点点。"),
          ),
          group(
            "纸面",
            field("粉屑", grit.input, grit.out),
            hint("刮下来的粉落在黑卡上就是零星的亮点，再顺带把刀痕边缘啃毛。"),
          ),
          group(
            "随机",
            field("纹理号", seed.input, seed.out),
            hint("刀痕的抖动、粉屑的位置全靠这个号算出来：同一号预览和导出对得上，换号就是另一张画。"),
          ),
          group("输出格式", formatBox, qualityField, hint("刮刻是硬边黑白，JPEG 会在刀痕两侧渗出一圈灰；要干净就选 PNG。")),
          group("结果", info),
          group(
            "带走",
            exportBtn,
            resetBtn,
            hint("它会把整幅灰阶换成黑白两层 —— 想只刮主体，先用局部蒙版圈出来。"),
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
