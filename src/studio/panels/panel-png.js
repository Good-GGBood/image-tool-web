// PNG 瘦身：浏览器自带的 PNG 编码器只有一条路，体积降不下来。
// 这里把几种重编码档位都算一遍，把体积摆出来让人自己挑。

import { outputSize } from "../../core/transform.js";
import { encodePngOptimized, squeezePng, LEVELS } from "../../core/png.js";
import { encodeCanvas } from "../../core/encode.js";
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
    desc: "同一张图重编码几遍，把体积摆出来。哪一档合算就点哪一行。",
    build() {
      /** { size:"W × H", original:number(字节), rows:[{key,label,size,blob}] } */
      let result = null;
      let busy = false;
      let level = "lossless";

      const list = el("div.png-rows");
      const stats = el("div.stats");
      const goBtn = primaryBtn("按这一档下载", () => run());
      const calcBtn = primaryBtn("重新算一遍", () => refresh());
      const squeezeBtn = ghostBtn("再用 oxipng 压一次", () => squeeze());

      const current = () => result?.rows.find((r) => r.key === level) ?? null;

      function syncGo() {
        const row = current();
        goBtn.disabled = !row || busy;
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
            el("span", { text: "变化" })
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
                text: formatPct(r.size / base - 1),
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
        stats.replaceChildren(
          statRow("原图", formatBytes(result.original)),
          statRow("选中档", `${row.label} · ${formatBytes(row.size)}`),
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
        list.replaceChildren(el("div.hint", { text: "正在重编码…" }));
        ws.status.show("正在重编码 PNG…");
        try {
          const out = outputSize(ws.state);
          const canvas = currentCanvas(ws);
          // 浏览器自带编码器的结果当基准。这里不能写 canvas.toBlob ——
          // currentCanvas 给的是 OffscreenCanvas，它只有 convertToBlob。
          const original = await encodeCanvas(canvas, { format: "png" });
          const rows = [];
          for (const lv of LEVELS) {
            const res = await encodePngOptimized(canvas, { colors: lv.colors });
            rows.push({ ...lv, size: res.blob.size, blob: res.blob });
          }
          result = { size: `${out.width} × ${out.height}`, original: original.size, rows };
          paintRows();
          paintStats();
          syncGo();
          ws.status.done("算好了");
        } catch (err) {
          ws.toast(`重编码失败：${err.message}`, { type: "error" });
          ws.status.error("重编码失败");
        } finally {
          busy = false;
          syncGo();
        }
      }

      function run() {
        const row = current();
        if (!row) return;
        const base = stripExt(baseName(ws.doc.file?.name || "image")) || "image";
        download(row.blob, `${base}-${row.key === "lossless" ? "min" : row.key}.png`);
        ws.status.done(`已导出 ${formatBytes(row.size)}`);
      }

      /**
       * oxipng 那一道单独走：它在大图上要十几秒，绝不能塞进 refresh 的循环里 ——
       * 四档一起跑会卡到人以为死机。这里只处理当前选中的那一档，跑完替换该档。
       */
      async function squeeze() {
        const row = current();
        if (!row || busy) return;
        busy = true;
        syncGo();
        ws.status.show("正在用 oxipng 重压…");
        try {
          const before = row.size;
          const blob = await squeezePng(row.blob, { level: 2 });
          row.blob = blob;
          row.size = blob.size;
          paintRows();
          paintStats();
          const saved = before - blob.size;
          ws.status.done(saved > 0 ? `又省了 ${formatBytes(saved)}` : "这一张没得省了");
        } catch (err) {
          ws.toast(`oxipng 重压失败：${err.message}`, { type: "error" });
          ws.status.error("重压失败");
        } finally {
          busy = false;
          syncGo();
        }
      }

      // 只跟换图和换选中的图。preview 每拖一下滑杆就响一次，
      // 四档量化跑一遍要一两秒 —— 改了参数点「重新算一遍」。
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
          group("再压一次", squeezeBtn, hint(SQUEEZE_NOTE)),
          group("结果", stats),
          group("带走", goBtn, hint(NOTE)),
        ],
        dispose() {
          off1();
          off2();
        },
      };
    },
  };
}
