// PNG 结构体检：只读块，不解像素 —— 回答「这份 PNG 是怎么存的、体积花在哪」。
//
// 为什么放「诊断」而不是跟「PNG 瘦身」合并：那个负责**改**（试几种重编码档位），
// 这个负责**看**（IHDR 怎么写、IDAT 占多少、元数据吃掉多少、CRC 对不对）。
// 一张 PNG 如果 30% 的体积是 tEXt 和 iCCP，先删元数据就能瘦身，不用重编码；
// 反过来如果压缩比已经 0.02，再换编码器也只是几十字节的事 —— 这两种结论都要先看清楚才能下。

import { byteBreakdown, inspectPng, CHUNK_INFO, META_CHUNKS } from "../../core/pnginfo.js";
import { baseName, formatBytes, stripExt } from "../../core/format.js";
import { el } from "../../ui/dom.js";
import { ghostBtn, group, hint, primaryBtn, statRow } from "../controls.js";
import { download } from "../workspace.js";

const TOP = 8;

/** 体积占比条：一行一个块类型 */
function shareBar(list) {
  const box = el("div.pbar-list");
  for (const row of list.slice(0, TOP)) {
    const line = el("div.pbar-row");
    line.append(
      el("span.pbar-name", { text: row.type }),
      el("span.pbar-track", {}, [
        el("span.pbar-fill", {
          style: `width:${Math.max(1, Math.round(row.share * 100))}%`,
          class: META_CHUNKS.has(row.type) ? "meta" : "",
        }),
      ]),
      el("span.pbar-num", { text: `${formatBytes(row.bytes)}${row.count > 1 ? ` ×${row.count}` : ""}` }),
    );
    box.append(line);
  }
  return box;
}

