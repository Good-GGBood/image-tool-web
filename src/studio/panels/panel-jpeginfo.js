// JPEG 体检：不解像素，只读文件里的段 —— 量化表、采样因子、扫描段、重启间隔、附加数据。
//
// 为什么放「诊断」：它跟「画质体检」是一对。画质体检量像素（锐度/噪点/块效应），
// 这个读文件怎么存的（q 多少、4:2:0 还是 4:4:4、渐进还是基线）。像素指标答不出这些，
// 而段头几 KB 就能答，且对 4000×3000 的大图也是毫秒级。
//
// 面板只画：8×8 量化表网格 + 几行读数 + 一句话结论 + 报告导出。

import {
  MARKERS,
  STD_LUMA,
  estimateQuality,
  parseJpeg,
  summary,
} from "../../core/jpeginfo.js";
import { baseName, formatBytes, stripExt } from "../../core/format.js";
import { el } from "../../ui/dom.js";
import { field, ghostBtn, group, hint, primaryBtn, statRow } from "../controls.js";
import { download } from "../workspace.js";

/** 把一张 8×8 量化表画成带数值的网格：数字越大 = 这一档被压得越狠 */
function tableGrid(raster, title) {
  const box = el("div.qtable");
  box.append(el("div.qtable-title", { text: title }));
  const grid = el("div.qtable-grid");
  let max = 1;
  for (const v of raster) if (v > max) max = v;
  for (let i = 0; i < 64; i += 1) {
    const v = raster[i];
    const t = Math.min(1, v / max);
    // 白 → 橙红：越压越深
    const cell = el("div.qcell", {
      text: String(v),
      style: `background:rgba(214,74,32,${(t * 0.85).toFixed(3)});color:${t > 0.55 ? "#fff" : "#333"}`,
    });
    grid.append(cell);
  }
  box.append(grid);
  return box;
}

export function jpegInfoPanel(ws) {
  return {
    title: "JPEG 体检",
    desc: "只读文件结构：量化表、色度采样、渐进/基线、扫描段、附加数据 —— 回答「这张是按什么质量存下来的」。",
    build() {
      const stats = el("div.stats");
      const tables = el("div.qtables");
      const note = el("div.hint");
      let data = null; // summary 结果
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
          data = summary(new Uint8Array(buf));
        } catch (err) {
          data = null;
          ws.toast(`读不出来：${err.message || err}`, { type: "error", ttl: 5000 });
        }
        refresh();
      }

      function refresh() {
        if (!ws.doc) {
          stats.replaceChildren(statRow("提示", "先选一张图片"));
          tables.replaceChildren();
          note.textContent = "";
          return;
        }
        if (!data) {
          stats.replaceChildren(statRow("提示", "正在读段…"));
          tables.replaceChildren();
          return;
        }
        if (!data.isJpeg) {
          stats.replaceChildren(
            statRow("格式", "不是 JPEG"),
            statRow("体积", formatBytes(bytes)),
            statRow("说明", "PNG / WebP / AVIF 没有量化表与色度采样"),
          );
          tables.replaceChildren();
          note.textContent = "想体检压缩痕迹，先用「格式转换」导出一份 JPEG，再打开这个工具。";
          return;
        }
        const q = data.quality?.luma;
        const qc = data.quality?.chroma;
        const rows = [
          statRow("尺寸", `${data.width} × ${data.height}`),
          statRow("体积", formatBytes(bytes)),
          statRow("编码", data.progressive ? "渐进式（progressive）" : "基线（baseline）"),
          statRow("色度采样", data.sampling),
          statRow("估计质量", q ? `q${q.quality}（残差 ${q.error.toFixed(1)}）` : "无亮度表"),
        ];
        if (qc) rows.push(statRow("色度表", `q${qc.quality}（残差 ${qc.error.toFixed(1)}）`));
        rows.push(
          statRow("扫描段", `${data.scans} 个${data.restartInterval ? ` · 每 ${data.restartInterval} MCU 重启` : ""}`),
          statRow("量化表", `${data.tables.length} 张${data.tables.some((t) => t.precision === 16) ? "（含 16 位）" : ""}`),
          statRow("APP 段", data.apps.length ? data.apps.map((a) => a.name).join(" / ") : "无"),
        );
        if (data.comments.length) rows.push(statRow("注释", data.comments[0].slice(0, 40)));
        if (data.trailing) rows.push(statRow("附加数据", `${data.trailing} 字节（EOI 之后）`));
        stats.replaceChildren(...rows);

        const blocks = [];
        data.tables.forEach((t, i) => {
          const name = i === 0 ? "亮度表（Y）" : i === 1 ? "色度表（Cb/Cr）" : `表 ${t.id}`;
          blocks.push(tableGrid(t.raster, name));
        });
        if (!data.tables.length) blocks.push(el("div.hint", { text: "这张 JPEG 里没有量化表段（DQT）—— 可能不是完整文件。" }));
        tables.replaceChildren(...blocks);

        note.textContent = data.verdict.join("；") + "。";
      }

      const saveBtn = primaryBtn("导出报告", () => {
        if (!data || !data.isJpeg) {
          ws.toast("先打开一张 JPEG");
          return;
        }
        const q = data.quality?.luma;
        const lines = [
          `文件：${ws.doc.file?.name || "?"}`,
          `体积：${formatBytes(bytes)}（${bytes} B）`,
          `尺寸：${data.width} × ${data.height}`,
          `编码：${data.progressive ? "渐进式" : "基线"}`,
          `色度采样：${data.sampling}`,
          `估计质量：${q ? `q${q.quality}，残差 ${q.error.toFixed(2)}` : "无亮度表"}`,
          `色度表：${data.quality?.chroma ? `q${data.quality.chroma.quality}，残差 ${data.quality.chroma.error.toFixed(2)}` : "无"}`,
          `扫描段：${data.scans}`,
          `重启间隔：${data.restartInterval || 0}`,
          `APP 段：${data.apps.map((a) => `${a.name}(${a.size}B)`).join(" ") || "无"}`,
          `EOI 后附加：${data.trailing} B`,
          "",
          "亮度量化表（栅格顺序）：",
          ...Array.from({ length: 8 }, (_, r) => data.tables[0].raster.slice(r * 8, r * 8 + 8).map((v) => String(v).padStart(4)).join("")),
          "",
          "结论：",
          ...data.verdict.map((v) => `- ${v}`),
        ];
        const blob = new Blob([lines.join("\n") + "\n"], { type: "text/plain;charset=utf-8" });
        const base = stripExt(baseName(ws.doc.file?.name || "image")) || "image";
        download(blob, `${base}-jpeg.txt`);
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
          group("量化表", hint("数字越大 = 这一档被压得越狠。左上角低频（亮度轮廓），右下角高频（细节纹理）。"), tables),
          group("带走", saveBtn, againBtn, hint("报告是纯文本，可以直接贴给别人看。")),
          group(
            "怎么读",
            hint(
              "「估计质量」是按 IJG 标准量化表反推的，残差大就说明这张用的是自定义表（相机、Photoshop、mozjpeg 各有各的表）。" +
                "文件里没有「被存过几次」这个字段 —— 表只能看出最后一次是按什么质量存的，看不出历史。",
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
