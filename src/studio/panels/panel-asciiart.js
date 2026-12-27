// 字符画：把当前结果排成一段文字，或者用盲文点排出更高的分辨率。
//
// 为什么不在像素管线里：它的输出是文本，不是像素。跟「元数据写回」一样，
// 面板自己取画布、自己算、自己给结果，工作区状态与撤销栈都不掺和。
//
// 取样取的是「当前结果」（含所有调色与效果），不是原图 —— 你在预览上看到的明暗，
// 就是字里行间的那份明暗。

import { el } from "../../ui/dom.js";
import { baseName, formatBytes, stripExt } from "../../core/format.js";
import { makeCanvas, ctx2d, encodeCanvas } from "../../core/encode.js";
import {
  CHARSETS,
  DEFAULT,
  MAX_COLS,
  MIN_COLS,
  MODES,
  asciiArt,
  normalize,
} from "../../core/asciiart.js";
import { currentCanvas, download } from "../workspace.js";
import { field, group, chips, seg, slider, primaryBtn, ghostBtn, statRow, hint } from "../controls.js";

const SAMPLE_EDGE = 480;
const SAVE_CELL = 8;
const SAVE_BG = "#0d1117";
const SAVE_INK = "#d7e3f4";

/** 把字符画摊到一张图上：等宽字体，一格一个字符，行高正好是格宽的两倍（RATIO 0.5）。 */
function paintText(art) {
  const cellW = SAVE_CELL;
  const cellH = SAVE_CELL * 2;
  const w = Math.max(1, art.cols * cellW);
  const h = Math.max(1, art.rows * cellH);
  const canvas = makeCanvas(w, h);
  const ctx = ctx2d(canvas);
  ctx.fillStyle = SAVE_BG;
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = SAVE_INK;
  ctx.font = `${Math.round(cellH * 0.86)}px ui-monospace, "SFMono-Regular", Menlo, Consolas, monospace`;
  ctx.textBaseline = "middle";
  ctx.textAlign = "left";
  art.lines.forEach((line, i) => {
    ctx.fillText(line, 0, i * cellH + cellH / 2);
  });
  return canvas;
}

