// 色彩平衡：暗部 / 中间调 / 亮部三段，各有青-红、品-绿、黄-蓝三根轴。
// 参数存在 ws.colorbalance 上，预览与导出都读它。

import { el } from "../../ui/dom.js";
import {
  DEFAULT,
  MAX_SHIFT,
  AXES,
  PRESETS,
  isIdentity,
  normalize,
  presetOf,
  deltaOf,
  weightsAt,
} from "../../core/colorbalance.js";
import { field, group, seg, chips, slider, formatSeg, primaryBtn, ghostBtn, statRow, hint } from "../controls.js";

const STRIP_W = 256;
const STRIP_H = 26;

export function colorbalancePanel(ws) {
  return {
    title: "色彩平衡",
    desc: "暗部、中间调、亮部各调一遍：每段都有青-红、品-绿、黄-蓝三根轴。老电影那种暗部发青、亮部发暖，就是从这里出来的。",
    build() {
      const opts = { format: "jpeg", quality: 0.92 };
      let cb = ws.colorbalance;
      const info = el("div.stats");
      const strip = el("canvas.strip-pic");

      // 带子画的是"灰阶过一遍之后长什么样"：横轴是亮度，用的就是 core 里那两个函数，
      // 所以带子上看到的交接与成片一致。默认保明度，带子上下亮度不变、只变颜色。
      function paintStrip() {
        strip.width = STRIP_W;
        strip.height = STRIP_H;
        strip.style.height = `${STRIP_H}px`;
        const ctx = strip.getContext("2d");
        const img = ctx.createImageData(STRIP_W, STRIP_H);
        const o = normalize(cb);
        const [sr, sg, sb] = o.shadows.map(deltaOf);
        const [mr, mg, mb] = o.midtones.map(deltaOf);
        const [hr, hg, hb] = o.highlights.map(deltaOf);
        for (let x = 0; x < STRIP_W; x += 1) {
          const v = Math.round((x / (STRIP_W - 1)) * 255);
          const [wlo, wm, whi] = weightsAt(v / 255);
          const rgb = [
            v + sr * wlo + mr * wm + hr * whi,
            v + sg * wlo + mg * wm + hg * whi,
            v + sb * wlo + mb * wm + hb * whi,
          ];
          for (let y = 0; y < STRIP_H; y += 1) {
            const i = (y * STRIP_W + x) * 4;
            img.data[i] = rgb[0];
            img.data[i + 1] = rgb[1];
            img.data[i + 2] = rgb[2];
            img.data[i + 3] = 255;
          }
        }
        ctx.putImageData(img, 0, 0);
        // 三段的分界画两条细线：不画的话看不出哪一段归谁管
        ctx.strokeStyle = "rgba(255,255,255,.4)";
        ctx.lineWidth = 1;
        for (const t of [0.25, 0.75]) {
          const bx = Math.round(t * (STRIP_W - 1)) + 0.5;
          ctx.beginPath();
          ctx.moveTo(bx, 0);
          ctx.lineTo(bx, STRIP_H);
          ctx.stroke();
        }
      }

      const fmt = (v) => (v === 0 ? "0" : v > 0 ? `+${v}` : `${v}`);

      function makeAxis(band, index) {
        return slider({
          min: -MAX_SHIFT, max: MAX_SHIFT, step: 1, value: cb[band][index], format: fmt,
          onInput: (v) => {
            cb[band][index] = v;
            paintStrip();
            ws.render();
            syncPresets();
            syncInfo();
          },
        });
      }

      const s0 = makeAxis("shadows", 0);
      const s1 = makeAxis("shadows", 1);
      const s2 = makeAxis("shadows", 2);
      const m0 = makeAxis("midtones", 0);
      const m1 = makeAxis("midtones", 1);
      const m2 = makeAxis("midtones", 2);
      const h0 = makeAxis("highlights", 0);
      const h1 = makeAxis("highlights", 1);
      const h2 = makeAxis("highlights", 2);

      const lumaSeg = seg([["on", "保持明度"], ["off", "允许变亮变暗"]], cb.preserveLuma ? "on" : "off", (k) => {
        cb.preserveLuma = k === "on";
        paintStrip();
        ws.render();
        syncPresets();
        syncInfo();
      });

      const presetBox = chips(PRESETS.map((p) => [p.key, p.label]), "none", (key) => {
        const p = presetOf(key);
        if (!p) return;
        Object.assign(cb, p);
        syncSliders();
        ws.render();
        syncPresets();
        syncInfo();
      });

      function syncSliders() {
        s0.set(cb.shadows[0]);
        s1.set(cb.shadows[1]);
        s2.set(cb.shadows[2]);
        m0.set(cb.midtones[0]);
        m1.set(cb.midtones[1]);
        m2.set(cb.midtones[2]);
        h0.set(cb.highlights[0]);
        h1.set(cb.highlights[1]);
        h2.set(cb.highlights[2]);
        lumaSeg.set(cb.preserveLuma ? "on" : "off");
        paintStrip();
      }

      function sameTriple(a, b) {
        return a.every((v, i) => v === b[i]);
      }

      function syncPresets() {
        const hit = PRESETS.find(
          (p) => sameTriple(p.shadows, cb.shadows) && sameTriple(p.midtones, cb.midtones) && sameTriple(p.highlights, cb.highlights),
        );
        presetBox.set(hit ? hit.key : "");
      }

      function bandText(triple) {
        if (triple.every((v) => v === 0)) return "不动";
        return triple.map((v, i) => (v === 0 ? null : `${AXES[i]} ${fmt(v)}`)).filter(Boolean).join(" · ");
      }

      function syncInfo() {
        if (!ws.doc) {
          info.replaceChildren(statRow("提示", "先选一张图片"));
          return;
        }
        info.replaceChildren(
          statRow("状态", isIdentity(cb) ? "没有（按原样）" : "已平衡"),
          statRow("暗部", bandText(cb.shadows)),
          statRow("中间调", bandText(cb.midtones)),
          statRow("亮部", bandText(cb.highlights)),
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
        Object.assign(cb, normalize(DEFAULT));
        syncSliders();
        ws.render();
        syncPresets();
        syncInfo();
      });

      const exportBtn = primaryBtn("按平衡导出", async () => {
        if (!ws.doc) return;
        if (isIdentity(cb)) {
          ws.toast("三段都没偏，跟直接导出没区别", { type: "error", ttl: 4000 });
          return;
        }
        exportBtn.disabled = true;
        try {
          await ws.export({ ...opts, suffix: "cbal" });
        } finally {
          exportBtn.disabled = false;
        }
      });

      // 撤销之后 ws.colorbalance 会整体换对象，这里必须重新读
      const onImage = () => {
        cb = ws.colorbalance;
        syncSliders();
        syncPresets();
        syncInfo();
      };
      const off1 = ws.on("load", onImage);
      const off2 = ws.on("select", onImage);
      const off3 = ws.on("history", onImage);

      paintStrip();
      syncPresets();
      syncInfo();

      const axisRow = (band, s) =>
        field(AXES[band], s.input, s.out);

      return {
        nodes: [
          group("三段预览", strip, presetBox, hint("横轴是亮度，从左到右由暗到亮，两条细线是三段的分界。带子上看到的颜色就是成片上的颜色。")),
          group("暗部", axisRow(0, s0), axisRow(1, s1), axisRow(2, s2)),
          group("中间调", axisRow(0, m0), axisRow(1, m1), axisRow(2, m2)),
          group("亮部", axisRow(0, h0), axisRow(1, h1), axisRow(2, h2)),
          group("明度", lumaSeg, hint("保持明度：只挪颜色不动亮暗，整幅图的亮度分布不会被这几根滑杆带走。关掉之后偏移量直接加到通道上，画面会跟着变亮或变暗。")),
          group("输出格式", fmtSeg, qualityField),
          group("结果", info),
          group(
            "带走",
            exportBtn,
            resetBtn,
            hint("每段的权重是三角形：纯黑全归暗部、纯白全归亮部、中灰全归中间调，三者加起来恒等于 1，所以不会有哪一档没人管。"),
          ),
        ],
        dispose() { off1(); off2(); off3(); },
      };
    },
  };
}
