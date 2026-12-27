// 动图 GIF：把底部列表的每张图当一帧，写成一个循环播放的 GIF。
// 与「收一份成 GIF」不同，这里要的是多帧和节奏，所以单独一个面板。

import { el } from "../../ui/dom.js";
import { formatBytes, stripExt, baseName } from "../../core/format.js";
import { DEFAULT as ANIM_DEFAULT, encodeAnimatedGif } from "../../core/anim.js";
import { makeCanvas, ctx2d } from "../../core/encode.js";
import { download } from "../workspace.js";
import { field, group, chips, slider, primaryBtn, statRow, hint } from "../controls.js";

/** 等比例缩到统一画幅里，居中、透明补边 —— 帧尺寸必须一致，GIF 没有逐帧尺寸。 */
function toFrame(doc, width, height) {
  const c = makeCanvas(width, height);
  const ctx = ctx2d(c);
  const k = Math.min(width / doc.width, height / doc.height);
  const dw = Math.max(1, Math.round(doc.width * k));
  const dh = Math.max(1, Math.round(doc.height * k));
  ctx.drawImage(doc.source, Math.round((width - dw) / 2), Math.round((height - dh) / 2), dw, dh);
  return ctx.getImageData(0, 0, width, height);
}

const RATES = [
  [500, "2 帧/秒"],
  [200, "5 帧/秒"],
  [100, "10 帧/秒"],
  [60, "≈16 帧/秒"],
];

const EDGE = 720;

const NOTE =
  "GIF 只有 256 色，也没有逐帧不同的画幅：所有帧会被等比缩进同一个画幅，超过的用透明补边。";

export function animPanel(ws) {
  return {
    title: "动图 GIF",
    desc: "底部列表的每张图当一帧，按顺序循环播放。帧率与循环都在这里设。",
    build() {
      const opts = { ...ANIM_DEFAULT, maxEdge: EDGE };
      const info = el("div.stats");

      const rateChips = chips(RATES.map(([ms, label]) => [String(ms), label]), String(opts.delay), (key) => {
        opts.delay = Number(key);
        refresh();
      });

      const edge = slider({
        min: 120, max: 1600, step: 20, value: opts.maxEdge,
        format: (v) => `${v}px`,
        onInput: (v) => { opts.maxEdge = v; refresh(); },
      });

      const colors = slider({
        min: 2, max: 256, step: 2, value: opts.maxColors,
        format: (v) => `${v} 色`,
        onInput: (v) => { opts.maxColors = v; },
      });

      /** 统一画幅：按最大帧的长边算，等比缩到 maxEdge 以内 */
      function frameSize() {
        if (!ws.docs.length) return { width: 0, height: 0 };
        const maxW = Math.max(...ws.docs.map((d) => d.width));
        const maxH = Math.max(...ws.docs.map((d) => d.height));
        const k = Math.min(1, opts.maxEdge / Math.max(maxW, maxH));
        return { width: Math.max(1, Math.round(maxW * k)), height: Math.max(1, Math.round(maxH * k)) };
      }

      function refresh() {
        if (!ws.docs.length) {
          info.replaceChildren(statRow("提示", "先拖几张图片进来"));
          return;
        }
        const { width, height } = frameSize();
        const sec = (ws.docs.length * opts.delay) / 1000;
        info.replaceChildren(
          statRow("帧数", `${ws.docs.length} 帧`),
          statRow("画幅", `${width} × ${height}`),
          statRow("时长", `${sec.toFixed(2)} 秒`),
          statRow("帧率", `${(1000 / opts.delay).toFixed(1)} 帧/秒`),
        );
      }

      let busy = false;

      async function build() {
        if (busy || ws.docs.length < 2) return;
        busy = true;
        exportBtn.disabled = true;
        copy.textContent = "";
        ws.status.show(`正在编码 ${ws.docs.length} 帧…`);
        try {
          const { width, height } = frameSize();
          const frames = ws.docs.map((d) => toFrame(d, width, height));
          const blob = await encodeAnimatedGif(frames, opts);
          const base = stripExt(baseName(ws.docs[0].file.name)) || "anim";
          download(blob, `${base}-anim.gif`);
          copy.textContent = `已导出 ${formatBytes(blob.size)} · ${ws.docs.length} 帧`;
          ws.status.done(`已导出 ${formatBytes(blob.size)}`);
        } catch (err) {
          ws.toast(`编码失败：${err.message}`, { type: "error" });
          ws.status.error("编码失败");
        } finally {
          busy = false;
          exportBtn.disabled = ws.docs.length < 2;
        }
      }

      const copy = el("div.hint");
      const exportBtn = primaryBtn("编成动图并下载", () => build());

      function syncBtn() {
        exportBtn.disabled = busy || ws.docs.length < 2;
        refresh();
      }

      const onDocs = () => syncBtn();
      const offDocs = ws.on("docs", onDocs);
      const offLoad = ws.on("load", onDocs);

      syncBtn();

      return {
        nodes: [
          group("帧", hint("左边有几张图就有几帧，列表顺序就是播放顺序。")),
          group("节奏", rateChips, field("长边", edge.input, edge.out)),
          group("画质", field("颜色数", colors.input, colors.out), hint(NOTE)),
          group("结果", info, exportBtn, copy),
        ],
        dispose() {
          offDocs();
          offLoad();
        },
      };
    },
  };
}
