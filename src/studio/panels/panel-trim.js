// 自动裁边：找出图四周的纯色边，直接把裁剪框挪过去。
// 检测在缩略图上做（1000px 长边够判断边界，也不用读整张 120MP 的像素），
// 算出来的框再按比例换算回原图坐标 —— 所以它裁的是原图，不是预览。

import { el } from "../../ui/dom.js";
import { makeCanvas, ctx2d } from "../../core/encode.js";
import { detectTrim, padRect, scaleRect, cornerColor } from "../../core/trim.js";
import { field, group, slider, primaryBtn, ghostBtn, statRow, hint } from "../controls.js";

const SAMPLE_EDGE = 1000;

function hex([r, g, b, a]) {
  if (a === 0) return "透明";
  const p = (v) => v.toString(16).padStart(2, "0");
  return `#${p(r)}${p(g)}${p(b)}`.toUpperCase();
}

/** 把原图缩到 ≤1000px 读一遍像素。返回 {data,width,height,k}，k 是「原图 / 缩略图」。 */
function sample(ws) {
  const doc = ws.doc;
  const k = Math.max(1, Math.max(doc.width, doc.height) / SAMPLE_EDGE);
  const w = Math.max(1, Math.round(doc.width / k));
  const h = Math.max(1, Math.round(doc.height / k));
  const c = makeCanvas(w, h);
  const ctx = ctx2d(c);
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(doc.source, 0, 0, w, h);
  return { data: ctx.getImageData(0, 0, w, h).data, width: w, height: h, k: doc.width / w };
}

export function trimPanel(ws) {
  return {
    title: "自动裁边",
    desc: "找出四周的纯色边，把裁剪框挪到内容上。扫描件、截图、白底商品图都能用。",
    build() {
      const opts = { tolerance: 12, pad: 0 };
      const stats = el("div.stats");
      let found = null; // { rect（原图坐标）, bg }
      let cached = null; // 采样结果：拖容差滑杆时不用把整图重新缩一遍

      const tol = slider({
        min: 0,
        max: 60,
        value: opts.tolerance,
        format: (v) => (v === 0 ? "完全一致" : `±${v}`),
        onInput: (v) => {
          opts.tolerance = v;
          run();
        },
      });
      const pad = slider({
        min: 0,
        max: 20,
        value: 0,
        format: (v) => `${v}%`,
        onInput: (v) => {
          opts.pad = v / 100;
          if (found) apply();
        },
      });

      function paint() {
        if (!ws.doc) {
          stats.replaceChildren(statRow("提示", "先选一张图片"));
          return;
        }
        if (!found) {
          stats.replaceChildren(statRow("提示", "点「找出内容边界」开始"));
          return;
        }
        const r = found.rect;
        const saved = ws.doc.width * ws.doc.height - r.w * r.h;
        stats.replaceChildren(
          statRow("背景色", hex(found.bg)),
          statRow("内容框", `${r.w} × ${r.h}`),
          statRow("裁掉", saved > 0 ? `${Math.round((saved / (ws.doc.width * ws.doc.height)) * 100)}%` : "没裁"),
          statRow("原图", `${ws.doc.width} × ${ws.doc.height}`),
        );
      }

      /** 把找到的框（加边距）写进 state，并让浮层显示出来。 */
      function apply() {
        if (!found || !ws.doc) return;
        const rect = padRect(found.rect, ws.doc.width, ws.doc.height, opts.pad);
        ws.state.crop = rect;
        ws.showOverlay("crop");
        ws.render();
        paint();
      }

      function run() {
        if (!ws.doc) return;
        const s = cached ?? (cached = sample(ws));
        const box = detectTrim(s.data, s.width, s.height, { tolerance: opts.tolerance });
        found = {
          rect: scaleRect(box, s.k),
          bg: cornerColor(s.data, s.width, s.height),
        };
        apply();
        if (box.w === s.width && box.h === s.height) {
          ws.toast("四周没有找到纯色边，裁剪框保持在整图", { type: "info" });
        }
      }

      const runBtn = ghostBtn("找出内容边界", () => run());
      const exportBtn = primaryBtn("裁边并下载", () =>
        ws.export({ format: "png", quality: 0.92, suffix: "trimmed" }));
      const resetBtn = ghostBtn("恢复整张", () => {
        if (!ws.doc) return;
        ws.state.crop = { x: 0, y: 0, w: ws.doc.width, h: ws.doc.height };
        found = null;
        ws.showOverlay("crop");
        ws.render();
        paint();
      });

      const onLoad = () => {
        found = null;
        cached = null;
        paint();
        if (ws.doc) run();
      };
      const offLoad = ws.on("load", onLoad);
      const offSelect = ws.on("select", onLoad);

      if (ws.doc) onLoad();
      else paint();

      return {
        nodes: [
          group("识别", runBtn, resetBtn, hint("四角各取一个颜色，谁的票数多就当背景色 —— 一个角脏了不影响判断。")),
          group("宽松度", field("容差", tol.input, tol.out), field("边距", pad.input, pad.out),
            hint("容差太小会把浅色噪点当内容，太大可能把浅色主体一起裁掉。")),
          group("结果", stats, exportBtn),
        ],
        dispose() {
          offLoad();
          offSelect();
          ws.hideOverlays();
        },
      };
    },
  };
}
