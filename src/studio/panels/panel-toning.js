// 分色调：暗部染一种颜色、亮部染另一种。
// 参数存在 ws.toning 上（跟调色、曲线一样属于"工作区状态"），预览与导出都读它。

import { el } from "../../ui/dom.js";
import { DEFAULT, MAX_SAT, PRESETS, isIdentity, normalize, presetOf, tintDelta, weightsAt } from "../../core/toning.js";
import { field, group, chips, slider, formatSeg, primaryBtn, ghostBtn, statRow, hint } from "../controls.js";

const STRIP_W = 256;
const STRIP_H = 26;

export function toningPanel(ws) {
  return {
    title: "分色调",
    desc: "暗部染冷色、亮部染暖色（或者反过来）：电影那种青橙感的来源。它不是换色，是在原来的颜色上叠偏色。",
    build() {
      const opts = { format: "jpeg", quality: 0.92 };
      const t = ws.toning;
      const info = el("div.stats");
      const strip = el("canvas.strip-pic");

      // 色带画的是"灰度图染过之后长什么样"：横轴是亮度，纵轴铺满。
      // 用同一套权重与偏色公式，所以带子上看到的交界就是成片上的交界。
      function paintStrip() {
        strip.width = STRIP_W;
        strip.height = STRIP_H;
        strip.style.height = `${STRIP_H}px`;
        const ctx = strip.getContext("2d");
        const img = ctx.createImageData(STRIP_W, STRIP_H);
        const o = normalize(t);
        // 用 core 里同一个偏色函数，带子上看到的颜色就是成片上的颜色
        const ds = tintDelta(o.shadow.hue, o.shadow.sat);
        const dh = tintDelta(o.highlight.hue, o.highlight.sat);
        for (let x = 0; x < STRIP_W; x += 1) {
          const v = Math.round((x / (STRIP_W - 1)) * 255);
          const [wlo, whi] = weightsAt(v / 255, o.balance);
          const rgb = [v + ds[0] * wlo + dh[0] * whi, v + ds[1] * wlo + dh[1] * whi, v + ds[2] * wlo + dh[2] * whi];
          for (let y = 0; y < STRIP_H; y += 1) {
            const i = (y * STRIP_W + x) * 4;
            img.data[i] = rgb[0];
            img.data[i + 1] = rgb[1];
            img.data[i + 2] = rgb[2];
            img.data[i + 3] = 255;
          }
        }
        ctx.putImageData(img, 0, 0);
        // 交接点画一条细线：偏色为 0 时带子是一整条灰阶，看不出交界在哪
        const bx = Math.round(o.balance * (STRIP_W - 1)) + 0.5;
        ctx.strokeStyle = "rgba(255,255,255,.55)";
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(bx, 0);
        ctx.lineTo(bx, STRIP_H);
        ctx.stroke();
      }

      const shadowHue = slider({
        min: 0, max: 359, step: 1, value: t.shadow.hue, format: (v) => `${v}°`,
        onInput: (v) => { t.shadow.hue = v; t.preset = null; presetBox.set(null); paintStrip(); ws.render(); syncInfo(); },
      });
      const shadowSat = slider({
        min: 0, max: MAX_SAT, step: 1, value: t.shadow.sat, format: (v) => `${v}%`,
        onInput: (v) => { t.shadow.sat = v; t.preset = null; presetBox.set(null); paintStrip(); ws.render(); syncInfo(); },
      });
      const hiHue = slider({
        min: 0, max: 359, step: 1, value: t.highlight.hue, format: (v) => `${v}°`,
        onInput: (v) => { t.highlight.hue = v; t.preset = null; presetBox.set(null); paintStrip(); ws.render(); syncInfo(); },
      });
      const hiSat = slider({
        min: 0, max: MAX_SAT, step: 1, value: t.highlight.sat, format: (v) => `${v}%`,
        onInput: (v) => { t.highlight.sat = v; t.preset = null; presetBox.set(null); paintStrip(); ws.render(); syncInfo(); },
      });
      const balance = slider({
        min: 5, max: 95, step: 1, value: Math.round(t.balance * 100),
        format: (v) => (v < 50 ? `偏暗部（${v}%）` : v > 50 ? `偏亮部（${v}%）` : "正中间（50%）"),
        onInput: (v) => { t.balance = v / 100; t.preset = null; presetBox.set(null); paintStrip(); ws.render(); syncInfo(); },
      });

      const presetBox = chips(PRESETS.map((p) => [p.key, p.label]), t.preset ?? "none", (key) => {
        const p = presetOf(key);
        if (!p) return;
        Object.assign(t, p, { preset: key });
        sync();
        ws.render();
      });

      function sync() {
        shadowHue.set(t.shadow.hue);
        shadowSat.set(t.shadow.sat);
        hiHue.set(t.highlight.hue);
        hiSat.set(t.highlight.sat);
        balance.set(Math.round(t.balance * 100));
        paintStrip();
        syncInfo();
      }

      function syncInfo() {
        if (!ws.doc) {
          info.replaceChildren(statRow("提示", "先选一张图片"));
          return;
        }
        const name = PRESETS.find((p) => p.key === t.preset)?.label ?? "自己调";
        info.replaceChildren(
          statRow("配色", isIdentity(t) ? "没有（按原样）" : name),
          statRow("暗部", t.shadow.sat < 0.5 ? "不染" : `${t.shadow.hue}° · ${t.shadow.sat}%`),
          statRow("亮部", t.highlight.sat < 0.5 ? "不染" : `${t.highlight.hue}° · ${t.highlight.sat}%`),
          statRow("输出尺寸", `${ws.preview.out.width} × ${ws.preview.out.height}`),
        );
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

      const resetBtn = ghostBtn("还原", () => {
        Object.assign(t, normalize(DEFAULT), { preset: "none" });
        sync();
        ws.render();
      });

      const exportBtn = primaryBtn("按配色导出", async () => {
        if (!ws.doc) return;
        if (isIdentity(t)) {
          ws.toast("暗部和亮部都没染色，跟直接导出没区别", { type: "error", ttl: 4000 });
          return;
        }
        exportBtn.disabled = true;
        try {
          await ws.export({ ...opts, suffix: "toning" });
        } finally {
          exportBtn.disabled = false;
        }
      });

      const onImage = () => sync();
      const off1 = ws.on("load", onImage);
      const off2 = ws.on("select", onImage);
      const off3 = ws.on("history", sync);
      paintStrip();
      syncInfo();

      return {
        nodes: [
          group("配色", strip, presetBox, hint("青橙是最常用的：暗部青、亮部橙，人脸落在暖侧、背景落在冷侧。带子横轴是亮度，白线是交接点。")),
          group("暗部", field("色相", shadowHue.input, shadowHue.out), field("强度", shadowSat.input, shadowSat.out)),
          group("亮部", field("色相", hiHue.input, hiHue.out), field("强度", hiSat.input, hiSat.out)),
          group("交接", field("偏哪边", balance.input, balance.out), hint("带子上那条白线就是交接点：左边归暗部管、右边归亮部管，交界处两边都不染。")),
          group("输出格式", fmtSeg, qualityField),
          group("尺寸", info),
          group("带走", exportBtn, resetBtn, hint("分色调是加法：原来的颜色还在，只是整体压了一层色偏。它排在渐变映射之后，所以两者可以叠。")),
        ],
        dispose() { off1(); off2(); off3(); },
      };
    },
  };
}
