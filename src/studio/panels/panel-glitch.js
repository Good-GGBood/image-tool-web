// 故障艺术：老录像带丢帧，画面被横着挪开一截，红蓝还各往两边岔。

import { el } from "../../ui/dom.js";
import { DEFAULT, MAX_BANDS, MAX_SHIFT, PRESETS, normalize, isIdentity, presetOf, glitch } from "../../core/glitch.js";
import { field, group, chips, slider, formatSeg, primaryBtn, ghostBtn, statRow, hint } from "../controls.js";

const FORMATS = ["jpeg", "png", "webp"];
const SAMPLE = 232;
const SAMPLE_H = 96;

/** 小样：斜条纹加一道竖向亮带，横向一挪就看得见 */
function paintSample(canvas, o) {
  const ctx = canvas.getContext("2d");
  const w = SAMPLE;
  const h = SAMPLE_H;
  const img = ctx.createImageData(w, h);
  const d = img.data;
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const i = (y * w + x) * 4;
      const stripe = (x + y) % 24 < 12 ? 92 : 168;
      const band = Math.abs(x - w * 0.62) < 14 ? 62 : 0;
      d[i] = stripe + band;
      d[i + 1] = Math.round(stripe * 0.82) + band;
      d[i + 2] = Math.round(stripe * 0.66) + band;
      d[i + 3] = 255;
    }
  }
  // 空态也让人看出「故障长什么样」，用一组固定参数跑一遍再盖黑罩
  glitch(d, w, h, isIdentity(o) ? { amount: 100, bands: 6, shift: 16, split: 0.5, seed: 7 } : o);
  ctx.putImageData(img, 0, 0);
  if (isIdentity(o)) {
    ctx.globalAlpha = 0.74;
    ctx.fillStyle = "#0b0f14";
    ctx.fillRect(0, 0, w, h);
    ctx.globalAlpha = 1;
    ctx.fillStyle = "#cfd6e2";
    ctx.font = "600 13px system-ui, -apple-system, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("是个大概样子，滑一下看真效果", w / 2, h / 2);
  }
}

export function glitchPanel(ws) {
  return {
    title: "故障艺术",
    desc: "老录像带丢帧那一下：画面横着被挪开一截，红蓝还各往两边岔一点。按横条做，不做整幅位移 —— 整幅均匀挪是重影，不是故障。",
    build() {
      const opts = { format: "jpeg", quality: 0.92 };
      let gl = ws.glitch;
      const info = el("div.stats");
      const sample = el("canvas.px-pic");
      sample.width = SAMPLE;
      sample.height = SAMPLE_H;

      const amount = slider({
        min: 0, max: 100, step: 5, value: gl.amount,
        format: (v) => (v === 0 ? "不故障" : `${v}%`),
        onInput: (v) => { gl.amount = v; apply(); },
      });
      const bands = slider({
        min: 1, max: MAX_BANDS, step: 1, value: gl.bands,
        format: (v) => `${v} 条`,
        onInput: (v) => { gl.bands = v; apply(); },
      });
      const shift = slider({
        min: 0, max: MAX_SHIFT, step: 1, value: gl.shift,
        format: (v) => (v === 0 ? "不错位" : `最多挪 ${v}%`),
        onInput: (v) => { gl.shift = v; apply(); },
      });
      const split = slider({
        min: 0, max: 100, step: 5, value: Math.round(gl.split * 100),
        format: (v) => (v === 0 ? "不散" : `红蓝 ${v}%`),
        onInput: (v) => { gl.split = v / 100; apply(); },
      });
      const seed = slider({
        min: 0, max: 99, step: 1, value: gl.seed,
        format: (v) => `第 ${v + 1} 组`,
        onInput: (v) => { gl.seed = v; apply(); },
      });

      const presetBox = chips(
        PRESETS.map((p) => [p.key, p.label]),
        "none",
        (key) => {
          Object.assign(gl, presetOf(key));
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
        const o = normalize(gl);
        amount.set(o.amount);
        bands.set(o.bands);
        shift.set(o.shift);
        split.set(Math.round(o.split * 100));
        seed.set(o.seed);
      }

      function syncPresets() {
        const o = normalize(gl);
        const hit = PRESETS.find(
          (p) =>
            p.amount === o.amount &&
            p.bands === o.bands &&
            p.shift === o.shift &&
            Math.abs(p.split - o.split) < 0.006 &&
            p.seed === o.seed,
        );
        presetBox.set(hit ? hit.key : "");
      }

      function syncInfo() {
        if (!ws.doc) {
          info.replaceChildren(statRow("提示", "先选一张图片"));
          return;
        }
        const o = normalize(gl);
        const off = isIdentity(o);
        info.replaceChildren(
          statRow("状态", off ? "未改动" : `${o.amount}% · 分 ${o.bands} 条`),
          statRow("错位", off ? "—" : o.shift === 0 ? "只做色散" : `最多挪 ${o.shift}% 的画宽`),
          statRow("色散", off ? "—" : o.split === 0 ? "红蓝不分开" : "红蓝往两边各岔一点"),
          statRow("输出尺寸", `${ws.preview.out.width} × ${ws.preview.out.height}`),
        );
      }

      const exportBtn = primaryBtn("带故障导出", async () => {
        if (!ws.doc) return;
        if (isIdentity(gl)) {
          ws.toast("强度、错位、色散都是 0，跟直接导出没区别", { type: "error", ttl: 4000 });
          return;
        }
        exportBtn.disabled = true;
        try {
          await ws.export({ ...opts, suffix: "glitch" });
        } finally {
          exportBtn.disabled = false;
        }
      });

      const resetBtn = ghostBtn("不故障", () => {
        Object.assign(gl, { ...DEFAULT });
        apply();
      });

      function apply() {
        syncSliders();
        paintSample(sample, normalize(gl));
        ws.render();
        syncPresets();
        syncInfo();
      }

      const onImage = () => {
        gl = ws.glitch;
        syncSliders();
        paintSample(sample, normalize(gl));
        syncPresets();
        syncInfo();
      };
      const off1 = ws.on("load", onImage);
      const off2 = ws.on("select", onImage);
      const off3 = ws.on("history", onImage);
      onImage();

      return {
        nodes: [
          group("小样", sample, hint("斜条纹被横着挪开一截就是故障；红蓝岔开是色散。")),
          group("预设", presetBox),
          group(
            "错位",
            field("强度", amount.input, amount.out),
            field("分几条", bands.input, bands.out),
            field("挪多远", shift.input, shift.out),
            hint("条数越多越碎，挪得越远越像信号断了。两样都拉到中段最像老磁带。"),
          ),
          group(
            "色散",
            field("红蓝分开", split.input, split.out),
            hint("色散按平方走：小值只在错位那条边上留一点点彩边，拉满才明显岔开。"),
          ),
          group("随意", field("随机", seed.input, seed.out), hint("同一组参数永远是同一张，换一组就换一批横条。")),
          group("输出格式", fmtSeg, qualityField),
          group("结果", info),
          group(
            "带走",
            exportBtn,
            resetBtn,
            hint("错位是横着回卷的：右边挪出去的部分会从左边接回来，不会拖出一条空白。"),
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
