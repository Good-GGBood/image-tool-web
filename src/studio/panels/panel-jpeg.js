// JPEG 重编码：浏览器编 JPEG 只有基线一条路，同一质量下 mozjpeg 能小两三成。
// 这里把几档质量各编一遍，每一档都跟"浏览器同质量"比 —— 不同质量互比没有意义。

import { outputSize } from "../../core/transform.js";
import { encodeCanvas } from "../../core/encode.js";
import { encodeJpegMozjpeg, QUALITIES } from "../../core/jpeg.js";
import { formatBytes, stripExt, baseName } from "../../core/format.js";
import { el } from "../../ui/dom.js";
import { group, primaryBtn, hint, statRow } from "../controls.js";
import { download, currentCanvas } from "../workspace.js";

const NOTE =
  "mozjpeg 会算最优哈夫曼表、写渐进式、在量化表上做 trellis 搜索。中低质量下同样观感能小两三成；" +
  "质量 85 往上它就开始白忙，体积甚至会超过浏览器。";

const SLOW_NOTE =
  "四档等于把同一张图编八遍（浏览器四遍、mozjpeg 四遍）。600 万像素实测整轮约 4 秒，" +
  "期间界面会顿 —— mozjpeg 的 wasm 是同步调用的，让不出主线程。";

/** 每档之间让出一次主线程，好让"正在编码"这几个字真的画出来 */
const tick = () => new Promise((r) => setTimeout(r, 0));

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
      let busy = false;
      let level = "q75";

      const list = el("div.png-rows");
      const stats = el("div.stats");
      const goBtn = primaryBtn("按这一档下载", () => run());
      const calcBtn = primaryBtn("重新算一遍", () => refresh());

      const current = () => result?.rows.find((r) => r.key === level) ?? null;

      function syncGo() {
        const row = current();
        goBtn.disabled = !row || busy;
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
          stats.replaceChildren(statRow("提示", "先选一张图片"));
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
        if (!ws.doc) {
          result = null;
          paintRows();
          paintStats();
          syncGo();
          return;
        }
        if (busy) return;
        busy = true;
        syncGo();
        list.replaceChildren(el("div.hint", { text: "正在用 mozjpeg 编码…" }));
        ws.status.show("正在用 mozjpeg 编码…");
        try {
          const out = outputSize(ws.state);
          const canvas = currentCanvas(ws);
          const rows = [];
          for (const q of QUALITIES) {
            await tick();
            // 同一张画布、同一个质量，两边各编一次。差出来的全是编码器的功劳，
            // 跟缩放、质量刻度无关。currentCanvas 给的是 OffscreenCanvas，
            // 只有 convertToBlob，所以走 encodeCanvas 而不是 canvas.toBlob。
            const browsers = await encodeCanvas(canvas, { format: "jpeg", quality: q.quality / 100 });
            const blob = await encodeJpegMozjpeg(canvas, q.quality);
            rows.push({ ...q, browser: browsers.size, moz: blob.size, blob });
          }
          result = { size: `${out.width} × ${out.height}`, rows };
          paintRows();
          paintStats();
          syncGo();
          ws.status.done("算好了");
        } catch (err) {
          ws.toast(`mozjpeg 编码失败：${err.message}`, { type: "error" });
          ws.status.error("编码失败");
        } finally {
          busy = false;
          syncGo();
        }
      }

      function run() {
        const row = current();
        if (!row) return;
        const base = stripExt(baseName(ws.doc.file?.name || "image")) || "image";
        download(row.blob, `${base}-mozjpeg-q${row.label}.jpg`);
        ws.status.done(`已导出 ${formatBytes(row.moz)}`);
      }

      // 只跟换图和换选中的图。preview 每拖一下滑杆就响一次，四档要编八遍。
      const onImage = () => refresh();
      const off1 = ws.on("load", onImage);
      const off2 = ws.on("select", onImage);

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
        dispose() {
          off1();
          off2();
        },
      };
    },
  };
}
