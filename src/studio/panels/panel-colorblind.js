// 色觉模拟：把画面换成红绿色盲、蓝黄色盲、全色盲看到的样子，用来做配色自检。
// 参数存在 ws.colorblind 上，预览与导出都读它，所以这里只管控件与色卡。

import { MODES, DEFAULT, colorblind, isIdentity, modeLabel, normalize, sampleColor } from "../../core/colorblind.js";
import { makeCanvas } from "../../core/encode.js";
import { el } from "../../ui/dom.js";
import { field, group, chips, slider, formatSeg, primaryBtn, ghostBtn, hint, statRow } from "../controls.js";

// 常见的"靠颜色区分"的几个色：地铁线路图、折线图、状态标签基本都是这几个
const SWATCHES = [
  ["红", 220, 40, 40],
  ["绿", 40, 180, 60],
  ["蓝", 40, 80, 220],
  ["黄", 230, 200, 50],
  ["青", 40, 190, 200],
  ["品红", 210, 60, 180],
  ["肤", 224, 172, 140],
  ["天蓝", 60, 130, 200],
  ["橙", 230, 130, 40],
  ["灰", 150, 150, 150],
];

const W = 264;
const ROW_H = 26;

/**
 * 色卡对照：上面一行原色，下面一行模拟后的色。
 * 两行同一列是同一个颜色 —— 上下看着一样，就说明这个颜色在这类色盲眼里没变；
 * 上下都糊成一片土黄，就是配色出了问题。
 */
function paintSwatches(mode, severity) {
  const canvas = el("canvas.px-pic");
  canvas.width = W;
  canvas.height = ROW_H * 2 + 4;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#11141c";
  ctx.fillRect(0, 0, W, canvas.height);
  const cell = W / SWATCHES.length;
  SWATCHES.forEach(([, r, g, b], i) => {
    const [nr, ng, nb] = sampleColor(mode, severity, r, g, b);
    ctx.fillStyle = `rgb(${r},${g},${b})`;
    ctx.fillRect(Math.floor(i * cell), 0, Math.ceil(cell), ROW_H);
    ctx.fillStyle = `rgb(${nr},${ng},${nb})`;
    ctx.fillRect(Math.floor(i * cell), ROW_H + 4, Math.ceil(cell), ROW_H);
  });
  return canvas;
}

/** 红绿、蓝黄这两对是色盲最容易混的，面板直接报它们的距离 */
const dist = (a, b) => Math.round(Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]));

function pairGap(mode, severity, a, b) {
  return dist(sampleColor(mode, severity, ...a), sampleColor(mode, severity, ...b));
}

