// PNG 瘦身：浏览器自带的 PNG 编码器只有一条路，体积降不下来。
// 这里把几种重编码档位都算一遍，把体积摆出来让人自己挑。

import { codecTask } from "../codec-task.js";
import { formatBytes, formatPct, stripExt, baseName } from "../../core/format.js";
import { el } from "../../ui/dom.js";
import { group, primaryBtn, ghostBtn, hint, statRow } from "../controls.js";
import { download, currentCanvas } from "../workspace.js";

const NOTE = "PNG 是无损格式，压不动就真的压不动。截图、图标、纯 UI 能降不少；照片本来就该用 JPEG。";

const SQUEEZE_NOTE =
  "再压一次是无损的 oxipng，只换滤波与 zlib 策略，像素不动。它在大图上要跑十几秒，所以只在你点的时候跑。";

export function pngPanel(ws) {
  return {
    title: "PNG 瘦身",
    desc: "把当前画布的重编码档位与浏览器标准 PNG 比较，也可以核对所选档与导入文件的实际体积差。",
    build() {
      /** { size:"W × H", original:number(字节), rows:[{key,label,size,blob}] } */
      let result = null;
      let level = "lossless";

      const list = el("div.png-rows");
      const stats = el("div.stats");
      const goBtn = primaryBtn("按这一档下载", () => run());
      const calcBtn = primaryBtn("重新算一遍", () => refresh());
      const squeezeBtn = ghostBtn("再用 oxipng 压一次", () => squeeze());

      const task = codecTask(ws, calcBtn, goBtn, syncGo);
      const current = () => result?.rows.find((r) => r.key === level) ?? null;

      function syncGo() {
        const row = current();
        const busy = task.busy();
        goBtn.disabled = !row || busy;
        calcBtn.disabled = !ws.doc;
        goBtn.textContent = row ? `按「${row.label}」下载 · ${formatBytes(row.size)}` : "按这一档下载";
        squeezeBtn.disabled = !current() || busy;
      }

      function paintRows() {
        if (!result) {
          list.replaceChildren(el("div.hint", { text: "还没有结果。" }));
          return;
        }
        const base = result.original;
        list.replaceChildren(
          el(
            "div.png-row.png-row-head",
            {},
            el("span", { text: "档位" }),
            el("span", { text: "体积" }),
            el("span", { text: "较基准" })
          ),
          ...result.rows.map((r) => {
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
              el("span.png-row-size", { text: formatBytes(r.size) }),
              // el() 的 class 属性是整串覆盖，涨跌色只能写进 tag
              el(`span.png-row-delta${r.size < base ? ".is-good" : r.size > base ? ".is-bad" : ""}`, {
                text: (r.size > base ? "+" : "") + formatPct(r.size / base - 1),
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
        const importedBytes = ws.doc?.file?.size || 0;
        const change = !importedBytes || row.size === importedBytes ? "不变"
          : (row.size > importedBytes ? "增加 " : "减少 ") + formatPct(Math.abs(row.size / importedBytes - 1));
        stats.replaceChildren(
          ...(importedBytes ? [statRow("导入文件", formatBytes(importedBytes))] : []),
          statRow("标准 PNG 基准", formatBytes(result.original)),
          statRow("选中档", `${row.label} · ${formatBytes(row.size)}`),
          ...(importedBytes ? [statRow("较导入文件", change)] : []),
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
          await task.start("png", () => currentCanvas(ws), value => { result = value; });
        }
        paintRows();
        paintStats();
        syncGo();
      }

      function run() {
        const row = current();
        if (!row || !ws.doc || task.busy()) return;
        const base = stripExt(baseName(ws.doc.file?.name || "image")) || "image";
        download(row.blob, `${base}-${row.key === "lossless" ? "min" : row.key}.png`);
        ws.toast(`已导出 ${formatBytes(row.size)}`);
      }

      /**
       * oxipng 那一道单独走：它在大图上要十几秒，绝不能塞进 refresh 的循环里 ——
       * 四档一起跑会卡到人以为死机。这里只处理当前选中的那一档，跑完替换该档。
       */
      async function squeeze() {
        const row = current();
        if (!row || task.busy()) return;
        await task.start("oxipng", () => row.blob, blob => {
          if (blob.size >= row.size) {
            ws.toast("重压后没有变小，已保留原来的文件。");
            return;
          }
          ws.toast("又省了 " + formatBytes(row.size - blob.size));
          row.blob = blob;
          row.size = blob.size;
          paintRows();
          paintStats();
        });
      }

      // 工作区在更换图片时重建面板。旧面板销毁后不应继续计算。
      paintRows();
      paintStats();
      syncGo();
      if (ws.doc) refresh();

      return {
        nodes: [
          group("体积对比", list, calcBtn),
          group("再压一次", squeezeBtn, hint(SQUEEZE_NOTE)),
          group("结果", stats),
          group("带走", goBtn, hint(NOTE)),
        ],
        dispose: task.cancel,
      };
    },
  };
}
