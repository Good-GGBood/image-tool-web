// 缩放：真正换采样核的重采样，不是 drawImage 双线性。
// 与裁剪面板里的「输出尺寸」不同：那个只是改画布格子，paint 里还是 drawImage。

import { HARD_MAX_PIXELS } from "../../core/decode.js";
import { outputSize } from "../../core/transform.js";
import { METHODS, DEFAULT, resizeCanvas, targetSize } from "../../core/resize.js";
import { encodeCanvas } from "../../core/encode.js";
import { formatBytes, stripExt, baseName } from "../../core/format.js";
import { el } from "../../ui/dom.js";
import { field, group, chips, seg, slider, formatSeg, primaryBtn, statRow, hint } from "../controls.js";
import { download, currentCanvas } from "../workspace.js";

const NOTE =
  "浏览器缩小走的是双线性，跨 3 倍以上会丢细节、起锯齿。Lanczos 用 6 瓣窗口在线性光里重算，大倍率下边缘更干净。";

const EDGES = [
  [0, "原始"],
  [320, "320"],
  [640, "640"],
  [1280, "1280"],
  [2048, "2048"],
];

export function resizePanel(ws) {
  return {
    title: "缩放",
    desc: "按长边缩到指定尺寸，采样核可选。缩的是当前裁剪与调色之后的结果。",
    build() {
      const opts = { format: "png", quality: 0.9, edge: 0, w: 0, h: 0, method: DEFAULT.method };
      let busy = false;
      let last = null;

      const info = el("div.stats");
      const wInput = el("input", {
        type: "number", min: "1", max: "20000", value: "",
        placeholder: "自动",
        oninput: () => editSide("w", wInput),
      });
      const hInput = el("input", {
        type: "number", min: "1", max: "20000", value: "",
        placeholder: "自动",
        oninput: () => editSide("h", hInput),
      });

      function editSide(key, input) {
        opts.edge = opts.w = opts.h = 0;
        if (input.validity.valid && input.value) opts[key] = input.valueAsNumber;
        edgeChips.set(input.value || input.validity.badInput ? null : 0);
        draw(key);
        refresh();
      }

      const edgeChips = chips(EDGES, 0, (edge) => {
        opts.edge = Number(edge);
        opts.w = opts.h = 0;
        draw();
        refresh();
      });

      const methodSeg = seg(METHODS.map((m) => [m.key, m.label]), opts.method, (m) => {
        opts.method = m;
        refresh();
      });

      const q = slider({ min: 30, max: 95, value: 90, format: (v) => `${v}%`, onInput: (v) => { opts.quality = v / 100; } });
      const qualityField = field("质量", q.input, q.out);
      const fmtSeg = formatSeg(["png", "jpeg", "webp", "avif"], opts.format, (f) => {
        opts.format = f;
        qualityField.hidden = f === "png";
      });
      qualityField.hidden = opts.format === "png";

      /** 目标尺寸跟着当前输出尺寸算 */
      function target() {
        if (!ws.doc) return null;
        const out = outputSize(ws.state);
        return targetSize(out.width, out.height, { edge: opts.edge, w: opts.w, h: opts.h });
      }

      /**
       * 把算出来的目标尺寸填回两个输入框。
       * skip 是"正在被编辑"的那个：不跳过的话，把高删空准备重打时会被立刻填回去。
       */
      function draw(skip = "") {
        const t = target();
        if (!t) { wInput.value = ""; hInput.value = ""; return; }
        if (skip !== "w") wInput.value = String(t.width);
        if (skip !== "h") hInput.value = String(t.height);
      }

      function targetIssue(t) {
        if (!wInput.validity.valid || !hInput.validity.valid ||
            ![t.width, t.height].every(n => Number.isInteger(n) && n >= 1 && n <= 20000)) {
          return "宽和高均须为 1 到 20000 之间的整数";
        }
        if (t.width * t.height > HARD_MAX_PIXELS) return "输出不能超过 " + HARD_MAX_PIXELS / 1e6 + " MP";
        return "";
      }

      const sameSize = (t, out) => t.width === out.width && t.height === out.height;

      function refresh() {
        if (!ws.doc) {
          info.replaceChildren(statRow("提示", "先选一张图片"));
          goBtn.disabled = true;
          return;
        }
        const out = outputSize(ws.state);
        const t = target();
        const issue = targetIssue(t);
        if (issue) {
          info.replaceChildren(statRow("尺寸无效", issue));
          goBtn.disabled = true;
          return;
        }
        const k = opts.h || (!opts.w && out.height > out.width) ? t.height / out.height : t.width / out.width;
        info.replaceChildren(
          statRow("当前", `${out.width} × ${out.height}`),
          statRow("目标", `${t.width} × ${t.height}`),
          statRow("比例", sameSize(t, out) ? "不变" : `${(k * 100).toFixed(1)}%`),
          ...(last ? [statRow("上次", `${last.width} × ${last.height} · ${formatBytes(last.size)}`)] : []),
        );
        goBtn.disabled = busy || sameSize(t, out);
      }

      async function run() {
        if (busy || !ws.doc) return;
        const t = target();
        const out = outputSize(ws.state);
        if (!t || targetIssue(t)) { refresh(); return; }
        if (sameSize(t, out)) {
          ws.toast("尺寸没变，选一个不一样的目标");
          return;
        }
        busy = true;
        refresh();
        ws.status.show("正在缩放…");
        try {
          const doc = ws.doc;
          const { method, format, quality } = opts;
          const base = stripExt(baseName(doc.file?.name || "image")) || "image";
          const src = currentCanvas(ws);
          const res = await resizeCanvas(src, t.width, t.height, { method });
          const blob = await encodeCanvas(res.canvas, { format, quality });
          download(blob, `${base}-${res.width}x${res.height}.${format === "jpeg" ? "jpg" : format}`);
          if (doc === ws.doc) last = { width: res.width, height: res.height, size: blob.size };
          ws.status.done(`已导出 ${formatBytes(blob.size)}`);
        } catch (err) {
          ws.status.error(String(err.message || err));
        } finally {
          busy = false;
          refresh();
        }
      }

      const goBtn = primaryBtn("缩放并下载", () => run());

      goBtn.dataset.ownState = "true";
      const onLoad = () => {
        last = null;
        const out = ws.doc ? outputSize(ws.state) : null;
        // 换图时把长边目标让回「原始」，否则上一张设的 320 会套到这张上
        if (out) { opts.edge = 0; opts.w = 0; opts.h = 0; edgeChips.set(0); draw(); }
        refresh();
      };
      const offLoad = ws.on("load", onLoad);
      const offSelect = ws.on("select", () => { last = null; draw(); refresh(); });
      // 清空列表只发 docs 不发 load，不接这条会一直显示上一张的尺寸
      const offDocs = ws.on("docs", () => { last = null; draw(); refresh(); });

      if (ws.doc) { draw(); }
      refresh();

      return {
        nodes: [
          group("目标", edgeChips, field("宽", wInput), field("高", hInput), hint("按最后编辑的边等比缩放。点「原始」恢复当前图片的输出尺寸。")),
          group("采样", methodSeg, hint(NOTE)),
          group("输出格式", fmtSeg, qualityField),
          group("结果", info, goBtn),
        ],
        dispose() {
          offLoad();
          offSelect();
          offDocs();
        },
      };
    },
  };
}
