// JPEG 重编码：浏览器编 JPEG 只有基线一条路，同一质量下 mozjpeg 能小两三成。
// 这里把几档质量各编一遍，每一档都跟"浏览器同质量"比 —— 不同质量互比没有意义。

import { codecTask } from "../codec-task.js";
import { formatBytes, stripExt, baseName } from "../../core/format.js";
import { el } from "../../ui/dom.js";
import { group, primaryBtn, hint, statRow } from "../controls.js";
import { download, currentCanvas } from "../workspace.js";

const NOTE =
  "mozjpeg 会算最优哈夫曼表、写渐进式、在量化表上做 trellis 搜索。中低质量下同样观感能小两三成；" +
  "质量 85 往上它就开始白忙，体积甚至会超过浏览器。";

const SLOW_NOTE = "四档质量分别与浏览器编码对比。计算时可以取消，关闭面板也会终止任务。";

/** 每档省下的百分比，负数表示 mozjpeg 更大 */
function saved(moz, browser) {
  return Math.round((moz / browser - 1) * 100);
}

export function jpegPanel(ws) {
  return {
    title: "JPEG 重编码",
    desc: "同一张图按几档质量分别用 mozjpeg 与浏览器各编一遍，看看体积差多少。哪一档合算就点哪一行。",
    build() {
      /** { size:"W × H", rows:[{key,label,quality,moz,browsers,blob}] } */
      let result = null;
      let level = "q75";

      const list = el("div.png-rows");
      const stats = el("div.stats");
      const goBtn = primaryBtn("按这一档下载", () => run());
      const calcBtn = primaryBtn("重新算一遍", () => refresh());

      const task = codecTask(ws, calcBtn, goBtn, syncGo);
      const current = () => result?.rows.find((r) => r.key === level) ?? null;

      function syncGo() {
        const row = current();
        const busy = task.busy();
        goBtn.disabled = !row || busy;
        calcBtn.disabled = !ws.doc;
        goBtn.textContent = row ? `按质量 ${row.label} 下载 · ${formatBytes(row.moz)}` : "按这一档下载";
      }

      function paintRows() {
        if (!result) {
          list.replaceChildren(el("div.hint", { text: "还没有结果。" }));
          return;
        }
        list.replaceChildren(
          el(
            "div.png-row.png-row-head",
            {},
            el("span", { text: "质量" }),
            el("span", { text: "mozjpeg" }),
            el("span", { text: "对浏览器" })
          ),
          ...result.rows.map((r) => {
            const diff = saved(r.moz, r.browser);
            const node = el(
              "button.png-row",
              {
                type: "button",
                "aria-pressed": r.key === level ? "true" : "false",
                onclick: () => {
                  level = r.key;
                  for (const n of list.querySelectorAll(".png-row:not(.png-row-head)"))
                    n.setAttribute("aria-pressed", "false");
                  node.setAttribute("aria-pressed", "true");
                  paintStats();
                  syncGo();
                },
              },
              el("span.png-row-name", { text: r.label }),
              el("span.png-row-size", { text: formatBytes(r.moz) }),
              // el() 的 class 属性是整串覆盖，涨跌色只能写进 tag
              el(`span.png-row-delta${diff < 0 ? ".is-good" : diff > 0 ? ".is-bad" : ""}`, {
                text: `${diff > 0 ? "+" : ""}${diff}%`,
              })
            );
            return node;
          })
        );
      }

      function paintStats() {
        const row = current();
        if (!result || !row) {
          stats.replaceChildren(statRow("提示", ws.doc ? "点击「重新算一遍」进行比较" : "先选一张图片"));
          return;
        }
        const diff = saved(row.moz, row.browser);
        const line = statRow("对浏览器同质量", diff < 0 ? formatBytes(row.browser - row.moz) : "没省");
        line.querySelector("b").className = diff < 0 ? "is-good" : "is-bad";
        stats.replaceChildren(
          statRow("浏览器同质量", formatBytes(row.browser)),
          statRow("mozjpeg", formatBytes(row.moz)),
          line,
          statRow("输出尺寸", result.size)
        );
      }

      async function refresh() {
        if (task.busy()) {
          task.cancel();
        } else if (ws.doc) {
          result = null;
          list.replaceChildren(hint("正在比较各档体积…"));
          stats.replaceChildren();
          await task.start("jpeg", () => currentCanvas(ws), value => { result = value; });
        }
        paintRows();
        paintStats();
        syncGo();
      }

      function run() {
        const row = current();
        if (!row || !ws.doc || task.busy()) return;
        const base = stripExt(baseName(ws.doc.file?.name || "image")) || "image";
        download(row.blob, `${base}-mozjpeg-q${row.label}.jpg`);
        ws.toast(`已导出 ${formatBytes(row.moz)}`);
      }

      // 工作区在更换图片时重建面板。旧面板销毁后不应继续计算。
      paintRows();
      paintStats();
      syncGo();
      if (ws.doc) refresh();

      return {
        nodes: [
          group("体积对比", list, calcBtn),
          group("结果", stats),
          group("带走", goBtn, hint(SLOW_NOTE), hint(NOTE)),
        ],
        dispose: task.cancel,
      };
    },
  };
}
