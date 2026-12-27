// 像素化：把画面切成等大的方块，每块填成块内平均色。
// 三种块形：方块（整块不留缝）、圆点、菱形。

import { el } from "../../ui/dom.js";
import { DEFAULT, MAX_SIZE, SHAPES, normalize, isIdentity, blockOf } from "../../core/pixelate.js";
import { field, group, seg, chips, slider, formatSeg, primaryBtn, ghostBtn, statRow, hint } from "../controls.js";

const PIC = 224;
const PIC_H = 96;

const PRESETS = [
  ["none", "不清", 0, "square"],
  ["soft", "轻微", 6, "square"],
  ["clear", "明显", 14, "square"],
  ["big", "大块", 28, "square"],
  ["dots", "圆点", 20, "dot"],
  ["mosaic", "马赛克", 45, "square"],
];

export function pixelatePanel(ws) {
  return {
    title: "像素化",
    desc: "把画面切成等大的格子，每格填成格里的平均色：方块是不留缝的马赛克，圆点是印刷网点那种圆粒，菱形是斜着排的。",
    build() {
      const opts = { format: "jpeg", quality: 0.92 };
      let px = ws.pixelate;
      const pics = el("div.px-line");
      const info = el("div.stats");

      const fmtSize = (v) => (v === 0 ? "不清" : `${v}%`);

      // 示意图：按同样的规则切格、同样的形状填，所以看到的排布就是成片的排布。
      // 格子太小的时候按 1px 画，否则两百多个小格子会糊成一片灰。
      function paintPic() {
        const o = normalize(px);
        const cv = el("canvas.px-pic");
        cv.width = PIC;
        cv.height = PIC_H;
        const ctx = cv.getContext("2d");
        ctx.fillStyle = "#0f1420";
        ctx.fillRect(0, 0, PIC, PIC_H);
        const block = Math.max(4, blockOf(o.size, PIC, PIC_H));
        const total = Math.ceil(PIC / block) * Math.ceil(PIC_H / block);
        let n = 0;
        for (let by = 0; by < PIC_H; by += block) {
          for (let bx = 0; bx < PIC; bx += block) {
            const t = total > 1 ? n / (total - 1) : 0;
            const v = Math.round(60 + t * 150);
            ctx.fillStyle = `rgb(${v},${v + 6},${v + 14})`;
            const bw = Math.min(block, PIC - bx);
            const bh = Math.min(block, PIC_H - by);
            if (o.shape === "square") {
              ctx.fillRect(bx, by, bw, bh);
            } else if (o.shape === "dot") {
              ctx.beginPath();
              ctx.ellipse(bx + bw / 2, by + bh / 2, bw / 2, bh / 2, 0, 0, Math.PI * 2);
              ctx.fill();
            } else {
              ctx.beginPath();
              ctx.moveTo(bx + bw / 2, by);
              ctx.lineTo(bx + bw, by + bh / 2);
              ctx.lineTo(bx + bw / 2, by + bh);
              ctx.lineTo(bx, by + bh / 2);
              ctx.closePath();
              ctx.fill();
            }
            n += 1;
          }
        }
        return { cv, block, count: total };
      }

      function repaint() {
        const r = paintPic();
        pics.replaceChildren(r.cv);
        return r;
      }

      const size = slider({
        min: 0, max: MAX_SIZE, step: 1, value: px.size, format: fmtSize,
        onInput: (v) => { px.size = v; apply(); },
      });
      const strength = slider({
        min: 0, max: 100, step: 5, value: px.strength, format: (v) => `${v}%`,
        onInput: (v) => { px.strength = v; apply(); },
      });
      const shapeBox = seg(SHAPES, px.shape, (k) => { px.shape = k; apply(); });

      const presetBox = chips(PRESETS.map(([k, label]) => [k, label]), "none", (key) => {
        const hit = PRESETS.find(([k]) => k === key);
        if (!hit) return;
        px.size = hit[2];
        px.shape = hit[3];
        px.strength = hit[2] === 0 ? px.strength : 100;
        syncSliders();
        ws.render();
        syncPresets();
        syncInfo();
      });

      function syncSliders() {
        size.set(px.size);
        strength.set(px.strength);
        shapeBox.set(px.shape);
      }

      function syncPresets() {
        const hit = PRESETS.find(([, , sz, sh]) => sz === px.size && sh === px.shape);
        presetBox.set(hit ? hit[0] : "");
      }

      function syncInfo() {
        if (!ws.doc) {
          info.replaceChildren(statRow("提示", "先选一张图片"));
          return;
        }
        const { width, height } = ws.preview.out;
        if (isIdentity(px)) {
          info.replaceChildren(
            statRow("状态", "没有（按原样）"),
            statRow("格子", `—`),
            statRow("输出尺寸", `${width} × ${height}`),
          );
          return;
        }
        const b = blockOf(px.size, width, height);
        const cols = Math.ceil(width / b);
        const rows = Math.ceil(height / b);
        info.replaceChildren(
          statRow("状态", `${SHAPES.find(([k]) => k === px.shape)[1]} · 混合 ${px.strength}%`),
          statRow("格子", `${b} 像素一方 · 横向 ${cols} 格、纵向 ${rows} 格`),
          statRow("原图", `${width} × ${height}`),
        );
      }

      function apply() {
        const r = repaint();
        ws.render();
        syncPresets();
        syncInfo();
        return r;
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
        Object.assign(px, normalize(DEFAULT));
        syncSliders();
        repaint();
        ws.render();
        syncPresets();
        syncInfo();
      });

      const exportBtn = primaryBtn("按格子导出", async () => {
        if (!ws.doc) return;
        if (isIdentity(px)) {
          ws.toast("格子是 0，跟直接导出没区别", { type: "error", ttl: 4000 });
          return;
        }
        exportBtn.disabled = true;
        try {
          await ws.export({ ...opts, suffix: "px" });
        } finally {
          exportBtn.disabled = false;
        }
      });

      // 撤销之后 ws.pixelate 会整体换对象，这里必须重新读
      const onImage = () => {
        px = ws.pixelate;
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
          group("块形示意", pics, presetBox, hint(`示意图里是 ${built.count} 格，跟成片上切出来的格数一致（示意图按 ${PIC} × ${PIC_H} 折算，成片按实际尺寸）。`)),
          group("格子", field("大小", size.input, size.out), shapeBox),
          group("强度", field("混合", strength.input, strength.out), hint("混合就是「原色和平均色各占多少」：拉到 100 是纯色块，往下留一点原图的过渡，块与块之间不会那么硬。")),
          group("输出格式", fmtSeg, qualityField),
          group("结果", info),
          group("带走", exportBtn, resetBtn, hint("格子大小按短边折算：横图和竖图选同一个百分比，格子的视觉大小是一样的。")),
        ],
        dispose() { off1(); off2(); off3(); },
      };
    },
  };
}
