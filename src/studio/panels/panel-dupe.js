// 相似图片只给出候选，相同文件才允许批量勾选未编辑的副本。
// 用文档对象跟踪勾选，移出前再次确认，不触碰磁盘上的原文件。

import { el } from "../../ui/dom.js";
import { DEFAULT, MAX_TOLERANCE, blockHash, inspect, toGrid } from "../../core/dupe.js";
import { sameFiles, uneditedCopies } from "../../core/same-file.js";
import { ctx2d, makeCanvas } from "../../core/encode.js";
import { field, ghostBtn, group, hint, primaryBtn, seg, slider, statRow } from "../controls.js";

/** 先画到这么大，再由 core 面积平均到 32×32。 */
const DRAW = 128;

/** 比对期间复用小画布，离开面板时释放。 */
let scratch = null;

function gridOf(source) {
  if (!scratch) scratch = makeCanvas(DRAW, DRAW);
  const ctx = ctx2d(scratch);
  ctx.clearRect(0, 0, DRAW, DRAW);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(source, 0, 0, DRAW, DRAW);
  return ctx.getImageData(0, 0, DRAW, DRAW).data;
}

const nameOf = (doc, i) => (doc.file && doc.file.name) || `第 ${i + 1} 张`;

export function dupePanel(ws) {
  return {
    title: "查重",
    desc: "比较原始图片或逐字节核对文件。点文件名查看图片，勾选要从列表移出的副本。",
    build() {
      let tolerance = DEFAULT.tolerance;
      let exact = false;
      let controller = null;
      let docs = [];
      let groups = [];
      let rows = [];
      const selected = new Set();

      /** 每张图的哈希按 doc 对象缓存 —— 改容差只是重新分组，不用重画。 */
      const cache = new WeakMap();

      const stats = el("div.stats");
      const list = el("div");
      const verdict = el("div");

      const printOf = (doc) => {
        let p = cache.get(doc);
        if (!p) {
          const grid = toGrid(gridOf(doc.source), DRAW, DRAW);
          p = { hash: blockHash(grid), grid };
          cache.set(doc, p);
        }
        return p;
      };

      const readAll = () => {
        const items = [];
        ws.docs.forEach((doc, i) => {
          if (!doc || !doc.source) return;
          try {
            const p = printOf(doc);
            items.push({
              i,
              name: nameOf(doc, i),
              width: doc.width,
              height: doc.height,
              hash: p.hash,
              grid: p.grid,
            });
          } catch {
            /* 单张读不了就跳过，不连累整张列表 */
          }
        });
        return items;
      };

      const mode = seg([["similar", "相似图片"], ["exact", "相同文件"]], "similar", key => {
        if (exact === (key === "exact")) return;
        exact = key === "exact";
        refresh();
      });
      const toleranceControl = slider({
        min: 0, max: MAX_TOLERANCE, step: 1, value: tolerance,
        format: v => v + " 位",
        onInput: v => { tolerance = v; refresh(); },
      });
      const toleranceField = field("结构差异容差", toleranceControl.input, toleranceControl.out);
      const help = hint("");
      const status = el("p.hint", { role: "status" });
      const rescan = ghostBtn("重新核对", () => {
        if (controller) {
          stop();
          status.textContent = "已取消核对，未移出任何图片。";
          sync();
          return;
        }
        for (const doc of ws.docs) cache.delete(doc);
        refresh();
      });

      function stop() {
        controller?.abort();
        controller = null;
        rescan.textContent = "重新核对";
      }

      const auto = ghostBtn("勾选未编辑的副本", () => {
        if (!exact || controller) return;
        ws.commit(true);
        selected.clear();
        for (const i of uneditedCopies(groups, docs)) selected.add(docs[i]);
        sync();
        if (!selected.size) ws.toast("相同文件都已有编辑，请逐张核对");
      });
      const clear = ghostBtn("清空勾选", () => { selected.clear(); sync(); });
      const cancel = ghostBtn("取消移出", () => { review.hidden = true; drop.focus(); });
      const confirm = ghostBtn("确认移出", () => {
        if (review.hidden || docs.length !== ws.docs.length || docs.some((doc, i) => doc !== ws.docs[i])) return;
        const count = ws.removeDocs([...selected]);
        ws.toast("已从列表移出 " + count + " 张，原文件未改动", { type: "ok" });
      });
      const review = el("div.stack", { hidden: true }, verdict, cancel, confirm);
      const drop = primaryBtn("移出所选", () => {
        if (!selected.size || controller) return;
        ws.commit(true);
        const edited = [...selected].filter(d => d.edited).length;
        verdict.textContent = "将从列表移出 " + selected.size + " 张。" +
          (edited ? "其中 " + edited + " 张有编辑，移出会丢失这些编辑和历史。" : "") +
          "此操作无法撤销，磁盘上的文件会保留。";
        confirm.textContent = "确认移出 " + selected.size + " 张";
        review.hidden = false;
        cancel.focus();
      });
      drop.dataset.ownState = "1";

      function sync() {
        review.hidden = true;
        drop.disabled = !selected.size || !!controller;
        drop.textContent = "移出所选 " + selected.size + " 张";
        clear.disabled = !selected.size;
        auto.hidden = !exact;
        auto.disabled = !groups.length || !!controller;
        for (const { doc, box, button, group } of rows) {
          box.checked = selected.has(doc);
          box.disabled = !box.checked && group.every(i => docs[i] === doc || selected.has(docs[i]));
          box.title = box.disabled ? "每组至少保留一张" : "勾选后移出";
          button.setAttribute("aria-current", String(doc === ws.doc));
        }
      }

      function rowFor(i, group, detail) {
        const doc = docs[i];
        const label = "#" + (i + 1) + " " + nameOf(doc, i);
        const box = el("input", { type: "checkbox", "aria-label": "移出 " + label, onchange() {
          if (box.checked) selected.add(doc);
          else selected.delete(doc);
          sync();
        } });
        const bits = [doc.width + "×" + doc.height];
        if (doc.edited) bits.push("已编辑");
        if (detail) bits.push(detail);
        const button = el("button.dupe-open", { type: "button", onclick() {
          const index = ws.docs.indexOf(doc);
          if (index >= 0) ws.select(index);
        } },
          el("span", { text: label }),
          el("small", { text: bits.join(" · ") }),
        );
        rows.push({ doc, box, button, group });
        return el("div.dupe-item", {}, box, button);
      }

      function paint(skipped, similar = []) {
        const nodes = [];
        for (const [index, group] of groups.entries()) {
          const info = similar[index];
          nodes.push(statRow("第 " + (index + 1) + " 组 · " + group.length + " 张", info ? "最远差 " + info.worst + " 位" : "字节相同"));
          group.forEach((i, j) => {
            const item = info?.members[j];
            let detail = "";
            if (item) {
              detail = j ? "与首张差 " + item.distance + " 位" : "对照图";
              if (item.similarity != null) detail += " · 亮度差 " + (item.similarity * 100).toFixed(1) + "%";
            }
            nodes.push(rowFor(i, group, detail));
          });
        }
        list.replaceChildren(...nodes);
        stats.replaceChildren(
          statRow("列表", docs.length + " 张"),
          statRow(exact ? "相同文件" : "相似候选", groups.length + " 组"),
          ...(skipped ? [statRow("无法核对", skipped + " 张")] : []),
        );
        status.textContent = docs.length < 2 ? "至少需要两张图片。" :
          groups.length ? "每组至少保留一张。移出只影响当前列表。" :
          exact ? "已核对的文件没有完全相同的副本。" : "当前容差下没有相似候选。";
        sync();
      }

      async function refresh() {
        stop();
        docs = ws.docs.slice();
        selected.clear();
        rows = [];
        groups = [];
        list.replaceChildren();
        stats.replaceChildren();
        toleranceField.hidden = exact;
        help.textContent = exact
          ? "比较原文件大小和全部字节。快捷勾选保留已编辑版本，整组都未编辑时保留第一张。"
          : "按原图明暗结构找候选，压缩和缩放可能影响结果。即使差 0 位也可能是不同图片。请逐张查看，或切到「相同文件」核对。";
        if (docs.length < 2) return paint(0);
        if (!exact) {
          const report = inspect(readAll(), { tolerance });
          groups = report.groups.map(group => group.members.map(m => m.i));
          return paint(docs.length - report.count, report.groups);
        }
        controller = new AbortController();
        const { signal } = controller;
        rescan.textContent = "取消核对";
        status.textContent = "正在核对同大小的文件…";
        sync();
        try {
          const result = await sameFiles(docs.map(d => d.file), {
            signal,
            onProgress(done, total) { status.textContent = "正在核对 " + done + " / " + total; },
          });
          if (signal.aborted) return;
          stop();
          groups = result.groups;
          paint(result.skipped);
        } catch (err) {
          if (signal.aborted) return;
          stop();
          status.textContent = "核对失败，请重新导入后再试。" + err.message;
          sync();
        }
      }

      const offLoad = ws.on("load", refresh);
      const offDocs = ws.on("docs", refresh);
      const offSelect = ws.on("select", sync);
      refresh();
      return {
        keepOnDocChange: true,
        nodes: [
          group("比对方式", mode, help, toleranceField, rescan),
          group("核对结果", stats, status, list),
          group("整理列表", auto, clear, drop, review),
        ],
        dispose() {
          stop();
          offLoad();
          offDocs();
          offSelect();
          if (scratch) scratch.width = scratch.height = 0;
          scratch = null;
        },
      };
    },
  };
}
