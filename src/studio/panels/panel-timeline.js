// 时间线排序：读每张图的拍摄时间，按时间重排底部列表。
//
// 为什么值得单独一个工具：列表顺序是所有多图工具的输入 ——
// 联系表按顺序编号、动图按顺序当帧、拼接按顺序摆、装订按顺序切页。
// 拖进来的顺序常常是文件名顺序，而用户要的是拍摄顺序。
//
// 它只改列表顺序，不动像素、不进撤销栈（见 workspace.js 的 reorderDocs）。

import { SOURCE_LABEL, buildTimeline, formatGap, orderFor } from "../../core/timeline.js";
import { el } from "../../ui/dom.js";
import { ghostBtn, group, hint, primaryBtn, statRow } from "../controls.js";

const LIST_MAX = 12;

export function timelinePanel(ws) {
  return {
    title: "时间线排序",
    desc: "读每张图的拍摄时间（EXIF），按时间把底部列表重排 —— 联系表、动图、拼接都按这个顺序走。",
    build() {
      const stats = el("div.stats");
      const list = el("div.stats");
      const note = el("div.hint");
      const cache = new WeakMap();
      let alive = true;
      let rows = [];

      const msg = (text) => {
        stats.replaceChildren(statRow("提示", text));
        list.replaceChildren();
        note.textContent = "";
      };

      async function read() {
        const docs = ws.docs;
        if (!docs.length) {
          rows = [];
          msg("左边还没有图。拖几张进来，或者先把相机里的照片导进来。");
          return;
        }
        msg("正在读时间…");
        const items = [];
        for (const doc of docs) {
          let row = cache.get(doc);
          if (!row) {
            const file = doc.file;
            let buffer = null;
            try {
              buffer = await file.arrayBuffer();
            } catch {
              buffer = null;
            }
            row = { name: file?.name || doc.name || "未命名", buffer, lastModified: file?.lastModified, size: file?.size };
            cache.set(doc, row);
          }
          items.push(row);
        }
        if (!alive) return;
        const { rows: built, stats: s } = buildTimeline(items);
        rows = built;
        stats.replaceChildren(
          statRow("张数", `${s.count} 张`),
          statRow("有拍摄时间", `${s.timed} 张${s.timed < s.count ? `（${s.count - s.timed} 张退回文件时间）` : ""}`),
          statRow("带时区", s.exact ? `${s.exact} 张` : "都没有（按本机时间读）"),
          statRow("时间跨度", s.spanMs ? formatGap(s.spanMs) : "—"),
          statRow("最大间隔", s.biggest ? `${formatGap(s.biggest.ms)}（第 ${s.biggest.at} 与第 ${s.biggest.at + 1} 张之间）` : "—"),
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
        if (changed) void read();
      }

      const ascBtn = primaryBtn("按时间正序", () => apply(false));
      const descBtn = ghostBtn("按时间倒序", () => apply(true));
      const againBtn = ghostBtn("重新读取", () => {
        for (const doc of ws.docs) cache.delete(doc);
        void read();
      });

      const offLoad = ws.on("load", () => void read());
      const offDocs = ws.on("docs", () => void read());

      void read();

      return {
        nodes: [
          group("来源", hint("EXIF 拍摄时间优先；没有就退到数字化时间、修改时间，最后退到文件时间。")),
          group("读数", stats),
          group("顺序", list, note),
          group("重排", ascBtn, descBtn, againBtn, hint("只改列表顺序，不动像素、不进撤销栈；当前选中的那张跟着走。")),
        ],
        dispose() {
          alive = false;
          offLoad();
          offDocs();
        },
      };
    },
  };
}
