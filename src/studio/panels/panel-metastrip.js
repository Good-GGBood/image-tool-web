// 隐私体检：看出一张图发出去之前会泄露什么，再决定删哪些。
//
// 为什么不是「一键清干净」：
//   相机原图里混着三类信息，价值完全不同 ——
//     GPS、机身序列号、作者        删掉，这是隐私
//     拍摄时间、镜头型号、软件      可能只是想自己留着，发出去不想让人知道
//     朝向、色彩空间、分辨率单位    删了图会躺倒或变色，必须留
//   「全删」也保留重建时可识别的方向和分辨率。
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
import { createZip } from "../../core/zip.js";
import { exportJob } from "../export-job.js";
import { cleanMetadata, metadataFiles } from "../metadata-batch.js";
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
    desc: "检查 JPEG、PNG 原文件中可识别的元数据。保留原始像素，不包含画布上的打码和其他编辑。",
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
      const xmpRow = toggleRow("JPEG XMP（可能包含定位）", opts.removeXmp, v => {
        opts.removeXmp = v;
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
      let cache = null;
      let disposed = false;
      let revision = 0;
      function loadBytes(doc) {
        if (cache?.doc !== doc) {
          const pending = doc.file.arrayBuffer().then(buffer => {
            const bytes = new Uint8Array(buffer);
            return { bytes, info: inspect(bytes) };
          }).catch(() => null);
          cache = { doc, pending };
        }
        return cache.pending;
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
        const token = ++revision;
        batch.cancel();
        batchGroup.hidden = ws.docs.length < 2;
        batch.button.disabled = ws.docs.length < 2 || isIdentity(opts);
        report.hidden = true;
        report.open = false;
        results.textContent = "";
        exportBtn.disabled = true;
        if (!ws.doc) {
          stats.replaceChildren(statRow("提示", "先选一张图片"));
          listBox.replaceChildren();
          afterBox.replaceChildren();
          verdictEl.textContent = "";
          return;
        }
        verdictEl.textContent = "正在读文件…";
        const doc = ws.doc;
        const got = await loadBytes(doc);
        if (disposed || token !== revision || ws.doc !== doc) return;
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
          statRow("识别项", `${info.total} 项`),
        );

        listBox.replaceChildren();
        if (!info.total) {
          afterBox.replaceChildren();
          return;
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
          let res;
          try {
            res = strip(bytes, opts);
          } catch (err) {
            afterBox.replaceChildren(hint(err.message));
            return;
          }
          exportBtn.disabled = !res.removed;
          const after = inspect(res.bytes);
          afterBox.replaceChildren(
            statRow("将删掉", describeStrip(res)),
            statRow("删后大小", formatBytes(res.bytes.length)),
            statRow("剩下可识别", `${after.total} 项`),
          );
        }
      }

      const exportBtn = primaryBtn("下载处理后的原图", async () => {
        const doc = ws.doc;
        if (!doc || exportBtn.disabled) return;
        const token = revision;
        const got = await loadBytes(doc);
        if (!got || disposed || token !== revision || doc !== ws.doc) return;
        try {
          const res = strip(got.bytes, opts);
          if (!res.removed) return;
          const isPng = got.info.format === "png";
          const base = (doc.file?.name ?? "image").replace(/\.[^.]+$/, "");
          download(
            new Blob([res.bytes], { type: isPng ? "image/png" : "image/jpeg" }),
            `${base}-clean.${isPng ? "png" : "jpg"}`,
          );
          ws.toast("已导出，" + describeStrip(res), { type: "ok" });
        } catch (err) {
          ws.toast(err.message, { type: "error" });
        }
      });
      exportBtn.dataset.ownState = "1";

      const results = el("div.metadata-results");
      const report = el("details.hint", { hidden: true },
        el("summary", { text: "查看逐张处理结果" }), results);
      const batch = exportJob(ws, {
        title: "批量清理并下载 ZIP",
        minDocs: 2,
        valid: () => !isIdentity(opts),
        async execute({ docs, signal, update }) {
          report.hidden = true;
          const { entries, rows } = await cleanMetadata(metadataFiles(ws, docs), opts, {
            signal,
            update: (i, count) => update(`正在检查第 ${i} 张，共 ${count} 张`, "取消清理"),
          });
          signal.throwIfAborted();
          let blob;
          if (entries.length) {
            update("正在打包…", "取消打包");
            blob = await createZip(entries, { signal });
            signal.throwIfAborted();
          }
          results.textContent = rows.map((r, i) =>
            `${i + 1}. ${r.original} → ${r.name || "跳过，" + r.reason}`).join("\n");
          report.hidden = false;
          const skipped = rows.length - entries.length;
          report.open = skipped > 0;
          if (!entries.length) return { skipped: true, note: `已跳过全部 ${skipped} 张，没有下载文件。` };
          const note = `已打包 ${entries.length} 张，跳过 ${skipped} 张，共 ${formatBytes(blob.size)}。`;
          return { blob, name: "images-clean.zip", note };
        },
      });
      const batchGroup = group("批量清理",
        hint("按上方选项处理原文件，不含画布编辑。跳过有打码、未改变或不支持的图片。压缩包按列表位置编号，不含原文件名和处理清单。"),
        batch.button, batch.progress, report,
      );

      const resetBtn = ghostBtn("全留", () => {
        Object.assign(opts, { removeHigh: false, removeMid: false, removeXmp: false, removeCom: false, removeApp13: false });
        highRow.set(false);
        midRow.set(false);
        xmpRow.set(false);
        comRow.set(false);
        app13Row.set(false);
        draw();
      });
      const allBtn = ghostBtn("全删", () => {
        Object.assign(opts, { removeHigh: true, removeMid: true, removeXmp: true, removeCom: true, removeApp13: true });
        highRow.set(true);
        midRow.set(true);
        xmpRow.set(true);
        comRow.set(true);
        app13Row.set(true);
        draw();
      });

      function refresh() {
        if (cache?.doc !== ws.doc) cache = null;
        draw();
      }
      const offSelect = ws.on("select", refresh);
      const offLoad = ws.on("load", refresh);
      const offDocs = ws.on("docs", refresh);
      draw();

      return {
        keepOnDocChange: true,
        nodes: [
          group("体检结果", stats, verdictEl, listBox),
          group(
            "删哪些",
            highRow,
            midRow,
            xmpRow,
            comRow,
            app13Row,
            hint("重建 EXIF 时保留可识别的方向和分辨率。缩略图、厂商私有字段和无法识别的字段可能一并移除。未检查的元数据仍可能含个人信息。"),
          ),
          group("预览", afterBox),
          group("导出", exportBtn, resetBtn, allBtn),
          batchGroup,
        ],
        dispose() {
          disposed = true;
          batch.dispose();
          cache = null;
          offSelect();
          offLoad();
          offDocs();
        },
      };
    },
  };
}

export { DEFAULT };
