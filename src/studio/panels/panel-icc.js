// 色彩配置（ICC）体检。
//
// 读的是"这张图说自己是什么颜色"：配置藏在 PNG 的 iCCP 块、JPEG 的 APP2 段、
// WebP 的 ICCP 块、AVIF 的 colr 盒里 —— 从文件名和扩展名都看不出来，只有解出来才知道。
// 同一张图在两台设备上不一样，九成是这里的问题。

import { inflateIcc, locateIcc, parseIcc } from "../../core/icc.js";
import { baseName, formatBytes, stripExt } from "../../core/format.js";
import { el } from "../../ui/dom.js";
import { ghostBtn, group, hint, primaryBtn, statRow } from "../controls.js";
import { download } from "../workspace.js";

export function iccPanel(ws) {
  return {
    title: "色彩配置体检",
    desc: "把图里藏的 ICC 配置解出来：哪个空间、基色矩阵、曲线、白点、渲染意图，以及「没带配置」这件最容易导致颜色跑掉的事。",
    build() {
      const stats = el("div.stats");
      const body = el("div.iccbox");
      const note = el("div.hint");
      let info = null;
      let profile = null;
      let kind = "";

      const fmt3 = (v) => (v >= 0 ? " " : "") + v.toFixed(4);
      const row = (label, text, cls) => {
        const r = el("div.icc-row" + (cls ? "." + cls : ""));
        r.append(el("span.icc-key", { text: label }), el("span.icc-val", { text }));
        return r;
      };

      async function read() {
        info = null;
        profile = null;
        kind = "";
        const doc = ws.doc;
        if (!doc?.file) {
          refresh();
          return;
        }
        ws.status.show("正在读配置…");
        try {
          const bytes = new Uint8Array(await doc.file.arrayBuffer());
          const found = locateIcc(bytes);
          if (!found) {
            kind = "没带配置";
            ws.status.done("这张图没带 ICC 配置");
            refresh();
            return;
          }
          kind = found.kind;
          const raw = found.compressed ? await inflateIcc(found.data) : found.data;
          profile = raw;
          info = parseIcc(raw);
          info.kind = found.kind;
          info.rawBytes = raw.length;
          ws.status.done(`配置 ${formatBytes(raw.length)}`);
        } catch (err) {
          kind = `读不了：${err.message || err}`;
          ws.status.error("配置读取失败");
        }
        refresh();
      }

      function refresh() {
        const doc = ws.doc;
        if (!doc?.file) {
          stats.replaceChildren(statRow("提示", "先选一张图片"));
          body.replaceChildren();
          note.textContent = "";
          return;
        }
        const fileName = doc.file.name;

        if (!profile) {
          stats.replaceChildren(
            statRow("文件", fileName),
            statRow("配置", kind || "没带配置"),
          );
          body.replaceChildren();
          note.textContent =
            "这张图里没有 ICC 配置。没有配置时，浏览器和多数软件按 sRGB 猜 —— " +
            "如果它原本是别的空间（比如相机直出或手机截图的 Display P3），显示出来就会偏，而且是那种说不上哪里不对的偏。";
          return;
        }
        if (!info?.valid) {
          stats.replaceChildren(
            statRow("文件", fileName),
            statRow("配置", `${kind} · ${formatBytes(profile.length)}`),
            statRow("结论", "解不出来"),
          );
          body.replaceChildren();
          note.textContent = info?.error || "配置字节不像 ICC：没有 acsp 签名。";
          return;
        }

        stats.replaceChildren(
          statRow("文件", fileName),
          statRow("位置", `${kind} · ${formatBytes(info.rawBytes)}`),
          statRow("空间", info.space.name),
          statRow("类别", info.className),
          statRow("PCS", `${info.pcs} · ${info.intentLabel}`),
          statRow("曲线", info.trc?.label || "没有 TRC 标签"),
        );

        const rows = [
          row("描述", info.description || "（没有描述字符串）"),
          row("版本", `ICC ${info.version}`),
          row("数据空间", info.dataSpace),
          row("白点 XYZ", info.whitePoint.map(fmt3).join("  ")),
          row("标签数", `${info.tagCount} 个`),
          row("创建时间", `${info.date.year}-${String(info.date.month).padStart(2, "0")}-${String(info.date.day).padStart(2, "0")}`),
        ];
        if (info.primaries) {
          for (const [key, label] of [["r", "红基色"], ["g", "绿基色"], ["b", "蓝基色"]]) {
            rows.push(row(label, info.primaries[key].map(fmt3).join("  "), "icc-mono"));
          }
        }
        if (info.copyright) rows.push(row("版权", info.copyright));
        rows.push(row("认定依据", info.space.how, "icc-hint"));
        body.replaceChildren(el("div.icc-head", { text: `标签表（${info.tags.length}）` }), ...rows);
        note.textContent = info.verdict.join("");
      }

      const saveBtn = primaryBtn("导出报告", () => {
        if (!info?.valid) {
          ws.toast("没有可导出的配置信息");
          return;
        }
        const f = (v) => v.toFixed(4);
        const lines = [
          `文件：${ws.doc?.file?.name || ""}`,
          `配置位置：${kind}`,
          `配置大小：${info.rawBytes} B（头部声明 ${info.declaredSize} B）`,
          `ICC 版本：${info.version}`,
          `设备类别：${info.classCode} · ${info.className}`,
          `数据空间：${info.dataSpace}   PCS：${info.pcs}`,
          `渲染意图：${info.intentLabel}`,
          `白点 XYZ：${info.whitePoint.map(f).join(" ")}`,
          `曲线：${info.trc?.label || "无"}`,
          `描述：${info.description || "（无）"}`,
          ...(info.copyright ? [`版权：${info.copyright}`] : []),
          "",
          "基色矩阵（D50 适配后，s15Fixed16）：",
          ...(info.primaries
            ? ["r", "g", "b"].map((k) => `  ${k}XYZ  ${info.primaries[k].map(f).join("  ")}`)
            : ["  （没有 rXYZ/gXYZ/bXYZ 标签）"]),
          "",
          `认定：${info.space.name}（${info.space.how}）`,
          "",
          "标签表：",
          ...info.tags.map((t) => `  ${t.sig}  ${t.type}  ${t.size} B`),
          "",
          "结论：",
          ...info.verdict.map((v) => `- ${v}`),
        ];
        const blob = new Blob([lines.join("\n") + "\n"], { type: "text/plain;charset=utf-8" });
        const base = stripExt(baseName(ws.doc?.file?.name || "image")) || "image";
        download(blob, `${base}-icc.txt`);
        ws.status.done(`已导出报告 · ${formatBytes(blob.size)}`);
      });
      const againBtn = ghostBtn("重新读取", () => read());

      const offLoad = ws.on("load", () => read());
      const offSelect = ws.on("select", () => read());
      read();

      return {
        nodes: [
          group("配置", stats, note),
          group("细节", body),
          group("带走", saveBtn, againBtn, hint("报告里带完整标签表和基色矩阵，方便跟别人对账。")),
          group(
            "怎么读",
            hint(
              "配置藏在容器的不同地方：PNG 的 iCCP 块（zlib 压过）、JPEG 的 APP2 段（大配置会分几段）、" +
                "WebP 的 ICCP 块、AVIF 的 colr 盒。认空间靠两样东西：基色矩阵和描述字符串 —— " +
                "只有 sRGB 有一张能逐位对上的标准表，其他空间按描述关键字认，认不出就老实说自定义。" +
                "另外记住：配置只是「声明」，用不用它由软件决定。带 Display P3 配置的图在没有色彩管理的软件里会显示成过饱和。",
            ),
          ),
        ],
        dispose() {
          offLoad();
          offSelect();
        },
      };
    },
  };
}
