// 奥顿效果：原图和它自己糊过的版本叠回去。糊的那张让暗部整体抬亮，
// 叠回去之后画面像蒙了一层暖雾，而轮廓还在。
//
// 关键：糊要三个通道分开糊、叠只能滤色（只提亮）、反差滑杆正值拉开负值压平。

import { el } from "../../ui/dom.js";
import { DEFAULT, MAX_RADIUS, MAX_CONTRAST, PRESETS, normalize, isIdentity, presetOf, blurOf, orton } from "../../core/orton.js";
import { field, group, chips, slider, formatSeg, primaryBtn, ghostBtn, statRow, hint } from "../controls.js";

const SAMPLE = 224;
const SAMPLE_H = 92;

export function ortonPanel(ws) {
  return {
    title: "奥顿效果",
    desc: "把画面糊一遍再叠回原图，暗部被抬亮、亮部往外溢，轮廓还留着。风光片那种发光的雾感就是这么来的。",
    build() {
      const opts = { format: "jpeg", quality: 0.92 };
      let ot = ws.orton;
      const sampleBox = el("div.px-line");
      const info = el("div.stats");

      const fmtAmount = (v) => (v === 0 ? "不加" : `${v}%`);
      const fmtRadius = (v) => (v === 0 ? "—" : `${v}%`);
      const fmtContrast = (v) => (v === 0 ? "不动" : `${v > 0 ? "+" : ""}${v}%`);

      // 小样：直接拿核心的 orton 跑一遍，参数与成片完全同一套，
      // 所以小样上看到的雾有多厚、线还剩多少，就是成片的观感。
      function paintSample() {
        const o = normalize(ot);
        const cv = el("canvas.px-pic");
        cv.width = SAMPLE;
        cv.height = SAMPLE_H;
        const ctx = cv.getContext("2d");
        const img = ctx.createImageData(SAMPLE, SAMPLE_H);
        const d = img.data;
        for (let y = 0; y < SAMPLE_H; y += 1) {
          for (let x = 0; x < SAMPLE; x += 1) {
            const i = (y * SAMPLE + x) * 4;
            const t = x / (SAMPLE - 1);
            let v = 16 + t * 224;
            // 每 28 像素一根细线：糊完之后还剩多少，一眼能看出来
            if (x % 28 === 0 && y > 10 && y < SAMPLE_H - 10) v = Math.max(0, v - 66);
            d[i] = v;
            d[i + 1] = v * 0.96;
            d[i + 2] = v * 0.92;
            d[i + 3] = 255;
          }
        }
        // 左上角一块红，看彩度会不会被雾吃掉
        for (let y = 6; y < 30; y += 1) {
          for (let x = 6; x < 34; x += 1) {
            const i = (y * SAMPLE + x) * 4;
            d[i] = 200;
            d[i + 1] = 57;
            d[i + 2] = 43;
          }
        }
        orton(d, SAMPLE, SAMPLE_H, o);
        ctx.putImageData(img, 0, 0);
        return { cv, blurPx: isIdentity(o) ? 0 : Math.max(1, blurOf(o.radius, SAMPLE, SAMPLE_H)) };
      }

      function repaint() {
        const r = paintSample();
        sampleBox.replaceChildren(r.cv);
        return r;
      }

      const amount = slider({
        min: 0, max: 100, step: 1, value: ot.amount, format: fmtAmount,
        onInput: (v) => { ot.amount = v; apply(); },
      });
      const radius = slider({
        min: 0, max: MAX_RADIUS, step: 1, value: ot.radius, format: fmtRadius,
        onInput: (v) => { ot.radius = v; apply(); },
      });
      const contrast = slider({
        min: -MAX_CONTRAST, max: MAX_CONTRAST, step: 1, value: ot.contrast, format: fmtContrast,
        onInput: (v) => { ot.contrast = v; apply(); },
      });

      const presetBox = chips(PRESETS.map((p) => [p.key, p.label]), "off", (key) => {
        const p = presetOf(key);
        if (!p) return;
        Object.assign(ot, p);
        syncSliders();
        ws.render();
        syncPresets();
        syncInfo();
      });

      function syncSliders() {
        amount.set(ot.amount);
        radius.set(ot.radius);
        contrast.set(ot.contrast);
      }

      function syncPresets() {
        const o = normalize(ot);
        const hit = PRESETS.find((p) => p.amount === o.amount && p.radius === o.radius && p.contrast === o.contrast);
        presetBox.set(hit ? hit.key : "");
      }

      function syncInfo() {
        if (!ws.doc) {
          info.replaceChildren(statRow("提示", "先选一张图片"));
          return;
        }
        const { width, height } = ws.preview.out;
        if (isIdentity(ot)) {
          info.replaceChildren(
            statRow("状态", "没有（按原样）"),
            statRow("糊的半径", "—"),
            statRow("输出尺寸", `${width} × ${height}`),
          );
          return;
        }
        const b = blurOf(ot.radius, width, height);
        info.replaceChildren(
          statRow("状态", `叠 ${ot.amount}%${ot.contrast === 0 ? "" : ot.contrast > 0 ? " · 拉开反差" : " · 压平反差"}`),
          statRow("糊的半径", `约 ${b} 像素（按短边折算）`),
          statRow("原图", `${width} × ${height}`),
        );
      }

      function apply() {
        repaint();
        ws.render();
        syncPresets();
        syncInfo();
      }

      const quality = slider({
        min: 60, max: 95, value: Math.round(opts.quality * 100), format: (v) => `${v}%`,
        onInput: (v) => { opts.quality = v / 100; },
      });
      const qualityField = field("质量", quality.input, quality.out);
      const fmtSeg = formatSeg(["jpeg", "png", "webp"], opts.format, (f) => {
        opts.format = f;
        qualityField.hidden = f === "png";
      });
      qualityField.hidden = opts.format === "png";

      const resetBtn = ghostBtn("不加", () => {
        Object.assign(ot, normalize(DEFAULT));
        syncSliders();
        repaint();
        ws.render();
        syncPresets();
        syncInfo();
      });

      const exportBtn = primaryBtn("带奥顿导出", async () => {
        if (!ws.doc) return;
        if (isIdentity(ot)) {
          ws.toast("强度是 0，跟直接导出没区别", { type: "error", ttl: 4000 });
          return;
        }
        exportBtn.disabled = true;
        try {
          await ws.export({ ...opts, suffix: "orton" });
        } finally {
          exportBtn.disabled = false;
        }
      });

      // 撤销之后 ws.orton 会整体换对象，这里必须重新读
      const onImage = () => {
        ot = ws.orton;
        syncSliders();
        repaint();
        syncPresets();
        syncInfo();
      };
      const off1 = ws.on("load", onImage);
      const off2 = ws.on("select", onImage);
      const off3 = ws.on("history", onImage);

      const built = repaint();
      syncPresets();
      syncInfo();

      return {
        nodes: [
          group("小样", sampleBox, presetBox, hint(built.blurPx === 0 ? "小样就是原样：强度拉到 0 以上才看得出雾。" : `小样上糊的半径折算是 ${built.blurPx} 像素，成片按实际尺寸重算。`)),
          group("强度", field("叠多少", amount.input, amount.out), hint("叠的部分是「原图和糊过的那张做个滤色」——结果只会比原来亮，不会变暗，所以暗部抬起来、亮部溢出去。")),
          group("雾的厚度", field("糊的半径", radius.input, radius.out), hint("半径越大雾铺得越开，代价是细节也跟着散。按短边折算，横图竖图选同一个百分比厚度一样。")),
          group("反差", field("前后反差", contrast.input, contrast.out), hint("奥顿让人眼前一亮的同时也会把整张压灰，往后收一点（负值）能把暗部再压下去，往里加（正值）更硬。")),
          group("输出格式", fmtSeg, qualityField),
          group("结果", info),
          group("带走", exportBtn, resetBtn, hint("奥顿的传统做法是在暗房里把底片和一张柔光片一起曝光，跟数码的「糊一遍再叠回去」是同一件事。")),
        ],
        dispose() { off1(); off2(); off3(); },
      };
    },
  };
}
