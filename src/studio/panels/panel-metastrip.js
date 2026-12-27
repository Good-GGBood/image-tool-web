// 隐私体检：看出一张图发出去之前会泄露什么，再决定删哪些。
//
// 为什么不是「一键清干净」：
//   相机原图里混着三类信息，价值完全不同 ——
//     GPS、机身序列号、作者        删掉，这是隐私
//     拍摄时间、镜头型号、软件      可能只是想自己留着，发出去不想让人知道
//     朝向、色彩空间、分辨率单位    删了图会躺倒或变色，必须留
//   「全删」会把第三类一起干掉，所以这个面板先分类再动手。
//
// 跟「元数据写回」的分工：那个往文件里写作者/版权，这个往下剥。

import {
  DEFAULT,
  describeStrip,
  inspect,
  isIdentity,
  strip,
  verdict,
} from "../../core/metastrip.js";
import { download } from "../workspace.js";
import { formatBytes } from "../../core/format.js";
import { ghostBtn, group, hint, primaryBtn, statRow } from "../controls.js";
import { el } from "../../ui/dom.js";

/** 删 / 留 两态开关，用 chips 做 —— controls.js 里没有 switchRow。 */
function toggleRow(label, value, onChange) {
  const box = el("div.field");
  // el(tag, props, ...children) —— 第二个参数是 props，不能直接塞子节点。
  // 写成 el("div.field-label", el("span",...)) 的话 span 会被当成 props 展开，节点丢掉，
  // 结果 .field-label > span 空着，探针按文字找控件就一个都找不到。
  box.append(el("div.field-label", {}, el("span", { text: label })));
  const wrap = el("div.chips");
  const btns = ["删", "留"].map((textText, i) => {
    const b = el("button.chip", { type: "button", text: textText });
    b.addEventListener("click", () => {
      const on = i === 0;
      for (const n of btns) n.setAttribute("aria-pressed", String(n === b));
      onChange(on);
    });
    return b;
  });
  // 值 true = 删 = 第一个按钮
  for (const n of btns) n.setAttribute("aria-pressed", String(n === btns[value ? 0 : 1]));
  wrap.append(...btns);
  box.append(wrap);
  box.set = (v) => {
    for (const n of btns) n.setAttribute("aria-pressed", String(n === btns[v ? 0 : 1]));
  };
  return box;
}

