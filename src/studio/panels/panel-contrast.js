// 对比度体检：这张图上放文字，放哪儿、什么颜色、多大字号才看得清。
//
// 跟「标题卡」配套：那个负责把字压上去，这个负责告诉你压上去还认不认得出。
// 判断用 WCAG 2.x 的公式，(亮+0.05)/(暗+0.05)，4.5:1 是正文 AA 线，3:1 是大字 AA 线，7:1 是 AAA。
//
// 网格是把画面切成 8×6 格逐格算：白字怕亮背景，看的是格子最亮的像素；黑字怕暗背景，看最暗的像素。
// 所以一格可能"白字勉强、黑字很稳"，面板会标出该用哪个颜色。

import { AA_LARGE, AA_TEXT, GRID_COLS, GRID_ROWS, analyze, gradeOf, verdictOf } from "../../core/contrast.js";
import { baseName, stripExt } from "../../core/format.js";
import { ctx2d, makeCanvas } from "../../core/encode.js";
import { el } from "../../ui/dom.js";
import { chips, ghostBtn, group, hint, primaryBtn, statRow } from "../controls.js";
import { download } from "../workspace.js";

/** 采样上限：再大就只是把同一件事算得更慢，格子只有 48 个 */
const SAMPLE_MAX = 720;

const GRADES = [
  ["AAA", "AAA", "is-aaa"],
  ["AA", "AA", "is-aa"],
  ["仅大字", "仅大字", "is-large"],
  ["不合格", "不合格", "is-bad"],
];

