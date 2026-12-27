// 多图色彩一致性：把列表里所有图放一起量，谁偏、偏在哪一项、偏多少。
//
// 为什么值得单独一个工具：「色调匹配」是「把一张图的调子套到另一张上」，需要你先知道该拿哪张当参考。
// 一批图（同一个场景连拍、同一套商品图、同一个模板出的十张海报）通常没有"参考图"，
// 问题也不是"哪张离参考最远"，而是"这批里哪张跟其他不一样"。那就是一致性问题，不是匹配问题。
//
// 面板只做诊断，不改任何一张图：找出离群那张之后，用「色调匹配」把它拉回来或者单独重出。
// 这里不改，是因为"把一批图强行拉成一样"会毁掉有意的差异（黄昏那张本来就该更暖）。

import { METRICS, MIN_DOCS, OUTLIER_Z, compare, readStats, verdictOf } from "../../core/consistency.js";
import { baseName, formatBytes, stripExt } from "../../core/format.js";
import { makeCanvas, ctx2d } from "../../core/encode.js";
import { el } from "../../ui/dom.js";
import { ghostBtn, group, hint, primaryBtn, statRow } from "../controls.js";
import { download } from "../workspace.js";

/** 统计用的采样边长：一张 4000×3000 缩到 256² 只有 1/180 的像素，均值统计足够稳 */
const SAMPLE = 256;

/** 表格里最多列这么多行，再多就只给结论（报告拿全份） */
const MAX_ROWS = 24;

