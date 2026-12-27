// 动图体检：回答「这份动图到底怎么动的」——几帧、每帧多久、哪些帧整幅、循环几次。
// 只读文件结构，不解像素，所以再大的动图也只是一次顺序扫描。
// 跟「GIF 拆帧」「动图 APNG」是一套的两个方向：那两个负责写，这个负责看。

import { inspectAnimation, summarize, reportText } from "../../core/animinfo.js";
import { formatBytes } from "../../core/format.js";
import { el } from "../../ui/dom.js";
import { group, primaryBtn, ghostBtn, hint, statRow } from "../controls.js";

/** 界面里最多列这么多帧，再长就只给统计（「复制报告」拿全份） */
const SHOW = 60;

const NOTE =
  "体检只读结构：不改图、不动底部列表、不进撤销栈。GIF 走包里已有的 omggif，APNG 走「动图 APNG」那套块解析。";

export function animInfoPanel(ws) {
  return {
    title: "动图体检",
    desc: "看一眼动图是怎么动的：帧数、每帧时长、整幅还是差分、循环几次。只读结构，不解像素。",
    build() {
      const stats = el("div.stats");
      const out = el("pre.ascii-out", {});
      const copy = el("div.hint");
      let report = null;
      let busy = false;

      /** 当前这张可能是动图吗 —— 看类型，扩展名只当兜底（拖进来的文件类型不一定准） */
      function candidate() {
        const f = ws.doc?.file;
        if (!f) return false;
        return /^image\/(gif|png|apng)$/.test(f.type || "") || /\.(gif|png)$/i.test(f.name || "");
      }

      function rows(r) {
        const list = [statRow("格式", r.label), statRow("画幅", `${r.width} × ${r.height}`), statRow("帧数", `${r.frames} 帧`)];
        if (r.animated) {
          list.push(statRow("总时长", `${(r.duration / 1000).toFixed(2)} 秒`));
          list.push(statRow("循环", r.loopLabel));
          list.push(statRow("每帧", r.uniform ? `${r.fastest} ms` : `${r.fastest}–${r.slowest} ms`));
          list.push(statRow("整幅 / 差分", `${r.fullFrames} / ${r.diffFrames}`));
        } else {
          list.push(statRow("循环", "不会动"));
        }
        list.push(statRow("文件", formatBytes(r.bytes)));
        list.push(statRow("平均每帧", formatBytes(r.avgFrameBytes)));
        return list;
      }

      /** 界面用：概览 + 前 SHOW 帧，剩下的用一句话收尾 */
      function preview(r) {
        const lines = reportText(r).split("\n");
        const at = lines.findIndex((l) => l.startsWith("#01"));
        if (at < 0) return lines.join("\n");
        const frames = lines.slice(at);
        const rest = frames.length - SHOW;
        return [
          ...lines.slice(0, at),
          ...frames.slice(0, SHOW),
          ...(rest > 0 ? [`…界面只列前 ${SHOW} 帧，点「复制报告」拿全份`] : []),
        ].join("\n");
      }

      function refresh() {
        if (!ws.doc) {
          stats.replaceChildren(statRow("提示", "先选一张图"));
          out.textContent = "";
          return;
        }
        if (!candidate()) {
          stats.replaceChildren(statRow("提示", "这张不是 GIF / APNG，选张动图再看"));
          out.textContent = "";
          return;
        }
        if (!report) {
          stats.replaceChildren(statRow("提示", "点「体检一次」看看里面有什么"));
          out.textContent = "";
          return;
        }
        stats.replaceChildren(...rows(report));
        out.textContent = preview(report);
      }

      async function run() {
        if (busy || !candidate()) return;
        busy = true;
        runBtn.disabled = true;
        copyBtn.disabled = true;
        copy.textContent = "";
        ws.status.show("正在体检…");
        try {
          const bytes = new Uint8Array(await ws.doc.file.arrayBuffer());
          report = await inspectAnimation(bytes);
          ws.status.done(summarize(report));
        } catch (err) {
          report = null;
          ws.toast(`读不出来：${err.message || err}`, { type: "error", ttl: 5000 });
          ws.status.error("体检失败");
        } finally {
          busy = false;
          runBtn.disabled = false;
          copyBtn.disabled = !report;
          refresh();
        }
      }

      const runBtn = primaryBtn("体检一次", () => run());
      const copyBtn = ghostBtn("复制报告", async () => {
        if (!report) return;
        try {
          await navigator.clipboard.writeText(reportText(report));
          copy.textContent = "报告已复制";
        } catch {
          copy.textContent = "复制不了，自己从上面框里选吧";
        }
      });
      // 这两个按钮的可用性取决于「选中的是不是动图」，不是「有没有图」，
      // 标 ownState 让 workspace 的统一守卫别插手。
      runBtn.dataset.ownState = "1";
      copyBtn.dataset.ownState = "1";
      copyBtn.disabled = true;

      // 换图就把上一份报告丢掉，别让统计停在上一张身上
      const reset = () => {
        report = null;
        copy.textContent = "";
        copyBtn.disabled = true;
        refresh();
      };
      const offLoad = ws.on("load", reset);
      const offSelect = ws.on("select", reset);

      refresh();

      return {
        nodes: [
          group("来源", hint("选左边这张动图（GIF 或 APNG 都行），或者先把动图拖进来。")),
          group("体检", runBtn, stats),
          group("逐帧", out),
          group("带走", copyBtn, copy, hint(NOTE)),
        ],
        dispose() {
          offLoad();
          offSelect();
        },
      };
    },
  };
}
