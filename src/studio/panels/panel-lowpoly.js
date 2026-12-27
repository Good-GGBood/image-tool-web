// 低多边形：把画面切成一片片抖过的三角形，每片填这块的平均色。
//
// 示意图不是「画几个三角形」，而是真的跑一遍 lowpoly：先画一张渐变球，
// 再按当前参数切分、按每片的平均色涂，所以示意图的三角形状与成片完全一致。

import { el } from "../../ui/dom.js";
import { DEFAULT, MAX_CELL, MIN_CELL, PRESETS, normalize, isIdentity, presetOf, vertexGrid, lowpoly } from "../../core/lowpoly.js";
import { field, group, chips, slider, formatSeg, primaryBtn, ghostBtn, statRow, hint } from "../controls.js";

const PIC = 224;
const PIC_H = 108;

export function lowpolyPanel(ws) {
  return {
    title: "低多边形",
    desc: "把画面切成一片片抖过的三角形，每片填一个平均色：像早期 3D 模型的面，也像彩色玻璃。",
    build() {
      const opts = { format: "jpeg", quality: 0.92 };
      let lp = ws.lowpoly;
      const pics = el("div.px-line");
      const info = el("div.stats");

      const fmtCell = (v) => (v < MIN_CELL ? "不做" : `${v}px`);
      const fmtPct = (v) => `${v}%`;

      // 示意图：一张渐变球，按当前参数真跑一遍 lowpoly。
      // 明暗变化大才看得出三角形，纯色底上切了也看不出来。
      function paintPic() {
        const cv = el("canvas.px-pic");
        cv.width = PIC;
        cv.height = PIC_H;
        const ctx = cv.getContext("2d");
        const g = ctx.createLinearGradient(0, 0, PIC, PIC_H);
        g.addColorStop(0, "#20304c");
        g.addColorStop(0.55, "#6f8fb8");
        g.addColorStop(1, "#f0e6d2");
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, PIC, PIC_H);
        const ball = ctx.createRadialGradient(PIC * 0.62, PIC_H * 0.34, 3, PIC * 0.62, PIC_H * 0.34, 62);
        ball.addColorStop(0, "#fff6de");
        ball.addColorStop(0.45, "#d8a44e");
        ball.addColorStop(1, "#4a2c1c");
        ctx.fillStyle = ball;
        ctx.beginPath();
        ctx.arc(PIC * 0.62, PIC_H * 0.34, 42, 0, Math.PI * 2);
        ctx.fill();

        const o = normalize(lp);
        if (isIdentity(o)) return { cv, cols: 0, rows: 0 };
        // 示意图里格子按比例折算：成片 40px 的格子在 224 宽的示意里要是也画 40px，
        // 整张只剩十来片，看不出顶点被抖过的样子。按 1000px 的参考宽度折算，
        // 视觉密度与成片一致，也不至于碎成噪点。
        const cell = Math.max(MIN_CELL, Math.round((o.cell / 1000) * PIC));
        const img = ctx.getImageData(0, 0, PIC, PIC_H);
        lowpoly(img.data, PIC, PIC_H, { ...o, cell });
        ctx.putImageData(img, 0, 0);
        return { cv, cols: Math.ceil(PIC / cell), rows: Math.ceil(PIC_H / cell) };
      }

      function repaint() {
        const r = paintPic();
        pics.replaceChildren(r.cv);
        return r;
      }

      const cellSlider = slider({
        min: 0, max: MAX_CELL, step: 1, value: lp.cell, format: fmtCell,
        onInput: (v) => { lp.cell = v; apply(); },
      });
      const jitterSlider = slider({
        min: 0, max: 100, step: 5, value: lp.jitter, format: (v) => (v === 0 ? "不抖" : `${v}%`),
        onInput: (v) => { lp.jitter = v; apply(); },
      });
      const edgeSlider = slider({
        min: 0, max: 100, step: 5, value: lp.edge, format: (v) => (v === 0 ? "不描边" : `${v}%`),
        onInput: (v) => { lp.edge = v; apply(); },
      });

      const presetBox = chips(PRESETS.map((p) => [p.key, p.label]), isIdentity(lp) ? "none" : "", (key) => {
        const p = presetOf(key);
        if (!p) return;
        lp.cell = p.cell;
        lp.jitter = p.jitter;
        lp.edge = p.edge;
        lp.seed = p.seed;
        syncSliders();
        ws.render();
        apply();
      });

      const reseedBtn = ghostBtn("换一组顶点", () => {
        lp.seed = (lp.seed + 37) % 10000;
        apply();
      });

      function syncSliders() {
        cellSlider.set(lp.cell);
        jitterSlider.set(lp.jitter);
        edgeSlider.set(lp.edge);
      }

      function syncPresets() {
        const hit = PRESETS.find((p) => p.cell === lp.cell && p.jitter === lp.jitter && p.edge === lp.edge && p.seed === lp.seed);
        presetBox.set(hit ? hit.key : "");
      }

      function syncInfo() {
        if (!ws.doc) {
          info.replaceChildren(statRow("提示", "先选一张图片"));
          return;
        }
        const { width, height } = ws.preview.out;
        if (isIdentity(lp)) {
          info.replaceChildren(
            statRow("状态", "没有（按原样）"),
            statRow("格子", "—"),
            statRow("输出尺寸", `${width} × ${height}`),
          );
          return;
        }
        const o = normalize(lp);
        const cols = Math.max(1, Math.ceil(width / o.cell));
        const rows = Math.max(1, Math.ceil(height / o.cell));
        info.replaceChildren(
          statRow("状态", `格子 ${o.cell}px · 抖动 ${o.jitter}%${o.edge ? ` · 描边 ${o.edge}%` : ""}`),
          statRow("切分", `${cols} × ${rows} 格 · ${cols * rows * 2} 片三角形`),
          statRow("顶点", `抖动不超过 ${Math.round(o.cell * 0.45 * (o.jitter / 100))} 像素`),
          statRow("输出尺寸", `${width} × ${height}`),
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
        min: 60, max: 95, value: Math.round(opts.quality * 100), format: fmtPct,
        onInput: (v) => { opts.quality = v / 100; },
      });
      const qualityField = field("质量", quality.input, quality.out);
      const fmtSeg = formatSeg(["jpeg", "png", "webp"], opts.format, (f) => {
        opts.format = f;
        qualityField.hidden = f === "png";
      });
      qualityField.hidden = opts.format === "png";

      const resetBtn = ghostBtn("还原", () => {
        Object.assign(lp, normalize(DEFAULT));
        syncSliders();
        repaint();
        ws.render();
        syncPresets();
        syncInfo();
      });

      const exportBtn = primaryBtn("按三角形导出", async () => {
        if (!ws.doc) return;
        if (isIdentity(lp)) {
          ws.toast("格子不到 4 像素，等于没切，跟直接导出没区别", { type: "error", ttl: 4000 });
          return;
        }
        exportBtn.disabled = true;
        try {
          await ws.export({ ...opts, suffix: "lowpoly" });
        } finally {
          exportBtn.disabled = false;
        }
      });

      // 撤销之后 ws.lowpoly 会整体换对象，这里必须重新读
      const onImage = () => {
        lp = ws.lowpoly;
        syncSliders();
        repaint();
        syncPresets();
        syncInfo();
      };
      const off1 = ws.on("load", onImage);
      const off2 = ws.on("select", onImage);
      const off3 = ws.on("history", onImage);
      // 主画布换了输出尺寸（裁剪、旋转）之后示意里的格数与成片对不上，重算一遍
      const off4 = ws.on("preview", syncInfo);

      repaint();
      syncPresets();
      syncInfo();

      return {
        nodes: [
          group("三角示意", pics, hint("示意图是按当前参数真跑一遍的结果，不是画的示意框。")),
          group("预设", presetBox),
          group("格子", field("大小", cellSlider.input, cellSlider.out), hint("格子越小三角越细，画面越接近原样；越大越像剪纸。")),
          group("顶点", field("抖动", jitterSlider.input, jitterSlider.out), reseedBtn, hint("抖动是顶点偏离网格的幅度，上限是半格：再大三角形会翻面，整片颜色就涂错了。")),
          group("描边", field("压暗", edgeSlider.input, edgeSlider.out), hint("沿每片三角形的边压一条暗线，出来的效果像彩绘玻璃的铅条。")),
          group("输出格式", fmtSeg, qualityField),
          group("结果", info),
          group("带走", exportBtn, resetBtn, hint("顶点抖动是确定性哈希，同样的参数与种子每次切出来的形状都一样。")),
        ],
        dispose() { off1(); off2(); off3(); off4(); },
      };
    },
  };
}