export function asciiArtPanel(ws) {
  let opts = { ...DEFAULT };
  let art = null;

  const out = el("pre.ascii-out", {});
  const stats = el("div.stats", {});
  const note = el("div.hint", { text: "点一行字就选中整段；复制走系统剪贴板，文本不会上传。" });

  /** 取当前结果的像素：字符画看的是成片，不是原图。 */
  function sample() {
    if (!ws.doc) return null;
    const canvas = currentCanvas(ws, SAMPLE_EDGE);
    const ctx = ctx2d(canvas);
    return {
      data: ctx.getImageData(0, 0, canvas.width, canvas.height).data,
      width: canvas.width,
      height: canvas.height,
    };
  }

  function compute() {
    const src = sample();
    if (!src) {
      art = null;
      out.textContent = "先选一张图片。";
      return;
    }
    art = asciiArt(src.data, src.width, src.height, opts);
    out.textContent = art.text || "（这片区域什么都排不出来）";
  }

  function syncInfo() {
    const rows = [
      statRow("行列", art && art.cols ? `${art.cols} 列 × ${art.rows} 行` : "—"),
      statRow("点数", art && art.cols ? `${art.cols * art.rows} 个字符` : "—"),
      statRow("覆盖率", art && art.cols ? `${Math.round(art.ink * 100)}%` : "—"),
      statRow("原图", ws.doc ? `${ws.doc.width} × ${ws.doc.height}` : "—"),
    ];
    stats.replaceChildren(...rows);
  }

  function refresh() {
    compute();
    syncInfo();
  }

  function build() {
    const cols = slider({
      min: MIN_COLS, max: MAX_COLS, step: 4, value: DEFAULT.cols,
      format: (v) => `${v} 列`,
      onInput: (v) => { opts = normalize({ ...opts, cols: v }); refresh(); },
    });
    const contrast = slider({
      min: 20, max: 300, step: 10, value: DEFAULT.contrast,
      format: (v) => `${v}%`,
      onInput: (v) => { opts = normalize({ ...opts, contrast: v }); refresh(); },
    });
    const gamma = slider({
      min: 40, max: 260, step: 10, value: DEFAULT.gamma,
      format: (v) => (v === 100 ? "不变" : `${v}%`),
      onInput: (v) => { opts = normalize({ ...opts, gamma: v }); refresh(); },
    });

    const setBox = chips(
      CHARSETS.map(([key, label]) => [key, label]),
      opts.charset,
      (key) => { opts = normalize({ ...opts, charset: key }); refresh(); },
    );
    const modeBox = seg(MODES, opts.mode, (v) => {
      opts = normalize({ ...opts, mode: v });
      // 盲文点只有黑白，靠对比调浓淡没有意义，但留着也不误事，就只改文案
      note.textContent = v === "braille"
        ? "盲文点每格 2 × 4 个点，分辨率是字符的八倍；深浅由点密度表现，不是字号。"
        : "亮的地方排空格，暗的地方排重字符；换一套字符表，观感会完全不同。";
      refresh();
    });
    const invertBox = seg([["no", "正常"], ["yes", "反相"]], opts.invert ? "yes" : "no", (v) => {
      opts = normalize({ ...opts, invert: v === "yes" });
      refresh();
    });

    const copyBtn = ghostBtn("复制文本", async () => {
      if (!art?.text) {
        ws.status?.show?.("还没有内容可复制");
        return;
      }
      try {
        await navigator.clipboard.writeText(art.text);
        ws.status?.done?.(`已复制 ${art.text.length} 个字符`);
        return;
      } catch {
        // 剪贴板要么被权限拦，要么在没有用户手势的调用里被拒 —— 退回老办法
      }
      const box = el("textarea", { value: art.text });
      box.style.position = "fixed";
      box.style.opacity = "0";
      document.body.append(box);
      box.select();
      const ok = document.execCommand?.("copy");
      box.remove();
      ws.status?.[ok ? "done" : "error"]?.(ok ? "已复制到剪贴板" : "复制被浏览器拦下了，请手动选中");
    });

    const txtBtn = ghostBtn("下载 .txt", () => {
      if (!art?.text) {
        ws.status?.show?.("还没有内容可导出");
        return;
      }
      const stem = ws.doc ? stripExt(baseName(ws.doc.file?.name || "image")) || "image" : "ascii";
      const blob = new Blob([art.text], { type: "text/plain;charset=utf-8" });
      download(blob, `${stem}-ascii.txt`);
      ws.status?.done?.(`已导出文本 ${formatBytes(blob.size)}`);
    });

    const pngBtn = primaryBtn("存成图片", async () => {
      if (!art?.cols) {
        ws.status?.show?.("先选一张图片");
        return;
      }
      pngBtn.disabled = true;
      const label = pngBtn.textContent;
      pngBtn.textContent = "正在排字…";
      try {
        const canvas = paintText(art);
        const blob = await encodeCanvas(canvas, { format: "png" });
        const stem = ws.doc ? stripExt(baseName(ws.doc.file?.name || "image")) || "image" : "ascii";
        download(blob, `${stem}-ascii.png`);
        ws.status?.done?.(`已导出 ${canvas.width} × ${canvas.height} · ${formatBytes(blob.size)}`);
      } catch (err) {
        ws.status?.error?.(`排字失败：${err?.message ?? err}`);
      } finally {
        pngBtn.textContent = label;
        pngBtn.disabled = false;
      }
    });

    const offs = [
      ws.on("load", refresh),
      ws.on("select", refresh),
      ws.on("history", refresh),
    ];
    refresh();

    return {
      nodes: [
        group("预览", out, note),
        group("密度", field("列数", cols.input, cols.out)),
        group("浓淡", field("对比", contrast.input, contrast.out), field("伽马", gamma.input, gamma.out)),
        group("字符表", setBox),
        group("排法", modeBox, field("明暗", invertBox)),
        group("结果", stats),
        group("带走", copyBtn, txtBtn, pngBtn, hint("存成图片是纯文本的位图版：任意看图软件都能打开，改字要回到这里重排。")),
      ],
      dispose() {
        offs.forEach((off) => off());
      },
    };
  }

  return {
    title: "字符画",
    desc: "把画面排成一段文字：亮处留白、暗处压字，或者用盲文点排出八倍分辨率。文本可以直接复制走。",
    build,
  };
}
