// 数字填色图纸面板：把图翻成一张能照着涂的线稿。
//
// 与「拼豆图纸」并列，都不进像素管线：产物是新画的一张纸（色块线稿 + 色号 + 图例），
// 原图只是被「翻译」成有限几罐颜色，跟原图的像素没有一一对应关系。

import { el } from "../../ui/dom.js";
import { baseName, formatBytes, stripExt } from "../../core/format.js";
import { makeCanvas, ctx2d, encodeCanvas } from "../../core/encode.js";
import {
  CELL,
  DEFAULT,
  MAX_COLS,
  MAX_COLORS,
  MIN_COLS,
  MIN_COLORS,
  MODES,
  buildPlan,
  drawSheet,
  normalize,
  sheetSize,
} from "../../core/paintbynumber.js";
import { currentCanvas, download } from "../workspace.js";
import { field, group, chips, seg, slider, primaryBtn, ghostBtn, statRow, hint } from "../controls.js";

const SAMPLE_EDGE = 560;

const PRESETS = [
  ["30", "30 列（粗）"],
  ["46", "46 列（常用）"],
  ["64", "64 列（细）"],
];

export function paintByNumberPanel(ws) {
  let opts = { ...DEFAULT };
  let plan = null;

  const pic = el("canvas.preview-canvas", {});
  const stats = el("div.stats", {});

  /** 取当前结果的像素：涂的是最后看到的那张，不是原图。 */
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

  function planOf(src) {
    return buildPlan(src.data, src.width, src.height, opts);
  }

  function paint(edge = SAMPLE_EDGE) {
    const src = sample(edge);
    if (!src) {
      plan = null;
      pic.width = 1;
      pic.height = 1;
      return;
    }
    plan = planOf(src);
    const size = sheetSize(plan, opts);
    pic.width = size.width;
    pic.height = size.height;
    const ctx = ctx2d(pic);
    ctx.clearRect(0, 0, size.width, size.height);
    drawSheet(ctx, plan, opts);
  }

  function syncInfo() {
    const modeLabel = MODES.find(([k]) => k === opts.mode)?.[1] ?? "—";
    stats.replaceChildren(
      statRow("格子", plan ? `${plan.cols} × ${plan.rows}` : "—"),
      statRow("色号", plan ? `${plan.palette.length} 个` : "—"),
      statRow("色块", plan ? `${plan.regions.length} 块` : "—"),
      statRow("版面", modeLabel),
      statRow("图纸", plan ? `${pic.width} × ${pic.height}` : "—"),
    );
  }

  function refresh() {
    paint();
    syncInfo();
  }

  function build() {
    const modeBox = seg(MODES, opts.mode, (v) => {
      opts = normalize({ ...opts, mode: v });
      refresh();
    });
    const cols = slider({
      min: MIN_COLS, max: MAX_COLS, step: 1, value: DEFAULT.cols,
      format: (v) => `${v} 列`,
      onInput: (v) => { opts = normalize({ ...opts, cols: v }); refresh(); },
    });
    const colors = slider({
      min: MIN_COLORS, max: MAX_COLORS, step: 1, value: DEFAULT.colors,
      format: (v) => `${v} 色`,
      onInput: (v) => { opts = normalize({ ...opts, colors: v }); refresh(); },
    });
    const numberBox = seg([["yes", "要"], ["no", "不要"]], "yes", (v) => {
      opts = normalize({ ...opts, numbers: v === "yes" });
      refresh();
    });
    const legendBox = seg([["yes", "要"], ["no", "不要"]], "yes", (v) => {
      opts = normalize({ ...opts, legend: v === "yes" });
      refresh();
    });
    const presetBox = chips(PRESETS, String(DEFAULT.cols), (key) => {
      opts = normalize({ ...opts, cols: Number(key) });
      cols.set(opts.cols);
      refresh();
    });

    const saveBtn = primaryBtn("导出线稿", async () => {
      if (!ws.doc) {
        ws.status?.show?.("先选一张图片");
        return;
      }
      saveBtn.disabled = true;
      const label = saveBtn.textContent;
      saveBtn.textContent = "正在排格子…";
      try {
        // 导出按原分辨率重算：预览是缩小后再取样，格子里平均到的颜色会差一点
        const src = sample(0);
        const full = planOf(src);
        const size = sheetSize(full, opts);
        const canvas = makeCanvas(size.width, size.height);
        drawSheet(ctx2d(canvas), full, opts);
        const blob = await encodeCanvas(canvas, { format: "png" });
        const stem = stripExt(baseName(ws.doc.file?.name || "image")) || "image";
        download(blob, `${stem}-paintbynumber.png`);
        ws.status?.done?.(
          `已导出 ${full.cols} × ${full.rows} 格 · ${full.palette.length} 个色号 · ${formatBytes(blob.size)}`,
        );
      } catch (err) {
        ws.status?.error?.(`排格子失败：${err?.message ?? err}`);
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
        group("图纸", pic, hint(`每一格边长 ${CELL} 像素，够写下两三位数的色号；同一罐色在画面几处出现，写的是同一个号。`)),
        group("版面", modeBox,
          hint("只留线：白纸加轮廓，自己上色。淡底：铺一层很淡的颜色给点提示。填满：直接看涂完什么样。")),
        group("格子", presetBox, field("列数", cols.input, cols.out)),
        group("配色", field("颜色数", colors.input, colors.out),
          hint("色号按用量从大到小排 —— 买颜料先买用得多的那几罐。")),
        group("标注", field("色号", numberBox), field("图例", legendBox)),
        group("结果", stats),
        group("带走", saveBtn, ghostBtn("重排", refresh),
          hint("导出的是 PNG 线稿，A4 打印能直接照着涂。")),
      ],
      dispose() {
        offs.forEach((off) => off());
      },
    };
  }

  return {
    title: "数字填色",
    desc: "把图切成一块块色区，每块盖一个色号，印成能照着涂的线稿；色号按用量排，图例给每罐色的格数。",
    build,
  };
}
