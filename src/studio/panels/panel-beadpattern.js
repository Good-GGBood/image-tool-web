// 拼豆图纸：把图变成能照着摆的格子图。
//
// 为什么不在像素管线里：产物是一张新画出来的图（格子 + 编号 + 行列号 + 配色清单），
// 原图被"翻译"成了有限的几十种豆子色，跟「字符画」一样，面板自己取画布、自己画、自己导出。

import { el } from "../../ui/dom.js";
import { baseName, formatBytes, stripExt } from "../../core/format.js";
import { makeCanvas, ctx2d, encodeCanvas } from "../../core/encode.js";
import {
  BEADS,
  CELL,
  DEFAULT,
  MAX_COLS,
  MAX_COLORS,
  MIN_COLS,
  MIN_COLORS,
  buildPlan,
  drawPattern,
  normalize,
  patternSize,
} from "../../core/beadpattern.js";
import { currentCanvas, download } from "../workspace.js";
import { field, group, chips, seg, slider, primaryBtn, ghostBtn, statRow, hint } from "../controls.js";

const SAMPLE_EDGE = 520;

export function beadPatternPanel(ws) {
  let opts = { ...DEFAULT };
  let plan = null;

  const pic = el("canvas.preview-canvas", {});
  const stats = el("div.stats", {});

  /** 取当前结果的像素（图纸画的是成片，不是原图）。 */
  function sample(edge) {
    if (!ws.doc) return null;
    const canvas = currentCanvas(ws, edge);
    const ctx = ctx2d(canvas);
    return {
      data: ctx.getImageData(0, 0, canvas.width, canvas.height).data,
      width: canvas.width,
      height: canvas.height,
    };
  }

  /** 算一遍并把图纸画进预览画布。 */
  function paint(edge = SAMPLE_EDGE) {
    const src = sample(edge);
    if (!src) {
      plan = null;
      pic.width = 1;
      pic.height = 1;
      return;
    }
    plan = buildPlan(src.data, src.width, src.height, opts);
    const size = patternSize(plan, opts);
    pic.width = size.width;
    pic.height = size.height;
    ctx2d(pic).clearRect(0, 0, size.width, size.height);
    drawPattern(ctx2d(pic), plan, opts);
  }

  function syncInfo() {
    stats.replaceChildren(
      statRow("底板", plan ? `${plan.cols} × ${plan.rows} 格` : "—"),
      statRow("珠子", plan ? `${plan.beads} 颗` : "—"),
      statRow("颜色", plan ? `${plan.palette.length} 种` : "—"),
      statRow("图纸", plan ? `${pic.width} × ${pic.height}` : "—"),
    );
  }

  function refresh() {
    paint();
    syncInfo();
  }

  function build() {
    const cols = slider({
      min: MIN_COLS, max: MAX_COLS, step: 1, value: DEFAULT.cols,
      format: (v) => `${v} 格`,
      onInput: (v) => { opts = normalize({ ...opts, cols: v }); refresh(); },
    });
    const colors = slider({
      min: MIN_COLORS, max: MAX_COLORS, step: 1, value: DEFAULT.colors,
      format: (v) => `${v} 色`,
      onInput: (v) => { opts = normalize({ ...opts, colors: v }); refresh(); },
    });
    const beadBox = seg(BEADS, opts.bead, (v) => {
      opts = normalize({ ...opts, bead: v });
      refresh();
    });
    const gridBox = seg([["yes", "要"], ["no", "不要"]], "yes", (v) => {
      opts = normalize({ ...opts, grid: v === "yes" });
      refresh();
    });
    const codeBox = seg([["yes", "要"], ["no", "不要"]], "yes", (v) => {
      opts = normalize({ ...opts, codes: v === "yes" });
      refresh();
    });
    const legendBox = seg([["yes", "要"], ["no", "不要"]], "yes", (v) => {
      opts = normalize({ ...opts, legend: v === "yes" });
      refresh();
    });

    // 预设：几块常见底板原尺寸
    const presetBox = chips(
      [["29", "29 × 29 小方板"], ["58", "58 × 58 大板"], ["15", "15 格挂件"], ["50", "50 格画框"]],
      String(DEFAULT.cols),
      (key) => {
        const v = Number(key);
        opts = normalize({ ...opts, cols: v });
        cols.set(opts.cols);
        refresh();
      },
    );

    const saveBtn = primaryBtn("导出图纸", async () => {
      if (!ws.doc) {
        ws.status?.show?.("先选一张图片");
        return;
      }
      saveBtn.disabled = true;
      const label = saveBtn.textContent;
      saveBtn.textContent = "正在画图纸…";
      try {
        // 导出按原分辨率重算：预览用的是缩小后的取样，边界上的格子会差一点
        const src = sample(0);
        const full = buildPlan(src.data, src.width, src.height, opts);
        const size = patternSize(full, opts);
        const canvas = makeCanvas(size.width, size.height);
        drawPattern(ctx2d(canvas), full, opts);
        const blob = await encodeCanvas(canvas, { format: "png" });
        const stem = stripExt(baseName(ws.doc.file?.name || "image")) || "image";
        download(blob, `${stem}-bead.png`);
        ws.status?.done?.(`已导出 ${full.cols} × ${full.rows} 格 · ${full.beads} 颗 · ${formatBytes(blob.size)}`);
      } catch (err) {
        ws.status?.error?.(`画图纸失败：${err?.message ?? err}`);
      } finally {
        saveBtn.textContent = label;
        saveBtn.disabled = false;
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
        group("图纸", pic, hint("白底上的每一个圆是一颗豆子，中间小圈是珠孔；浅叉的格子不用摆。")),
        group("底板", presetBox, field("列数", cols.input, cols.out)),
        group("配色", field("颜色数", colors.input, colors.out), hint("豆子只有有限几十色，颜色数给小一点，成品更像拼豆、也更省钱。")),
        group("豆形", beadBox),
        group("标注", field("格线", gridBox), field("编号", codeBox), field("配色清单", legendBox)),
        group("结果", stats),
        group("带走", saveBtn, ghostBtn("刷新", refresh), hint("导出的是 PNG 图纸，边长按格子算（每格 16 像素），可以直接打印照着摆。")),
      ],
      dispose() {
        offs.forEach((off) => off());
      },
    };
  }

  return {
    title: "拼豆图纸",
    desc: "把图翻成能照着摆的格子图：每格一颗豆子、写上颜色编号，边上标行列号，底下给配色清单和用量。",
    build,
  };
}