export function contrastPanel(ws) {
  return {
    title: "对比度体检",
    desc: "把画面切成格子，逐格算「白字压上去」和「黑字压上去」的对比度：哪儿能放正文、哪儿只够放大字、哪儿得加底衬。",
    build() {
      const state = { text: "white", report: null };
      const stats = el("div.stats");
      const grid = el("div.ctgrid");
      const verdict = el("div.stack");
      const legend = el("div.ctlegend");

      const colorBox = chips([["white", "白字"], ["black", "黑字"]], state.text, (key) => {
        state.text = key;
        paint();
      });

      for (const [key, label, cls] of GRADES) {
        legend.append(el(`span.ctchip.${cls}`, { text: `${label}${key === "AA" ? ` ≥${AA_TEXT}` : key === "仅大字" ? ` ≥${AA_LARGE}` : ""}` }));
      }
      legend.append(el("span.ctchip.is-empty", { text: "透明" }));

      function paint() {
        const r = state.report;
        grid.replaceChildren();
        verdict.replaceChildren();
        if (!r || !r.cells.length) {
          stats.replaceChildren(statRow("提示", "先选一张图片"));
          return;
        }
        grid.style.setProperty("--cols", String(r.cols));
        const useWhite = state.text === "white";
        for (const c of r.cells) {
          const ratio = useWhite ? c.white : c.black;
          const grade = c.count ? gradeOf(ratio) : "透明";
          const cls = grade === "AAA" ? "is-aaa" : grade === "AA" ? "is-aa" : grade === "仅大字" ? "is-large" : grade === "透明" ? "is-empty" : "is-bad";
          const cell = el(`div.ctcell.${cls}`);
          cell.title = c.count
            ? `第 ${c.col + 1} 列第 ${c.row + 1} 行 · ${useWhite ? "白字" : "黑字"} ${ratio.toFixed(1)}:1 · ${grade}（白 ${c.white.toFixed(1)} / 黑 ${c.black.toFixed(1)}）`
            : "这一格全透明";
          if (c.count) cell.append(el("b.ctval", { text: ratio.toFixed(1) }));
          grid.append(cell);
        }

        const mine = useWhite ? r.white : r.black;
        const other = useWhite ? r.black : r.white;
        const n = mine.cells || 1;
        stats.replaceChildren(
          statRow("网格", `${r.cols} × ${r.rows} 格（采样 ${r.width}×${r.height}）`),
          statRow("看的是", useWhite ? "每格最亮的像素" : "每格最暗的像素"),
          statRow("能放正文", `${mine.passAA} / ${n} 格（${Math.round((mine.passAA / n) * 100)}%）`),
          statRow("能放大字", `${mine.passLarge} / ${n} 格（≥${AA_LARGE}:1）`),
          statRow("能到 AAA", `${mine.passAAA} / ${n} 格（≥7:1）`),
          statRow("最差一格", `${mine.worst.toFixed(1)}:1`),
          statRow("最稳一格", `${mine.best.toFixed(1)}:1`),
          statRow("另一种颜色", `${other.passAA} / ${n} 格能放正文`),
        );
        for (const line of verdictOf(r)) verdict.append(el("p.hint", { text: line }));
      }

      async function read() {
        const doc = ws.doc;
        if (!doc) {
          state.report = null;
          paint();
          return;
        }
        try {
          const k = Math.min(1, SAMPLE_MAX / Math.max(doc.width, doc.height));
          const w = Math.max(1, Math.round(doc.width * k));
          const h = Math.max(1, Math.round(doc.height * k));
          const canvas = makeCanvas(w, h);
          const ctx = ctx2d(canvas);
          ctx.drawImage(doc.source, 0, 0, w, h);
          const img = ctx.getImageData(0, 0, w, h);
          state.report = analyze(img.data, w, h, { cols: GRID_COLS, rows: GRID_ROWS });
        } catch (err) {
          state.report = null;
          ws.toast(`读不了这张图：${err.message || err}`, { type: "error" });
        }
        paint();
      }

      const exportBtn = primaryBtn("导出体检报告", () => {
        const r = state.report;
        if (!r || !r.cells.length) {
          ws.toast("先选一张图片", { type: "error" });
          return;
        }
        const lines = [
          `文件：${ws.doc.file?.name || "image"}`,
          `尺寸：${ws.doc.width}×${ws.doc.height}（按 ${r.width}×${r.height} 采样）`,
          `网格：${r.cols} × ${r.rows}`,
          `白字：正文 ${r.white.passAA} 格 / 大字 ${r.white.passLarge} 格 / AAA ${r.white.passAAA} 格，最差 ${r.white.worst.toFixed(2)}:1，最稳 ${r.white.best.toFixed(2)}:1`,
          `黑字：正文 ${r.black.passAA} 格 / 大字 ${r.black.passLarge} 格 / AAA ${r.black.passAAA} 格，最差 ${r.black.worst.toFixed(2)}:1，最稳 ${r.black.best.toFixed(2)}:1`,
          "",
          "结论：",
          ...verdictOf(r).map((s) => `- ${s.replace(/\*\*/g, "")}`),
          "",
          "逐格（列 行 | 白字 | 黑字 | 该用哪个）：",
          ...r.cells
            .filter((c) => c.count)
            .map((c) => `${c.col + 1} ${c.row + 1} | ${c.white.toFixed(2)}:1 | ${c.black.toFixed(2)}:1 | ${c.pick === "white" ? "白字" : "黑字"}`),
        ];
        const base = stripExt(baseName(ws.doc.file?.name || "image")) || "image";
        download(new Blob([lines.join("\n")], { type: "text/plain;charset=utf-8" }), `${base}-contrast.txt`);
        ws.toast("报告已导出");
      });

      const againBtn = ghostBtn("重新量一遍", () => read());

      const onImage = () => read();
      const off1 = ws.on("load", onImage);
      const off2 = ws.on("select", onImage);
      read();

      return {
        nodes: [
          group("看哪种字", colorBox, hint("白字怕亮背景、黑字怕暗背景，所以同一个位置换个颜色结论就变。两栏都看一遍再定。")),
          group("逐格对比度", grid, legend, hint("格子里是这一格最坏情况的对比度。绿能放正文，黄只够大字，红不合格。")),
          group("统计", stats),
          group("结论", verdict),
          group("带走", exportBtn, againBtn, hint("报告里带逐格读数，可以拿去跟设计对账。")),
          group(
            "怎么算的",
            hint(
              "对比度 = (亮 + 0.05) / (暗 + 0.05)，范围 1:1 到 21:1。亮度按 WCAG 的 sRGB 线性化加权算：" +
                "0.2126 红 + 0.7152 绿 + 0.0722 蓝 —— 不是平均灰度，也不是 HSL 的 L。绿色权重是红色的三倍多，" +
                "所以纯绿比纯红亮得多，用平均灰度算会系统性低估。" +
                `正文的 AA 线是 ${AA_TEXT}:1，大字（≥24px 或 ≥19px 粗体）是 ${AA_LARGE}:1，AAA 是 7:1。` +
                "有意思的是：一块**均匀**的底色总能放下一种颜色 —— 白字与黑字打平的那点约 4.58:1，仍然过 AA。" +
                "所以「不合格」只会出现在一格里有明暗混杂的时候，那正是该加底衬或者挪位置的地方。",
            ),
          ),
        ],
        dispose() {
          off1();
          off2();
        },
      };
    },
  };
}