export function metaStripPanel(ws) {
  return {
    title: "隐私体检",
    desc: "发图之前先看看它带了什么 —— 相机原图里的 GPS、机身序列号、作者都会跟着走。这里按危险程度分好类，只删你勾的那些。",
    build() {
      const opts = { ...DEFAULT };
      const stats = el("div.stats");
      const listBox = el("div.pmeta");
      const afterBox = el("div.stats");
      const verdictEl = el("div.hint");

      const highRow = toggleRow("删高危：GPS、序列号、作者、拍摄时间", opts.removeHigh, (v) => {
        opts.removeHigh = v;
        draw();
      });
      const midRow = toggleRow("删一般：相机型号、镜头、软件、描述", opts.removeMid, (v) => {
        opts.removeMid = v;
        draw();
      });
      const comRow = toggleRow("删 JPEG 注释段", opts.removeCom, (v) => {
        opts.removeCom = v;
        draw();
      });
      const app13Row = toggleRow("删 Photoshop 资源块", opts.removeApp13, (v) => {
        opts.removeApp13 = v;
        draw();
      });

      // 缓存原始字节 —— 每拖一下滑杆都重读文件太浪费，一张 8MB 的图读一次要几十毫秒
      let cache = { key: null, bytes: null, info: null };

      function keyOf() {
        const d = ws.doc;
        return d ? `${d.file?.name ?? ""}|${d.file?.size ?? 0}|${ws.active}` : null;
      }

      async function loadBytes() {
        const doc = ws.doc;
        if (!doc) return null;
        const key = keyOf();
        if (cache.key === key) return cache;
        const file = doc.file;
        if (!file || typeof file.arrayBuffer !== "function") return null;
        try {
          const bytes = new Uint8Array(await file.arrayBuffer());
          cache = { key, bytes, info: inspect(bytes) };
          return cache;
        } catch {
          return null;
        }
      }

      function rowFor(item, level) {
        const row = el("div.pmeta-row");
        row.append(
          el("span.pmeta-dot", { text: level === "high" ? "●" : level === "mid" ? "○" : "·" }),
          el("span.pmeta-name", { text: item.name }),
        );
        return row;
      }

      async function draw() {
        if (!ws.doc) {
          stats.replaceChildren(statRow("提示", "先选一张图片"));
          listBox.replaceChildren();
          afterBox.replaceChildren();
          verdictEl.textContent = "";
          return;
        }
        verdictEl.textContent = "正在读文件…";
        const got = await loadBytes();
        // 读的时候用户可能已经切图了
        if (got && keyOf() !== got.key) return;
        if (!got) {
          verdictEl.textContent = "这个文件读不出字节，没法体检。";
          stats.replaceChildren(statRow("提示", "读不到原始文件"));
          listBox.replaceChildren();
          afterBox.replaceChildren();
          return;
        }
        const { bytes, info } = got;

        verdictEl.textContent = verdict(info);
        stats.replaceChildren(
          statRow("文件", ws.doc.file?.name ?? "?"),
          statRow("大小", formatBytes(bytes.length)),
          statRow("格式", info.format === "jpeg" ? "JPEG" : info.format === "png" ? "PNG" : "不认识"),
          statRow("可删项", `${info.total} 项`),
        );

        listBox.replaceChildren();
        if (!info.total) {
          listBox.append(el("div.hint", { text: "没发现任何元数据 —— 这张图本来就是干净的。" }));
        } else {
          for (const g of info.groups) {
            listBox.append(
              el("div.pmeta-head", {
                text:
                  g.level === "high"
                    ? "高危 —— 能定位到你或设备"
                    : g.level === "mid"
                      ? "一般 —— 设备与拍摄信息"
                      : "保图 —— 删了会歪或变色",
              }),
            );
            for (const item of g.items) listBox.append(rowFor(item, g.level));
          }
        }

        if (isIdentity(opts)) {
          afterBox.replaceChildren(statRow("结果", "全勾了「留」，导出就是原样"));
        } else {
          const res = strip(bytes, opts);
          const after = inspect(res.bytes);
          afterBox.replaceChildren(
            statRow("将删掉", describeStrip(res)),
            statRow("删后大小", formatBytes(res.bytes.length)),
            statRow("剩下可识别", `${after.total} 项`),
          );
        }
      }

      const exportBtn = primaryBtn("导出干净版", async () => {
        if (!ws.doc) { ws.toast("先选一张图片"); return; }
        const got = await loadBytes();
        if (!got) { ws.toast("读不到原始文件"); return; }
        if (isIdentity(opts)) { ws.toast("全勾了「留」，没什么可删的"); return; }
        const res = strip(got.bytes, opts);
        if (!res.removedBytes) { ws.toast("这张图没东西可删"); return; }
        const isPng = got.info.format === "png";
        const base = (ws.doc.file?.name ?? "image").replace(/\.[^.]+$/, "");
        download(
          new Blob([res.bytes], { type: isPng ? "image/png" : "image/jpeg" }),
          `${base}-clean.${isPng ? "png" : "jpg"}`,
        );
        ws.status.done(`已导出，删掉 ${formatBytes(res.removedBytes)}`);
      });

      const resetBtn = ghostBtn("全留", () => {
        Object.assign(opts, { removeHigh: false, removeMid: false, removeCom: false, removeApp13: false });
        highRow.set(false);
        midRow.set(false);
        comRow.set(false);
        app13Row.set(false);
        draw();
      });
      const allBtn = ghostBtn("全删", () => {
        Object.assign(opts, { removeHigh: true, removeMid: true, removeCom: true, removeApp13: true });
        highRow.set(true);
        midRow.set(true);
        comRow.set(true);
        app13Row.set(true);
        draw();
      });

      function refresh() {
        cache = { key: null, bytes: null, info: null };
        draw();
      }
      const offSelect = ws.on("select", refresh);
      const offLoad = ws.on("load", refresh);
      const offDocs = ws.on("docs", refresh);
      draw();

      return {
        nodes: [
          group("体检结果", stats, verdictEl, listBox),
          group(
            "删哪些",
            highRow,
            midRow,
            comRow,
            app13Row,
            hint("「保图」那一档永远不会删 —— 朝向没了图会躺倒，色彩空间没了颜色会偏。"),
          ),
          group("预览", afterBox),
          group("导出", exportBtn, resetBtn, allBtn),
        ],
        dispose() {
          offSelect();
          offLoad();
          offDocs();
        },
      };
    },
  };
}

export { DEFAULT };
