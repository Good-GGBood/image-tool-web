import { chips, field, formatSeg, ghostBtn, group, hint, primaryBtn, slider, statRow } from "../controls.js";
import { el } from "../../ui/dom.js";
import { CRESTS, DEFAULT, isIdentity, normalize, waxSeal } from "../../core/waxseal.js";

const SAMPLE = 236;
const SAMPLE_H = 150;
const DEMO = { ...DEFAULT, seal: 100 };

// 小样要有中间调的纸、一块暗面和一条硬边：蜡的立体感全靠高度场的坡度，
// 纯色平底上看不出卷边，纯黑底上看不出蜡的颜色，所以给一张带竖纹的浅纸。
function paintSource() {
  const img = new ImageData(SAMPLE, SAMPLE_H);
  const d = img.data;
  for (let y = 0; y < SAMPLE_H; y++) {
    for (let x = 0; x < SAMPLE; x++) {
      const i = (y * SAMPLE + x) * 4;
      const t = y / (SAMPLE_H - 1);
      const band = Math.sin(x * 0.19) * 3 + Math.sin(x * 0.041 + 1.3) * 5;
      let r = 234 + band - t * 16;
      let g = 230 + band - t * 14;
      let b = 219 + band - t * 11;
      // 右下角压一块暗底，投影落在上面才看得见
      if (x > 150 && y > 92) {
        r = 96 + band;
        g = 92 + band;
        b = 88 + band;
      }
      d[i] = r;
      d[i + 1] = g;
      d[i + 2] = b;
      d[i + 3] = 255;
    }
  }
  return img;
}

// 左半原图、右半盖上蜡印：一圈卷边、中间压平、影子落在纸上。
function paintSample(canvas, src, o) {
  const ctx = canvas.getContext("2d");
  if (!ctx || !src) return;
  const half = SAMPLE >> 1;
  const out = new ImageData(new Uint8ClampedArray(src.data), SAMPLE, SAMPLE_H);
  waxSeal(out.data, SAMPLE, SAMPLE_H, o);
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
  canvas.width = SAMPLE;
  canvas.height = SAMPLE_H;
  ctx.putImageData(img, 0, 0);
}

