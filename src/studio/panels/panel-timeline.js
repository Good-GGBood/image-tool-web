// 时间线排序：读每张图的拍摄时间，按时间重排底部列表。
//
// 为什么值得单独一个工具：列表顺序是所有多图工具的输入 ——
// 联系表按顺序编号、动图按顺序当帧、拼接按顺序摆、装订按顺序切页。
// 拖进来的顺序常常是文件名顺序，而用户要的是拍摄顺序。
//
// 它只改列表顺序，不动像素、不进撤销栈（见 workspace.js 的 reorderDocs）。

import { inspectFile } from "../../core/exif.js";
import { SOURCE_LABEL, buildTimeline, captureFromFields, formatGap, orderFor } from "../../core/timeline.js";
import { el } from "../../ui/dom.js";
import { ghostBtn, group, hint, primaryBtn, statRow } from "../controls.js";

const LIST_MAX = 12;

export function timelinePanel(ws) {
  return {
    title: "时间线排序",
    desc: "按拍摄时间排列图片。联系表、动图和拼接会沿用新顺序。时间按本机时区显示。",
    build() {
      const stats = el("div.stats");
      const list = el("div.stats");
      const note = el("div.hint");
      const cache = new WeakMap();
      let active = null;
      let rows = [];

      const msg = (text) => {
        stats.replaceChildren(statRow("提示", text));
        list.replaceChildren();
        note.textContent = "";
      };

      async function read() {
        active?.abort();
        active = new AbortController();
        const { signal } = active;
        const docs = ws.docs.slice();
        rows = [];
        ascBtn.disabled = descBtn.disabled = true;
        againBtn.disabled = !docs.length;
        if (!docs.length) {
          msg("左边还没有图。拖几张进来，或者先把相机里的照片导进来。");
          return;
        }
        msg("正在读时间…");
        const items = [];
        for (const doc of docs) {
          let row = cache.get(doc);
          if (!row) {
            const file = doc.file;
            let capture = null;
            try {
              const info = await inspectFile(file, signal);
              if (signal.aborted) return;
              capture = captureFromFields(info.fields);
            } catch {
              if (signal.aborted) return;
            }
            // 只缓存排序用的小对象，避免把整批原文件再留一份在 JS 堆中。
            row = { name: file?.name || doc.name || "未命名", capture, lastModified: file?.lastModified, size: file?.size };
            cache.set(doc, row);
          }
          items.push(row);
        }
        if (signal.aborted) return;
        ascBtn.disabled = descBtn.disabled = docs.length < 2;
        const { rows: built, order, stats: s } = buildTimeline(items);
        rows = built;
        let longest = "—";
        if (s.biggest) {
          const { at, ms } = s.biggest;
          const before = order[at - 1];
          const after = order[at];
          longest = formatGap(ms) + "（列表 #" + (before + 1) + " 与 #" + (after + 1) + "）";
        }
        stats.replaceChildren(
          statRow("张数", `${s.count} 张`),
          statRow("含 EXIF 时间", `${s.fromExif} 张`),
          statRow("采用文件时间", `${s.timed - s.fromExif} 张`),
          statRow("带时区", `${s.exact} 张`),
          statRow("时间跨度", s.spanMs ? formatGap(s.spanMs) : "—"),
          statRow("最大间隔", longest),
          statRow("同一秒", s.sameSecond ? `${s.sameSecond} 处` : "没有"),
        );

        const shown = rows.slice(0, LIST_MAX);
        list.replaceChildren(
          ...shown.map((r, i) =>
            statRow(
              `#${i + 1} ${r.name}`,
              `${r.text} · ${SOURCE_LABEL[r.source] ?? r.source}${r.exact ? "" : r.source === "file" ? "" : "（无时区）"}`,
            ),
          ),
        );
        note.textContent =
          rows.length > LIST_MAX
            ? `只列前 ${LIST_MAX} 张，一共 ${rows.length} 张。排序按钮作用于全部。`
            : s.fromExif === 0
              ? "这批图里没有 EXIF 拍摄时间，只能按文件修改时间排 —— 拷过、编辑过的文件这个时间会变。"
              : "";
      }

      function apply(desc) {
        if (!ws.docs.length) {
          ws.toast("左边还没有图");
          return;
        }
        const changed = ws.reorderDocs(orderFor(rows, { desc }));
        ws.toast(changed ? (desc ? "已按时间倒序排好" : "已按时间正序排好") : "顺序已经是对的", {
          type: changed ? "ok" : "info",
        });
      }

      const ascBtn = primaryBtn("按时间正序", () => apply(false));
      const descBtn = ghostBtn("按时间倒序", () => apply(true));
      const againBtn = ghostBtn("重新读取", () => {
        for (const doc of ws.docs) cache.delete(doc);
        void read();
      });

      ascBtn.dataset.ownState = "1";
      const offLoad = ws.on("load", () => void read());
      const offDocs = ws.on("docs", () => void read());

      void read();

      return {
        nodes: [
          group("来源", hint("按拍摄、数字化、修改和文件时间的顺序取值。EXIF 缺少时区时按本机时区解释。")),
          group("读数", stats),
          group("顺序", list, note),
          group("重排", ascBtn, descBtn, againBtn, hint("只改列表顺序，不动像素、不进撤销栈；当前选中的那张跟着走。")),
        ],
        dispose() {
          active?.abort();
          offLoad();
          offDocs();
        },
      };
    },
  };
}
