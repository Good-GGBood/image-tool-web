// 内容识别缩放：把整张图等比压扁会让人脸走形、圆变成椭圆。
// 这个面板沿着「最不心疼的那条缝」一列一列抽掉，天空、墙面被抽走，人脸留在原处。

import { outputSize } from "../../core/transform.js";
import { encodeCanvas } from "../../core/encode.js";
import { formatBytes, stripExt, baseName } from "../../core/format.js";
import { seamResize } from "../../core/seam.js";
import { el } from "../../ui/dom.js";
import { field, group, chips, slider, formatSeg, primaryBtn, ghostBtn, statRow, hint } from "../controls.js";
import { download, currentCanvas } from "../workspace.js";

const RATIOS = [
  [100, "原宽"],
  [90, "90%"],
  [80, "80%"],
  [70, "70%"],
  [60, "60%"],
];

const NOTE =
  "抽的是「最没内容的那一列」：天空、墙面、水面会被抽走，人脸和边缘留在原处。抽得越狠越容易在边上留下痕迹。";

export function seamPanel(ws) {
  return {
    title: "内容识别缩放",
    desc: "等比压扁会让人脸走形。这里改成一条一条抽掉最不心疼的列，主体保持原样。",
    build() {
      const opts = { width: 80, height: 100, format: "jpeg", quality: 0.9 };
      let busy = false;
      let last = null;

      const info = el("div.stats");
      const progress = el("div.hint", { hidden: true });

      const widthChips = chips(RATIOS, 80, (v) => {
        opts.width = Number(v);
        sync();
      });

      const heightSlider = slider({
        min: 60, max: 100, value: 100,
        format: (v) => (v >= 100 ? "原高" : `${v}%`),
        onInput: (v) => {
          opts.height = v;
          refresh();
        },
      });
      const heightField = el("div", {}, heightSlider.input, heightSlider.out);

      const fmtSeg = formatSeg(["jpeg", "png", "webp"], opts.format, (f) => {
        opts.format = f;
        qualityField.hidden = f === "png";
      });
      const q = slider({
        min: 30, max: 95, value: 90,
        format: (v) => `${v}%`,
        onInput: (v) => { opts.quality = v / 100; },
      });
      const qualityField = el("div", {}, q.input, q.out);

      const goBtn = primaryBtn("按内容缩一遍", () => run());
      const resetBtn = ghostBtn("回到原尺寸", () => {
        opts.width = 100;
        opts.height = 100;
        widthChips.set(100);
        heightSlider.set(100);
        refresh();
      });

      function target() {
        // 没图时 state.crop 是 null，outputSize 会直接抛 —— 先挡一道
        if (!ws.doc) return null;
        const out = outputSize(ws.state);
        const tw = Math.max(16, Math.round((out.width * opts.width) / 100));
        const th = Math.max(16, Math.round((out.height * opts.height) / 100));
        return { width: Math.min(out.width, tw), height: Math.min(out.height, th), out };
      }

      function sync() {
        heightSlider.set(opts.height);
        refresh();
      }

      function refresh() {
        const t = target();
        if (t) {
          info.replaceChildren(
            statRow("现在", `${t.out.width} × ${t.out.height}`),
            statRow("缩到", `${t.width} × ${t.height}`),
            statRow("要抽的列", `${t.out.width - t.width} 列`),
            statRow("要抽的行", `${t.out.height - t.height} 行`),
            ...(last ? [statRow("上次", `${last.width} × ${last.height} · ${formatBytes(last.size)} · ${last.ms} ms`)] : []),
          );
        } else {
          info.replaceChildren(statRow("提示", "先选一张图片"));
        }
        goBtn.disabled = busy || !t || (t.width >= t.out.width && t.height >= t.out.height);
      }

      async function run() {
        const t = target();
        if (busy || !t) return;
        if (t.width >= t.out.width && t.height >= t.out.height) {
          ws.toast("两个方向都没缩，先在上面选一个小一点的尺寸");
          return;
        }
        busy = true;
        progress.hidden = false;
        progress.textContent = `正在找缝 ${t.out.width} × ${t.out.height} → ${t.width} × ${t.height}…`;
        refresh();
        // 让主线程先把「正在…」画出来再开工，否则界面会僵住
        await new Promise((r) => setTimeout(r, 16));
        const started = Date.now();
        try {
          const src = currentCanvas(ws);
          const ctx = src.getContext("2d");
          const img = ctx.getImageData(0, 0, src.width, src.height);
          const res = seamResize(img.data, src.width, src.height, t.width, t.height);
          const cv = document.createElement("canvas");
          cv.width = res.width;
          cv.height = res.height;
          const c2 = cv.getContext("2d");
          const out = c2.createImageData(res.width, res.height);
          out.data.set(res.data);
          c2.putImageData(out, 0, 0);
          const blob = await encodeCanvas(cv, { format: opts.format, quality: opts.quality });
          const base = stripExt(baseName(ws.doc.file?.name || "image")) || "image";
          download(blob, `${base}-seam-${res.width}x${res.height}.${opts.format === "jpeg" ? "jpg" : opts.format}`);
          last = { width: res.width, height: res.height, size: blob.size, ms: Date.now() - started };
          ws.status.done(`已导出 ${res.width} × ${res.height} · ${formatBytes(blob.size)}`);
        } catch (err) {
          ws.status.error(String(err.message || err));
        } finally {
          busy = false;
          progress.hidden = true;
          refresh();
        }
      }

      const onLoad = ws.on("load", () => {
        last = null;
        opts.width = 80;
        opts.height = 100;
        widthChips.set(80);
        heightSlider.set(100);
        refresh();
      });
      const onSelect = ws.on("select", () => { last = null; refresh(); });
      const onDocs = ws.on("docs", () => { last = null; refresh(); });

      refresh();

      return {
        nodes: [
          group("缩多少", widthChips, field("高", heightField), hint(NOTE)),
          group("输出格式", fmtSeg, qualityField),
          group("结果", info, progress, goBtn, resetBtn),
        ],
        dispose() { onLoad(); onSelect(); onDocs(); },
      };
    },
  };
}
