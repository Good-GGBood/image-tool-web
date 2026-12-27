// 像素排序：按亮度把每一行（或每一列）重新排一遍，抽出丝来。

import { el } from "../../ui/dom.js";
import {
  BYS,
  DEFAULT,
  DIRECTIONS,
  MASKS,
  PRESETS,
  isIdentity,
  matchPreset,
  normalize,
  presetOf,
} from "../../core/pixelsort.js";
import { field, group, chips, slider, seg, formatSeg, primaryBtn, ghostBtn, statRow, hint } from "../controls.js";

const FORMATS = ["jpeg", "png", "webp"];
const FLIPS = [["no", "从暗到亮"], ["yes", "从亮到暗"]];

export function pixelsortPanel(ws) {
  return {
    title: "像素排序",
    desc: "把每一行里连续的像素按亮度重新排一遍，亮的地方会拉出丝。整幅均匀混合只会糊，所以强度是「这段排不排」，不是「混几成」。",
    build() {
      const opts = { format: "jpeg", quality: 0.92 };
      let ps = ws.pixelsort;
      const info = el("div.stats");

      const amount = slider({
        min: 0, max: 100, step: 1, value: ps.amount,
        format: (v) => (v === 0 ? "不排" : `${v}% 的段`),
        onInput: (v) => { ps.amount = v; apply(); },
      });
      const threshold = slider({
        min: 0, max: 100, step: 5, value: ps.threshold,
        format: (v) => `亮度 ${v}%`,
        onInput: (v) => { ps.threshold = v; apply(); },
      });
      const span = slider({
        min: 0, max: 100, step: 2, value: ps.span,
        format: (v) => (v === 0 ? "整行一路排到底" : `每段 ${v}% 行宽`),
        onInput: (v) => { ps.span = v; apply(); },
      });
      const seed = slider({
        min: 0, max: 99, step: 1, value: ps.seed,
        format: (v) => `第 ${v + 1} 组`,
        onInput: (v) => { ps.seed = v; apply(); },
      });

      const dirSeg = seg(DIRECTIONS, ps.direction, (k) => { ps.direction = k; apply(); });
      const bySeg = seg(BYS, ps.by, (k) => { ps.by = k; apply(); });
      const maskSeg = seg(MASKS, ps.mask, (k) => { ps.mask = k; apply(); });
      const flipSeg = seg(FLIPS, ps.reverse ? "yes" : "no", (k) => { ps.reverse = k === "yes"; apply(); });

      const presetBox = chips(
        PRESETS.map((p) => [p.key, p.label]),
        "none",
        (key) => {
          const p = presetOf(key);
          // 预设里带 key/label，只取参数，别把这两个也塞进状态
          if (p) {
            const { key: _k, label: _l, ...rest } = p;
            Object.assign(ps, rest);
          }
          apply();
        },
      );

      const quality = slider({
        min: 30, max: 95, value: Math.round(opts.quality * 100), format: (v) => `${v}%`,
        onInput: (v) => { opts.quality = v / 100; },
      });
      const qualityField = field("质量", quality.input, quality.out);
      const fmtSeg = formatSeg(FORMATS, opts.format, (f) => {
        opts.format = f;
        qualityField.hidden = f === "png";
      });
      qualityField.hidden = opts.format === "png";

      function syncSliders() {
        const o = normalize(ps);
        amount.set(o.amount);
        threshold.set(o.threshold);
        span.set(o.span);
        seed.set(o.seed);
        dirSeg.set(o.direction);
        bySeg.set(o.by);
        maskSeg.set(o.mask);
        flipSeg.set(o.reverse ? "yes" : "no");
      }

      function syncPresets() {
        presetBox.set(matchPreset(ps) ?? "");
      }

      function syncInfo() {
        if (!ws.doc) {
          info.replaceChildren(statRow("提示", "先选一张图片"));
          return;
        }
        const o = normalize(ps);
        const off = isIdentity(o);
        info.replaceChildren(
          statRow("状态", off ? "未改动" : `排 ${o.amount}% 的段`),
          statRow("往哪排", off ? "—" : o.direction === "h" ? "横着排（左右抽丝）" : "竖着排（上下抽丝）"),
          statRow("按什么", off ? "—" : o.by === "luma" ? "亮度" : o.by === "hue" ? "色相" : "随机打乱"),
          statRow("排哪些", off ? "—" : o.mask === "both" ? "整行都排" : o.mask === "light" ? `只排比 ${o.threshold}% 亮的部分` : `只排比 ${o.threshold}% 暗的部分`),
          statRow("长度", off ? "—" : o.span === 0 ? "整行一路排到底" : `每段最长 ${o.span}% 行宽`),
          statRow("输出尺寸", `${ws.preview.out.width} × ${ws.preview.out.height}`),
        );
      }

      const exportBtn = primaryBtn("排完导出", async () => {
        if (!ws.doc) return;
        if (isIdentity(ps)) {
          ws.toast("强度是 0，一段都不排，跟直接导出没区别", { type: "error", ttl: 4000 });
          return;
        }
        exportBtn.disabled = true;
        try {
          await ws.export({ ...opts, suffix: "pixelsort" });
        } finally {
          exportBtn.disabled = false;
        }
      });

      const resetBtn = ghostBtn("一处都不排", () => {
        Object.assign(ps, { ...DEFAULT });
        apply();
      });

      function apply() {
        syncSliders();
        ws.render();
        syncPresets();
        syncInfo();
      }

      const onImage = () => {
        ps = ws.pixelsort;
        syncSliders();
        syncPresets();
        syncInfo();
      };
      const off1 = ws.on("load", onImage);
      const off2 = ws.on("select", onImage);
      const off3 = ws.on("history", onImage);
      onImage();

      return {
        nodes: [
          group("预设", presetBox),
          group(
            "排多少",
            field("强度", amount.input, amount.out),
            hint("强度是「这一段排不排」的概率，不是把排完的结果跟原样混一半 —— 混出来的是糊，不是抽丝。"),
          ),
          group(
            "排哪一段",
            maskSeg,
            field("亮度分界", threshold.input, threshold.out),
            hint("只排亮部时，阈值以下的一段原样留着；两条线（亮部/暗部）走的是同一个亮度分界。"),
          ),
          group(
            "怎么排",
            dirSeg,
            bySeg,
            flipSeg,
            hint("按亮度排是最像抽丝的一种；按色相排会把同色的丝挑到一起；随机打乱看着像碎纸。"),
          ),
          group(
            "切多长",
            field("段长", span.input, span.out),
            hint("整行排到底是一条长丝；切成小段之后，每段各排各的，段与段之间不互相搬像素。"),
          ),
          group("随意", field("随机", seed.input, seed.out), hint("同一组参数永远是同一张，换一组就换一批段。")),
          group("输出格式", fmtSeg, qualityField),
          group("结果", info),
          group(
            "带走",
            exportBtn,
            resetBtn,
            hint("像素只是换位置，不增减：整行都排时，画面里颜色的种类一点没少。"),
          ),
        ],
        dispose() {
          off1();
          off2();
          off3();
        },
      };
    },
  };
}
