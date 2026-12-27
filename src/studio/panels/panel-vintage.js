import { chips, field, formatSeg, ghostBtn, group, hint, primaryBtn, slider, statRow } from "../controls.js";
import { el } from "../../ui/dom.js";
import { PRESETS, isIdentity, normalize, presetOf, vintage } from "../../core/vintage.js";

const SAMPLE = 236;
const SAMPLE_H = 132;

// 小样要像一张照片：天、地、一棵深色的树、一块高光。
// 纯灰阶做旧看不出黄色 —— 褪色与泛黄正是靠彩色才显出来。
function paintSample(canvas, o) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const img = ctx.createImageData(SAMPLE, SAMPLE_H);
  const d = img.data;
  for (let y = 0; y < SAMPLE_H; y++) {
    for (let x = 0; x < SAMPLE; x++) {
      const i = (y * SAMPLE + x) * 4;
      const t = y / (SAMPLE_H - 1);
      let r;
      let g;
      let b;
      if (t < 0.55) {
        // 天空：从深蓝到浅
        const s = t / 0.55;
        r = 92 + s * 108;
        g = 128 + s * 92;
        b = 178 + s * 52;
      } else {
        // 地面：一块偏暖的土色，往远处渐亮
        const s = (t - 0.55) / 0.45;
        r = 96 + s * 62;
        g = 104 + s * 54;
        b = 72 + s * 40;
      }
      // 一棵树
      if (x > 40 && x < 92 && y > 42 && y < 118) {
        const dx = (x - 66) / 26;
        const dy = (y - 84) / 36;
        if (dx * dx + dy * dy < 1) {
          r = 34;
          g = 62;
          b = 38;
        }
      }
      // 一块高光（当房子或水）
      if (x > 158 && x < 208 && y > 76 && y < 104) {
        r = 226;
        g = 216;
        b = 196;
      }
      d[i] = r;
      d[i + 1] = g;
      d[i + 2] = b;
      d[i + 3] = 255;
    }
  }
  if (isIdentity(o)) {
    // 空态给一档「相册里」的演示，再整体压暗一点，跟周围面板的灰底分开
    vintage(d, SAMPLE, SAMPLE_H, { fade: 42, warm: 52, scratch: 22, dust: 26, edge: 34, seed: 7 });
    for (let i = 0; i < d.length; i += 4) {
      d[i] *= 0.62;
      d[i + 1] *= 0.62;
      d[i + 2] *= 0.62;
    }
  } else {
    vintage(d, SAMPLE, SAMPLE_H, o);
  }
  ctx.putImageData(img, 0, 0);
}