export function consistencyPanel(ws) {
  return {
    title: "多图色彩一致性",
    desc: "把列表里所有图的亮度、反差、饱和、色温、色偏放一起比，用中位数 + MAD 找出跟这批不一样的那张。只诊断，不改图。",
    build() {
      const stats = el("div.stats");
      const table = el("div.ctable");
      const note = el("div.hint");
      let report = null;
      let scanned = 0;

      function readDoc(doc) {
        const w = Math.min(SAMPLE, doc.width);
        const h = Math.min(SAMPLE, doc.height);
        const c = makeCanvas(w, h);
        const ctx = ctx2d(c);
        ctx.drawImage(doc.source, 0, 0, w, h);
        return readStats(ctx.getImageData(0, 0, w, h).data, w, h);
      }

      function run() {
        report = null;
        const docs = (ws.docs || []).filter((d) => d.source && d.width && d.height);
        if (docs.length < MIN_DOCS) {
          scanned = docs.length;
          refresh();
          return;
        }
        ws.status.show(`正在量 ${docs.length} 张…`);
        try {
          const rows = docs.map((d) => ({
            name: d.file?.name || "未命名",
            stats: readDoc(d),
          }));
          report = compare(rows);
          scanned = docs.length;
          ws.status.done(`量完 ${docs.length} 张`);
        } catch (err) {
          ws.toast(`量不出来：${err.message || err}`, { type: "error", ttl: 5000 });
          ws.status.error("统计失败");
        }
        refresh();
      }

      /** 一行一个读数：名字 + 五个数值 + 最偏离的那一格标出来 */
      function rowEl(row) {
        const box = el("div.ct-row" + (row.score >= OUTLIER_Z ? ".is-bad" : ""));
        box.append(el("span.ct-name", { text: row.name, title: row.name }));
        for (const m of METRICS) {
          const z = row.dev[m.key];
          const bad = Math.abs(z) >= OUTLIER_Z;
          const digits = m.key === "sat" ? 0 : 1;
          const text = m.key === "sat" ? `${(row.values[m.key] * 100).toFixed(0)}%` : row.values[m.key].toFixed(digits);
          box.append(el("span.ct-cell" + (bad ? ".is-bad" : ""), { text, title: `${m.label}：${z >= 0 ? "+" : ""}${z.toFixed(1)}σ` }));
        }
        box.append(el("span.ct-score", { text: `${row.score.toFixed(1)}σ` }));
        return box;
      }

      function refresh() {
        const docs = (ws.docs || []).filter((d) => d.source && d.width && d.height);
        if (!docs.length) {
          stats.replaceChildren(statRow("提示", "先往底部列表里加图"));
          table.replaceChildren();
          note.textContent = "";
          return;
        }
        if (docs.length < MIN_DOCS) {
          stats.replaceChildren(
            statRow("图片数", String(docs.length)),
            statRow("说明", `至少 ${MIN_DOCS} 张才能比`),
          );
          table.replaceChildren();
          note.textContent = `现在只有 ${docs.length} 张。一致性是「彼此」的事，单张没有参照。`;
          return;
        }
        if (!report) {
          stats.replaceChildren(statRow("提示", "正在统计…"));
          table.replaceChildren();
          return;
        }
        stats.replaceChildren(
          statRow("图片数", `${report.count} 张（已量 ${scanned}）`),
          statRow("判据", `五项读数 · 偏离中位数 ≥ ${OUTLIER_Z}σ 才算离群`),
          statRow("结论", report.consistent ? "一致" : `有 ${report.rows.filter((r) => r.score >= OUTLIER_Z).length} 张离群`),
          statRow("最离谱", report.worst ? `${report.worst.name}（${report.worst.score.toFixed(1)}σ）` : "没有"),
        );

        const head = el("div.ct-row.ct-head");
        head.append(el("span.ct-name", { text: "文件" }));
        for (const m of METRICS) head.append(el("span.ct-cell", { text: m.label }));
        head.append(el("span.ct-score", { text: "最大偏离" }));
        const body = report.rows.slice(0, MAX_ROWS).map(rowEl);
        const more = report.rows.length > MAX_ROWS ? [el("div.hint", { text: `只列前 ${MAX_ROWS} 张，完整表在导出的报告里。` })] : [];
        table.replaceChildren(head, ...body, ...more);
        const text = verdictOf(report).join("");
        note.textContent = text;
      }

      const saveBtn = primaryBtn("导出报告", () => {
        if (!report) {
          ws.toast(`先加至少 ${MIN_DOCS} 张图`);
          return;
        }
        const fmt = (key, v) => (key === "sat" ? `${(v * 100).toFixed(1)}%` : v.toFixed(2));
        const lines = [
          `图片数：${report.count}`,
          `判据：五项读数，偏离中位数 ≥ ${OUTLIER_Z}σ 记为离群（中位数 + MAD，1.4826 归一）`,
          "",
          "读数（★ = 离群项，括号里是偏离多少个 σ）：",
          ...report.rows.map((r) => {
            const cells = METRICS.map((m) => {
              const bad = Math.abs(r.dev[m.key]) >= OUTLIER_Z;
              return `${bad ? "★" : " "}${m.label} ${fmt(m.key, r.values[m.key])}(${r.dev[m.key].toFixed(1)}σ)`;
            });
            return `  ${r.name}  ${cells.join("  ")}`;
          }),
          "",
          "中位数 / 稳健标准差：",
          ...METRICS.map((m) => `  ${m.label}  中位 ${fmt(m.key, report.medians[m.key])}  1σ ${fmt(m.key, report.spreads[m.key])}`),
          "",
          "结论：",
          ...verdictOf(report).map((v) => `- ${v}`),
        ];
        const blob = new Blob([lines.join("\n") + "\n"], { type: "text/plain;charset=utf-8" });
        const base = stripExt(baseName(ws.doc?.file?.name || "batch")) || "batch";
        download(blob, `${base}-consistency.txt`);
        ws.status.done(`已导出报告 · ${formatBytes(blob.size)}`);
      });
      const againBtn = ghostBtn("重新统计", () => run());

      const onDocs = () => run();
      const offLoad = ws.on("load", onDocs);
      const offDocs = ws.on("docs", onDocs);

      run();

      return {
        nodes: [
          group("读数", stats, note),
          group(
            "逐张对照",
            hint("★ 标的是离群的那一项。悬浮单元格能看到具体偏离多少个 σ。"),
            table,
          ),
          group("带走", saveBtn, againBtn, hint("报告里带完整表、中位数与稳健标准差，可以直接发给别人核对。")),
          group(
            "怎么读",
            hint(
              "五项分别是：亮度（曝光基准）、反差（亮度标准差）、饱和（HSV 的 S 均值）、色温 b*（黄蓝轴，正=暖）、" +
                "色偏 a*（红绿轴，正=偏红）。它们都是「平均」级别的量，跟画面内容无关，所以不同题材也能放一起比。" +
                "判偏离用中位数 + MAD 而不是均值 + 标准差：一批里只要有一张离谱，均值就会被它拖走，于是最离谱的那张反而显得正常。" +
                "这个工具只告诉你谁不一样，不替你改 —— 黄昏那张本来就该更暖。",
            ),
          ),
        ],
        dispose() {
          offLoad();
          offDocs();
        },
      };
    },
  };
}