export function pngInfoPanel(ws) {
  return {
    title: "PNG 体检",
    desc: "只读块结构：画幅与色彩类型、IDAT 压缩比、每类块吃掉多少体积、CRC 对不对 —— 先看清体积花在哪，再决定要不要瘦身。",
    build() {
      const stats = el("div.stats");
      const bars = el("div.bars");
      const note = el("div.hint");
      let data = null;
      let bytes = 0;

      async function read() {
        if (!ws.doc?.file) {
          data = null;
          refresh();
          return;
        }
        try {
          const buf = await ws.doc.file.arrayBuffer();
          bytes = buf.byteLength;
          data = inspectPng(new Uint8Array(buf));
        } catch (err) {
          data = null;
          ws.toast(`读不出来：${err.message || err}`, { type: "error", ttl: 5000 });
        }
        refresh();
      }

      function refresh() {
        if (!ws.doc) {
          stats.replaceChildren(statRow("提示", "先选一张图片"));
          bars.replaceChildren();
          note.textContent = "";
          return;
        }
        if (!data) {
          stats.replaceChildren(statRow("提示", "正在读块…"));
          bars.replaceChildren();
          return;
        }
        if (!data.isPng) {
          stats.replaceChildren(
            statRow("格式", "不是 PNG"),
            statRow("体积", formatBytes(bytes)),
            statRow("说明", "JPEG / WebP / AVIF 没有 PNG 的块结构"),
          );
          bars.replaceChildren();
          note.textContent = "想体检 PNG 结构，先用「格式转换」导出一份 PNG，再打开这个工具。";
          return;
        }
        const rows = [
          statRow("尺寸", `${data.width} × ${data.height}`),
          statRow("体积", formatBytes(bytes)),
          statRow("色彩类型", `${data.colorLabel} · ${data.bitDepth} 位 · ${data.channels} 通道`),
          statRow("块数", `${data.chunkCount} 个（IDAT ${data.idatCount} 块）`),
        ];
        if (data.rawBytes) {
          rows.push(
            statRow("压缩比", `${data.ratio.toFixed(3)}（原始 ${formatBytes(data.rawBytes)} → IDAT ${formatBytes(data.idatBytes)}）`),
          );
        }
        rows.push(statRow("元数据开销", `${formatBytes(data.metaBytes)}（占 ${((data.metaBytes / Math.max(1, bytes)) * 100).toFixed(1)}%）`));
        if (data.palette) rows.push(statRow("调色板", `${data.palette} 色${data.hasTrns ? " · 带透明" : ""}`));
        if (data.gamma != null) rows.push(statRow("伽马", String(data.gamma)));
        if (data.srgb != null) rows.push(statRow("sRGB 意图", String(data.srgb)));
        if (data.time) {
          const t = data.time;
          rows.push(statRow("tIME", `${t.year}-${String(t.month).padStart(2, "0")}-${String(t.day).padStart(2, "0")} ${String(t.hour).padStart(2, "0")}:${String(t.minute).padStart(2, "0")}`));
        }
        if (data.texts.length) {
          rows.push(statRow("文本块", data.texts.map((t) => `${t.kind}:${t.keyword || "(无名)"}`).join(" / ")));
        }
        if (data.hasExif) rows.push(statRow("eXIf", "带 EXIF 块"));
        if (data.apng) rows.push(statRow("APNG", `${data.apng.frames} 帧 · 循环 ${data.apng.plays || "无限"}`));
        if (data.badCrc.length) rows.push(statRow("CRC 异常", `${data.badCrc.length} 块`));
        stats.replaceChildren(...rows);
        bars.replaceChildren(shareBar(byteBreakdown(data)));
        // 结论句自己可能已经带句号，不要再叠一个
        const text = data.verdict.join("；");
        note.textContent = /[。！？]$/.test(text) ? text : text + "。";
      }

      const saveBtn = primaryBtn("导出报告", () => {
        if (!data || !data.isPng) {
          ws.toast("先打开一张 PNG");
          return;
        }
        const list = byteBreakdown(data);
        const lines = [
          `文件：${ws.doc.file?.name || "?"}`,
          `体积：${formatBytes(bytes)}（${bytes} B）`,
          `尺寸：${data.width} × ${data.height}`,
          `色彩：${data.colorLabel} · ${data.bitDepth} 位 · ${data.channels} 通道${data.interlace ? " · 隔行" : ""}`,
          `IDAT：${data.idatCount} 块 / ${data.idatBytes} B；原始像素 ${data.rawBytes} B；压缩比 ${data.ratio.toFixed(3)}`,
          `元数据开销：${data.metaBytes} B`,
          "",
          "块体积（降序）：",
          ...list.map((r) => `  ${r.type.padEnd(5)} ${String(r.bytes).padStart(8)} B  ${(r.share * 100).toFixed(1)}%  ×${r.count}  ${CHUNK_INFO[r.type] ?? "未识别"}`),
          "",
          "结论：",
          ...data.verdict.map((v) => `- ${v}`),
        ];
        const blob = new Blob([lines.join("\n") + "\n"], { type: "text/plain;charset=utf-8" });
        const base = stripExt(baseName(ws.doc.file?.name || "image")) || "image";
        download(blob, `${base}-png.txt`);
        ws.status.done(`已导出报告 · ${formatBytes(blob.size)}`);
      });
      const againBtn = ghostBtn("重新读", () => read());

      const onDoc = () => read();
      const offLoad = ws.on("load", onDoc);
      const offSelect = ws.on("select", onDoc);

      read();

      return {
        nodes: [
          group("读数", stats, note),
          group("体积花在哪", hint("橙色的块是元数据：删了画面不变，但能瘦身。"), bars),
          group("带走", saveBtn, againBtn, hint("报告是纯文本，块体积表与结论都在里面。")),
          group(
            "怎么读",
            hint(
              "压缩比 = IDAT 字节 ÷ 原始像素字节。高于 1 说明这张压不动（噪声多，或者本来就是压缩图转存），" +
                "换编码器也救不了；低于 0.1 说明画面很平，再压的空间也有限。" +
                "PNG 的滤波器字节在 zlib 流里，不解压看不到，所以这里不给「滤波分布」。",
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