export function vintagePanel(ws) {
  return {
    title: "老照片做旧",
    desc: "褪色、泛黄、划痕、斑点、四角磨损。不是加一层黄色滤镜，是把相纸这几十年自己变的样子补上去。",
    build() {
      let vt = { ...ws.vintage };
      let fmt = "jpeg";
      let quality = 0.92;

      const sample = el("canvas.px-pic");
      sample.width = SAMPLE;
      sample.height = SAMPLE_H;

      const fade = slider({
        min: 0,
        max: 100,
        step: 1,
        value: vt.fade,
        format: (v) => (v === 0 ? "没掉色" : `${v}%`),
        onInput: (v) => {
          vt.fade = v;
          apply();
        },
      });

      const warm = slider({
        min: 0,
        max: 100,
        step: 1,
        value: vt.warm,
        format: (v) => (v === 0 ? "没发黄" : `${v}%`),
        onInput: (v) => {
          vt.warm = v;
          apply();
        },
      });

      const scratch = slider({
        min: 0,
        max: 100,
        step: 1,
        value: vt.scratch,
        format: (v) => (v === 0 ? "没有划痕" : `${v}%`),
        onInput: (v) => {
          vt.scratch = v;
          apply();
        },
      });

      const dust = slider({
        min: 0,
        max: 100,
        step: 1,
        value: vt.dust,
        format: (v) => (v === 0 ? "没有脏点" : `${v}%`),
        onInput: (v) => {
          vt.dust = v;
          apply();
        },
      });

      const edge = slider({
        min: 0,
        max: 100,
        step: 1,
        value: vt.edge,
        format: (v) => (v === 0 ? "边上完好" : `${v}%`),
        onInput: (v) => {
          vt.edge = v;
          apply();
        },
      });

      const seed = slider({
        min: 1,
        max: 99,
        step: 1,
        value: vt.seed,
        format: (v) => `第 ${v} 号`,
        onInput: (v) => {
          vt.seed = v;
          apply();
        },
      });

      const presetBox = chips(
        PRESETS.map((p) => [p.key, p.label]),
        isIdentity(ws.vintage) ? "none" : "",
        (key) => {
          const preset = presetOf(key);
          if (!preset) return;
          Object.assign(vt, preset);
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

      const formatBox = formatSeg(["jpeg", "png", "webp"], fmt, (f) => {
        fmt = f;
        qualityField.hidden = f === "png";
      });

      const qualityField = field("质量", qualitySlider.input, qualitySlider.out);

      const info = el("div.stats");

      const exportBtn = primaryBtn("这样导出", () => {
        if (isIdentity(vt)) {
          ws.toast("五个滑杆都是 0，跟直接导出没区别");
          return;
        }
        ws.export({ format: fmt, quality, suffix: "aged" });
      });

      const resetBtn = ghostBtn("不做旧", () => {
        Object.assign(vt, { fade: 0, warm: 0, scratch: 0, dust: 0, edge: 0 });
        syncSliders();
        ws.vintage = { ...vt };
        apply();
      });

      function syncSliders() {
        fade.set(vt.fade);
        warm.set(vt.warm);
        scratch.set(vt.scratch);
        dust.set(vt.dust);
        edge.set(vt.edge);
        seed.set(vt.seed);
      }

      function syncPresets() {
        const hit = PRESETS.find(
          (p) =>
            p.fade === vt.fade &&
            p.warm === vt.warm &&
            p.scratch === vt.scratch &&
            p.dust === vt.dust &&
            p.edge === vt.edge &&
            p.seed === vt.seed,
        );
        presetBox.set(hit ? hit.key : "");
      }

      function syncInfo() {
        paintSample(sample, vt);
        if (!ws.doc) {
          info.replaceChildren(statRow("尺寸", "还没有图"));
          return;
        }
        const n = normalize(vt);
        const parts = [];
        if (n.fade > 0) parts.push(`褪 ${n.fade}%`);
        if (n.warm > 0) parts.push(`黄 ${n.warm}%`);
        if (n.scratch > 0) parts.push(`划痕 ${n.scratch}%`);
        if (n.dust > 0) parts.push(`脏 ${n.dust}%`);
        if (n.edge > 0) parts.push(`边 ${n.edge}%`);
        info.replaceChildren(
          statRow("状态", parts.length ? parts.join(" · ") : "未改动"),
          statRow("黑位抬到", n.fade > 0 ? `约 ${Math.round(26 * (n.fade / 100))} 级灰` : "纯黑"),
          statRow("边缘磨损宽度", n.edge > 0 ? `约占短边 ${Math.round(18 * (n.edge / 100))}%` : "不磨"),
          statRow("编号", `${n.seed}（换一个号，划痕与脏点的位置全变）`),
        );
      }

      function apply() {
        ws.vintage = { ...vt };
        syncPresets();
        syncInfo();
        ws.render();
      }

      function onImage() {
        vt = { ...ws.vintage };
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
          group("小样", sample, hint("天上的蓝会先淡掉、再发黄，地上的土色反而更沉 —— 真实的旧照片就是这样偏色的。")),
          group(
            "预设",
            presetBox,
            hint("「相册里」是夹在相册里被翻过几十次的样子；「压箱底」是没被翻、但压潮了的样子。"),
          ),
          group(
            "掉色",
            field("褪色", fade.input, fade.out),
            field("泛黄", warm.input, warm.out),
            hint("褪色会同时压对比、抬黑位 —— 老照片的黑是灰褐，不是纯黑。泛黄在亮部更重，因为纸是从表面开始黄的。"),
          ),
          group(
            "损伤",
            field("划痕", scratch.input, scratch.out),
            field("脏点", dust.input, dust.out),
            field("四边磨损", edge.input, edge.out),
            hint("划痕是竖着的短线（相纸被抽出、被叠放时的擦伤），一半亮一半暗。脏点是 2×2 一团，缩略图上才看得见。"),
          ),
          group(
            "随机",
            field("编号", seed.input, seed.out),
            hint("划痕和脏点全靠这个号算出来：同一号每次都一样（所以预览和导出对得上），换个号就换一批位置。"),
          ),
          group("输出格式", formatBox, qualityField),
          group("结果", info),
          group(
            "带走",
            exportBtn,
            resetBtn,
            hint("这套损伤是画在画面上的，不是元数据。要「只黄不脏」，把划痕和脏点留 0。"),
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