export function waxsealPanel(ws) {
  return {
    title: "火漆印章",
    desc: "盖一块压出来的蜡：卷边、压平的印面、落在纸上的影子都是从高度场算的，不是贴一张圆形渐变。",
    build() {
      let sw = { ...ws.waxseal };
      let fmt = "jpeg";
      let quality = 0.92;
      const source = paintSource();

      const sample = el("canvas.px-pic");
      sample.width = SAMPLE;
      sample.height = SAMPLE_H;

      const seal = slider({
        min: 0, max: 100, step: 1, value: sw.seal,
        format: (v) => (v === 0 ? "不盖" : `${v}%`),
        onInput: (v) => { sw.seal = v; apply(); },
      });

      const size = slider({
        min: 4, max: 40, step: 0.5, value: sw.size,
        format: (v) => `${Math.round(v * 10) / 10}% 短边`,
        onInput: (v) => { sw.size = v; apply(); },
      });

      const px = slider({
        min: 0, max: 100, step: 1, value: sw.x,
        format: (v) => `左 ${v}%`,
        onInput: (v) => { sw.x = v; apply(); },
      });

      const py = slider({
        min: 0, max: 100, step: 1, value: sw.y,
        format: (v) => `上 ${v}%`,
        onInput: (v) => { sw.y = v; apply(); },
      });

      const rim = slider({
        min: 0, max: 100, step: 1, value: sw.rim,
        format: (v) => (v < 2 ? "平边" : `${v}%`),
        onInput: (v) => { sw.rim = v; apply(); },
      });

      const depth = slider({
        min: 0, max: 100, step: 1, value: sw.depth,
        format: (v) => (v < 2 ? "压平" : `${v}%`),
        onInput: (v) => { sw.depth = v; apply(); },
      });

      const grain = slider({
        min: 0, max: 100, step: 1, value: sw.grain,
        format: (v) => (v < 2 ? "光滑" : `${v}%`),
        onInput: (v) => { sw.grain = v; apply(); },
      });

      const shadow = slider({
        min: 0, max: 100, step: 1, value: sw.shadow,
        format: (v) => (v < 2 ? "不投" : `${v}%`),
        onInput: (v) => { sw.shadow = v; apply(); },
      });

      const seed = slider({
        min: 1, max: 99, step: 1, value: sw.seed,
        format: (v) => `第 ${v} 块`,
        onInput: (v) => { sw.seed = v; apply(); },
      });

      const colorInput = el("input", {
        type: "color",
        value: sw.color,
        onInput: (e) => { sw.color = e.target.value; apply(); },
      });

      const crestBox = chips(
        CRESTS.map(([k, label]) => [k, label]),
        sw.crest,
        (key) => { sw.crest = key; apply(); },
      );

      const qualitySlider = slider({
        min: 30, max: 95, step: 1, value: quality * 100,
        format: (v) => `${v}%`,
        onInput: (v) => { quality = v / 100; syncInfo(); },
      });

      const qualityField = field("质量", qualitySlider.input, qualitySlider.out);

      const formatBox = formatSeg(["jpeg", "png", "webp"], fmt, (f) => {
        fmt = f;
        qualityField.hidden = f === "png";
      });

      const info = el("div.stats");

      const exportBtn = primaryBtn("盖上去并导出", () => {
        if (isIdentity(sw)) {
          ws.toast("强度是 0，这一下什么都没盖上，跟直接导出没区别");
          return;
        }
        ws.export({ format: fmt, quality, suffix: "waxseal" });
      });

      const resetBtn = ghostBtn("不盖了", () => {
        sw = { ...DEFAULT };
        syncSliders();
        apply();
      });

      function syncSliders() {
        seal.set(sw.seal);
        size.set(sw.size);
        px.set(sw.x);
        py.set(sw.y);
        rim.set(sw.rim);
        depth.set(sw.depth);
        grain.set(sw.grain);
        shadow.set(sw.shadow);
        seed.set(sw.seed);
        crestBox.set(sw.crest);
        colorInput.value = sw.color;
      }

      function syncInfo() {
        paintSample(sample, source, isIdentity(sw) ? DEMO : normalize(sw));
        const n = normalize(sw);
        if (!ws.doc) {
          info.replaceChildren(statRow("输出尺寸", "还没有图"));
          return;
        }
        const crest = CRESTS.find(([k]) => k === n.crest);
        const parts = [
          n.rim > 2 ? "卷边" : "",
          n.depth > 2 ? "厚度" : "",
          n.shadow > 2 ? "投影" : "",
        ].filter(Boolean);
        info.replaceChildren(
          statRow("状态", isIdentity(sw) ? "未改动" : `盖上 ${n.seal}%`),
          statRow("蜡饼大小", `${Math.round(n.size * 10) / 10}% 短边`),
          statRow("印面纹样", crest ? crest[1] : n.crest),
          statRow("立体", parts.length ? parts.join(" / ") : "整块是平的"),
          statRow("输出尺寸", `${ws.doc.width} × ${ws.doc.height}`),
        );
      }

      function apply() {
        ws.waxseal = { ...sw };
        syncInfo();
        ws.render();
      }

      function onImage() {
        sw = { ...ws.waxseal };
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
            hint("左半原图、右半盖了蜡印：外圈堆起来卷边，中间压平，影子落在纸的右下。"),
          ),
          group(
            "蜡饼",
            field("强度", seal.input, seal.out),
            field("直径", size.input, size.out),
            hint("直径按短边算：同一组参数换朝向，蜡饼还是一样大。"),
            field("水平位置", px.input, px.out),
            field("垂直位置", py.input, py.out),
            field("卷边", rim.input, rim.out),
            hint("卷边是高度场往外堆起来那一圈，它的明暗全靠坡度算 —— 拉到 0 就是一个切平的圆饼。"),
          ),
          group(
            "立体",
            field("厚度", depth.input, depth.out),
            hint("厚度改的是外圈堆多高，不改变蜡饼大小：拉满是「一坨」，压平是「一片」。"),
            field("蜡面颗粒", grain.input, grain.out),
            field("投影", shadow.input, shadow.out),
            hint("投影是「偏移后的形状减现在的形状」，不是模糊一圈：所以它压在周围内容上，不会被内容挡住。"),
          ),
          group(
            "印面",
            crestBox,
            hint("纹样是印面上压出来的高低差，跟着光照一起明暗，不是画上去的线条。"),
            el("div.row", {},
              el("label.color-field", {}, el("span", {}, "蜡色"), colorInput),
            ),
          ),
          group(
            "随机",
            field("蜡块号", seed.input, seed.out),
            hint("轮廓起伏和颗粒全靠这个号算：同一号预览和导出对得上，换号就是另一块蜡。"),
          ),
          group("输出格式", formatBox, qualityField, hint("蜡面和投影都是连续渐变，JPEG 拉太狠会出色块；想保险就选 PNG。")),
          group("结果", info),
          group(
            "带走",
            exportBtn,
            resetBtn,
            hint("它盖在画面之上，不会跟着后面的调色走 —— 想让它看着像同一张照片，先用它前面的效果把画面调好。"),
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
