// 透光浮雕 STL：把这张图变成一个能直接丢进切片软件的立体。
// 和「元数据写回」一样，它出的不是一张图，所以不走像素管线、也不进撤销栈 ——
// 面板自己取原图的原始像素，算完直接给一个 .stl 下载。

import { el } from "../../ui/dom.js";
import {
  DEFAULT, MAX_SAMPLES, MIN_SAMPLES,
  buildStl, gridOf, planOf,
} from "../../core/lithophane.js";
import { baseName, formatBytes, stripExt } from "../../core/format.js";
import { download } from "../workspace.js";
import { field, group, chips, slider, primaryBtn, ghostBtn, statRow, hint } from "../controls.js";

const W = 260;
const H = 176;

export function lithophanePanel(ws) {
  return {
    title: "透光浮雕",
    desc: "把这张图变成一个能直接丢进切片软件的立体：打出来对着光看，暗的地方厚、亮的地方薄，画面就浮出来了。出的是二进制 STL，单位毫米。",
    build() {
      let op = { ...DEFAULT };
      let source = null;

      const pic = el("canvas.preview-canvas");
      pic.width = W;
      pic.height = H;
      const info = el("div.stats");

      function rawOf() {
        const c = el("canvas");
        const src = ws.doc.source;
        c.width = src.width;
        c.height = src.height;
        const ctx = c.getContext("2d", { willReadFrequently: true });
        ctx.drawImage(src, 0, 0);
        return { w: c.width, h: c.height, data: ctx.getImageData(0, 0, c.width, c.height).data };
      }

      // 预览画的是「打出来对着光看」的样子：越厚越挡光，所以越暗。
      function paintPreview() {
        const ctx = pic.getContext("2d");
        ctx.clearRect(0, 0, W, H);
        if (!source) {
          ctx.fillStyle = "#101621";
          ctx.fillRect(0, 0, W, H);
          ctx.fillStyle = "#5b667a";
          ctx.font = "12px system-ui, sans-serif";
          ctx.textAlign = "center";
          ctx.fillText("先选一张图片", W / 2, H / 2 + 4);
          return;
        }
        const { cols, rows } = planOf(source.w, source.h, op);
        const grid = gridOf(source.data, source.w, source.h, op);
        if (!grid) return;
        const span = Math.max(1e-6, op.depthMm);
        // 缩到画布里，保持比例
        const k = Math.min(W / cols, H / rows);
        const cw = Math.max(1, Math.floor(k));
        const ch = cw;
        const ox = Math.floor((W - cw * cols) / 2);
        const oy = Math.floor((H - ch * rows) / 2);
        const img = ctx.createImageData(cols, rows);
        for (let i = 0; i < cols * rows; i++) {
          const t = 1 - (grid.z[i] - op.minMm) / span;
          const v = Math.max(0, Math.min(255, Math.round(t * 255)));
          img.data[i * 4] = v;
          img.data[i * 4 + 1] = v;
          img.data[i * 4 + 2] = v;
          img.data[i * 4 + 3] = 255;
        }
        const tmp = el("canvas");
        tmp.width = cols;
        tmp.height = rows;
        tmp.getContext("2d").putImageData(img, 0, 0);
        ctx.imageSmoothingEnabled = false;
        ctx.drawImage(tmp, 0, 0, cols, rows, ox, oy, cw * cols, ch * rows);
      }

      function syncInfo() {
        if (!ws.doc) {
          info.replaceChildren(statRow("提示", "先选一张图片"));
          saveBtn.disabled = true;
          return;
        }
        const plan = planOf(ws.doc.width, ws.doc.height, op);
        info.replaceChildren(
          statRow("网格", `${plan.cols} × ${plan.rows} 个采样点`),
          statRow("三角形", `${plan.tris.toLocaleString("zh-CN")} 片`),
          statRow("文件大小", formatBytes(plan.bytes)),
          statRow("成品尺寸", `${plan.mmW.toFixed(1)} × ${plan.mmH.toFixed(1)} 毫米`),
          statRow("厚度", `底板 ${op.baseMm} + 最薄 ${op.minMm}，最厚 ${(op.minMm + op.depthMm).toFixed(1)} 毫米`),
        );
        saveBtn.disabled = false;
      }

      function apply(paint = true) {
        syncInfo();
        if (paint) paintPreview();
      }

      function pull() {
        syncSliders();
        source = ws.doc ? rawOf() : null;
        apply();
      }

      const mm = slider({
        min: 40, max: 300, step: 5, value: op.mm,
        format: (v) => `${v} 毫米`,
        onInput: (v) => { op.mm = v; apply(); },
      });
      const minMm = slider({
        min: 4, max: 20, step: 1, value: Math.round(op.minMm * 10),
        format: (v) => `${(v / 10).toFixed(1)} 毫米`,
        onInput: (v) => { op.minMm = v / 10; apply(); },
      });
      const depthMm = slider({
        min: 8, max: 60, step: 2, value: Math.round(op.depthMm * 10),
        format: (v) => `差 ${(v / 10).toFixed(1)} 毫米`,
        onInput: (v) => { op.depthMm = v / 10; apply(); },
      });
      const baseMm = slider({
        min: 4, max: 20, step: 1, value: Math.round(op.baseMm * 10),
        format: (v) => `${(v / 10).toFixed(1)} 毫米`,
        onInput: (v) => { op.baseMm = v / 10; apply(); },
      });
      const samples = slider({
        min: MIN_SAMPLES, max: MAX_SAMPLES, step: 4, value: op.samples,
        format: (v) => `${v} 点（长边）`,
        onInput: (v) => { op.samples = v; apply(); },
      });
      const invChips = chips(
        [[0, "亮薄暗厚"], [1, "亮厚暗薄"]],
        op.invert,
        (v) => { op.invert = v; apply(); },
      );

      function syncSliders() {
        mm.set(op.mm);
        minMm.set(Math.round(op.minMm * 10));
        depthMm.set(Math.round(op.depthMm * 10));
        baseMm.set(Math.round(op.baseMm * 10));
        samples.set(op.samples);
        invChips.set(op.invert);
      }

      function save() {
        if (!ws.doc || !source) return;
        const label = saveBtn.textContent;
        saveBtn.disabled = true;
        saveBtn.textContent = "正在算…";
        try {
          const out = buildStl(source.data, source.w, source.h, op);
          if (!out.tris) throw new Error("这张图太小了，算不出网格");
          // 网格占满主线程，先让浏览器把「正在算…」画出来
          const base = stripExt(baseName(ws.doc.file?.name || "image")) || "image";
          download(new Blob([out.bytes], { type: "model/stl" }), `${base}-lithophane.stl`);
          ws.toast(`已导出 ${out.tris.toLocaleString("zh-CN")} 片三角形 · ${formatBytes(out.bytes.length)}`, { type: "success", ttl: 4000 });
        } catch (err) {
          ws.toast(String(err.message || err), { type: "error", ttl: 5000 });
        } finally {
          saveBtn.textContent = label;
          saveBtn.disabled = !ws.doc;
        }
      }

      const saveBtn = primaryBtn("下载 .stl", () => save());
      const resetBtn = ghostBtn("回到默认", () => {
        op = { ...DEFAULT };
        syncSliders();
        apply();
      });

      const offLoad = ws.on("load", pull);
      const offSelect = ws.on("select", pull);

      pull();

      return {
        nodes: [
          group("成品", pic),
          group("尺寸", field("长边", mm.input, mm.out), field("最薄处", minMm.input, minMm.out), field("厚薄差", depthMm.input, depthMm.out), field("底板", baseMm.input, baseMm.out)),
          group("细节", field("采样", samples.input, samples.out), invChips, hint("采样点越多画面越细，三角形数按平方涨 —— 200 点能到几十万片、文件几十兆。")),
          group("结果", info),
          group("带走", saveBtn, resetBtn, hint("导出的 .stl 用毫米做单位，切片软件里不用再缩放。顶面、底面、四条侧壁都封好了，直接切。")),
        ],
        dispose() {
          offLoad();
          offSelect();
        },
      };
    },
  };
}
