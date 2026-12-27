// 查重：把列表里每张图压成一个块均值哈希，按汉明距离分组。
//
// 只读诊断那一类 —— 不往 ws 上挂状态、不进渲染管线、不产生撤销记录。
// 唯一的副作用是「删掉重复的」按钮，走 `ws.removeDoc()`，跟点列表上的 × 一模一样。

import { el } from "../../ui/dom.js";
import { DEFAULT, MAX_TOLERANCE, blockHash, inspect, toGrid } from "../../core/dupe.js";
import { ctx2d, makeCanvas } from "../../core/encode.js";
import { field, ghostBtn, group, hint, primaryBtn, slider, statRow } from "../controls.js";

/** 先画到这么大，再由 core 面积平均到 32×32。 */
const DRAW = 128;

/** 画图用的scratch canvas —— 整个模块共用一个，没必要每张图新建。 */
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
    desc: "一次看全列表里哪几张是同一张 —— 尺寸不同、亮度不同、重新压过，都认得出。",

    build() {
      let tolerance = DEFAULT.tolerance;
      let busy = false;
      let last = { groups: [], flagged: 0, count: 0 };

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

      const rowFor = (m, lead) => {
        const bits = [`${m.width}×${m.height}`];
        if (lead) bits.push("留着这张");
        else bits.push(`差 ${m.distance} 位`);
        if (m.similarity != null) bits.push(`亮度差 ${(m.similarity * 100).toFixed(1)}%`);
        const row = el(
          "button.batch-row",
          { type: "button" },
          el("span.batch-name", { text: `#${m.i + 1} ${m.name}` }),
          el("span.batch-size", { text: bits.join(" · ") }),
        );
        row.addEventListener("click", () => {
          ws.select(m.i);
          ws.status.done(`切到第 ${m.i + 1} 张`);
        });
        return row;
      };

      function refresh() {
        if (busy) return;

        if (!ws.docs.length) {
          stats.replaceChildren(statRow("列表", "空的"));
          list.replaceChildren();
          verdict.replaceChildren(el("p.muted", { text: "先打开几张图，这里会列出哪几张是同一张。" }));
          return;
        }

        const r = inspect(readAll(), { tolerance });
        last = r;

        stats.replaceChildren(
          statRow("列表", `${r.count} 张`),
          statRow("重复组", r.groups.length ? `${r.groups.length} 组` : "没有"),
          statRow("可以删", r.flagged ? `${r.flagged} 张` : "0 张"),
        );

        const rows = [];
        r.groups.forEach((g, gi) => {
          rows.push(
            el(
              "div.stat",
              {},
              el("span", { text: `第 ${gi + 1} 组 · ${g.members.length} 张` }),
              el("b", { text: `最远差 ${g.worst} 位` }),
            ),
          );
          g.members.forEach((m, mi) => rows.push(rowFor(m, mi === 0)));
        });
        list.replaceChildren(...rows);

        if (!r.groups.length) {
          verdict.replaceChildren(
            el("p.muted", { text: r.count < 2 ? "只有一张，没什么可比的。" : `${r.count} 张两两都不同。` }),
          );
        } else {
          verdict.replaceChildren(el("p.muted", { text: `共 ${r.flagged} 张可以删（每组留第一张）。` }));
        }
      }

      const tolCtl = slider({
        min: 0,
        max: MAX_TOLERANCE,
        step: 1,
        value: tolerance,
        format: (v) => `${v} 位`,
        onInput: (v) => {
          tolerance = v;
          refresh();
        },
      });

      const rescan = ghostBtn("重新算一遍", () => {
        // 清不掉 WeakMap，把缓存换成一个新的就行
        for (const doc of ws.docs) cache.delete(doc);
        refresh();
        ws.status.done("已重算");
      });

      const drop = primaryBtn("删掉重复的", () => {
        const victims = [];
        for (const g of last.groups) for (const m of g.members.slice(1)) victims.push(m.i);
        if (!victims.length) {
          ws.status.error("没有可删的");
          return;
        }
        // 从后往前删，前面的下标才不会挪
        victims.sort((a, b) => b - a);
        busy = true;
        try {
          for (const i of victims) ws.removeDoc(i);
        } finally {
          busy = false;
        }
        refresh();
        ws.status.done(`删掉 ${victims.length} 张重复的`);
      });

      const offLoad = ws.on("load", refresh);
      const offDocs = ws.on("docs", refresh);
      const offSelect = ws.on("select", refresh);
      refresh();

      return {
        nodes: [
          group(
            "结果",
            stats,
            list,
            verdict,
            hint("每组留列表里靠前的那一张，删的是后面的。删只删列表，不动硬盘上的文件。"),
          ),
          group(
            "容差",
            field("差几位算同一张", tolCtl.input, tolCtl.out),
            hint("0 位只认同一个哈希。放大会把「同一张的再压缩版」也收进来，也更容易把原本不同的图连坐成一串。"),
          ),
          group(
            "怎么判的",
            hint(
              "每张图先缩成 32×32，切成 8×8 块，每块取「合成到白底后的亮度均值」，再按横条比中位数出 64 位。所以尺寸、亮度、对比度、压缩质量都不影响结论。",
            ),
            rescan,
            drop,
          ),
        ],
        dispose() {
          offLoad();
          offDocs();
          offSelect();
        },
      };
    },
  };
}