export function colorblindPanel(ws) {
  return {
    title: "色觉模拟",
    desc: "换成红绿色盲、蓝黄色盲的眼睛看这张图。做设计时用它检查一件事：只靠颜色传达的信息，对百分之八的男人来说是不是直接没了。",

    build() {
      // 撤销会把整个对象换掉，缓存成常量就一直在改旧的那个
      let cb = ws.colorblind;
      const opts = { format: "jpeg", quality: 0.92 };
      const stats = el("div.stats");
      const swatchBox = el("div.swatch-box");

      const modeBox = chips(
        MODES.map(([key, label]) => [key, label]),
        cb.mode,
        (key) => {
          cb.mode = key;
          refresh();
        },
      );

      const severity = slider({
        min: 0,
        max: 100,
        value: Math.round(cb.severity),
        format: (v) => (v === 0 ? "原样" : v === 100 ? "全盲" : `色弱 ${v}%`),
        onInput: (v) => {
          cb.severity = v;
          refresh();
        },
      });

      const quality = slider({
        min: 60,
        max: 95,
        value: Math.round(opts.quality * 100),
        format: (v) => `${v}%`,
        onInput: (v) => {
          opts.quality = v / 100;
        },
      });
      const qualityField = field("质量", quality.input, quality.out);
      const formatBox = formatSeg(["jpeg", "png", "webp"], opts.format, (f) => {
        opts.format = f;
        qualityField.hidden = f === "png";
        refresh();
      });

      const saveBtn = primaryBtn("导出模拟图", async () => {
        if (!ws.doc) return;
        if (isIdentity(cb)) {
          ws.toast("现在是正常色觉，跟直接导出没区别", { type: "error", ttl: 4000 });
          return;
        }
        saveBtn.disabled = true;
        ws.status.show("正在模拟…");
        try {
          await ws.export({ format: opts.format, quality: opts.quality, suffix: "cvd" });
        } catch (err) {
          ws.toast(`导出失败：${err.message}`, { type: "error" });
          ws.status.error("导出失败");
        } finally {
          saveBtn.disabled = false;
        }
      });

      const resetBtn = ghostBtn("恢复正常色觉", () => {
        Object.assign(cb, DEFAULT);
        syncControls();
        refresh();
      });

      function syncControls() {
        modeBox.set(cb.mode);
        severity.set(Math.round(cb.severity));
      }

      function syncInfo() {
        if (!ws.doc) {
          stats.replaceChildren(statRow("提示", "先选一张图片"));
          return;
        }
        const m = normalize(cb);
        const off = isIdentity(m);
        const out = ws.preview?.out ?? { width: 0, height: 0 };
        // 在源图上跑一遍只为拿统计：明显变色的像素有多少（透明像素不算）
        let changed = 0;
        let total = 0;
        const src = ws.doc.source;
        if (!off && src) {
          const probe = makeCanvas(Math.min(src.width, 320), Math.min(src.height, 320));
          const pctx = probe.getContext("2d");
          pctx.drawImage(src, 0, 0, probe.width, probe.height);
          const img = pctx.getImageData(0, 0, probe.width, probe.height);
          const r = colorblind(img.data, probe.width, probe.height, m);
          changed = r.changed;
          total = r.total;
        }
        const pct = total ? Math.round((changed / total) * 100) : 0;
        const rg = pairGap(m.mode, m.severity, [220, 40, 40], [40, 180, 60]);
        const yb = pairGap(m.mode, m.severity, [230, 200, 50], [40, 80, 220]);
        stats.replaceChildren(
          statRow("当前看法", modeLabel(m.mode) + (m.severity < 100 && m.mode !== "normal" ? ` · 色弱 ${m.severity}%` : "")),
          statRow("明显变色的像素", off ? "—" : `${pct}%`),
          statRow("红与绿的距离", off ? "—" : `${rg}${rg < 90 ? "（几乎分不出）" : rg < 150 ? "（变得接近）" : ""}`),
          statRow("黄与蓝的距离", off ? "—" : `${yb}${yb < 90 ? "（几乎分不出）" : yb < 150 ? "（变得接近）" : ""}`),
          statRow("输出尺寸", `${out.width} × ${out.height}`),
        );
      }

      function refresh() {
        swatchBox.replaceChildren(paintSwatches(cb.mode, cb.severity));
        syncControls();
        syncInfo();
        ws.render();
      }

      const off1 = ws.on("load", refresh);
      const off2 = ws.on("select", refresh);
      const off3 = ws.on("history", () => {
        cb = ws.colorblind;
        refresh();
      });

      refresh();

      return {
        nodes: [
          group("用谁的眼睛看", modeBox),
          group("强度", field("程度", severity.input, severity.out), hint("一百是这一类色盲的完整样子；往下拉是色弱，多数人其实落在这段。")),
          group("色卡对照", swatchBox, hint("上面一行是原色，下面一行是模拟后的。上下看着一样，说明这个颜色在他眼里没变；上下糊成同一片色，就是配色出了问题。")),
          group("输出", formatBox, qualityField),
          group("结果", stats),
          group("带走", saveBtn, resetBtn, hint("导出的是模拟后的图，给人看去说明问题用；别拿它当成品交。")),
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
