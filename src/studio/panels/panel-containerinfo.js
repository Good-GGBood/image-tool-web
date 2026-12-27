// WebP / AVIF 容器体检：只读容器结构，不解像素。
//
// 跟前面两项凑成一套：JPEG 读段、PNG 读块、这个读 WebP 的 RIFF 块与 AVIF 的 ISOBMFF 盒。
// 三种格式的「怎么存下来的」都只在结构里，而结构只有几 KB。
//
// 为什么两个格式放一个面板：它们的共同点是「容器」而不是「压缩算法」，问的问题一样
// （多大画布、几位位深、带不带 alpha、元数据吃掉多少、是不是多帧），界面也就能共用一套读数。

import { inspectContainer } from "../../core/containerinfo.js";
import { baseName, formatBytes, stripExt } from "../../core/format.js";
import { el } from "../../ui/dom.js";
import { ghostBtn, group, hint, primaryBtn, statRow } from "../controls.js";
import { download } from "../workspace.js";

export function containerInfoPanel(ws) {
  return {
    title: "WebP / AVIF 体检",
    desc: "只读容器结构：WebP 的有损/无损/扩展与 RIFF 块，AVIF 的主品牌、位深、色度采样与元数据盒；不解像素，可导出报告。",
    build() {
      const stats = el("div.stats");
      const blocks = el("div.hint");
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
          data = inspectContainer(new Uint8Array(buf));
        } catch (err) {
          data = null;
          ws.toast(`读不出来：${err.message || err}`, { type: "error", ttl: 5000 });
        }
        refresh();
      }

      function refresh() {
        if (!ws.doc) {
          stats.replaceChildren(statRow("提示", "先选一张图片"));
          blocks.textContent = "";
          note.textContent = "";
          return;
        }
        if (!data) {
          stats.replaceChildren(statRow("提示", "正在读容器…"));
          blocks.textContent = "";
          return;
        }
        if (data.kind === "other") {
          stats.replaceChildren(
            statRow("格式", "不是 WebP / AVIF"),
            statRow("体积", formatBytes(bytes)),
            statRow("说明", "JPEG 看「JPEG 体检」，PNG 看「PNG 体检」"),
          );
          blocks.textContent = "";
          note.textContent = data.error || "";
          return;
        }
        const rows = [statRow("容器", data.kind === "webp" ? "WebP（RIFF）" : "AVIF（ISOBMFF）"), statRow("体积", formatBytes(bytes))];
        if (data.kind === "webp") {
          rows.push(
            statRow("类型", data.variant),
            statRow("画布", data.width && data.height ? `${data.width} × ${data.height}` : "读不出"),
            statRow("alpha", data.alpha ? "有" : "无"),
            statRow("动画", data.animated ? `${data.frames} 帧 · 循环 ${data.loop || "无限"}` : "静态"),
            statRow("块数", `${data.chunks.length} 个`),
            statRow("图像数据", formatBytes(data.imageBytes)),
            statRow("元数据", `${formatBytes(data.metaBytes)}${data.hasIcc ? " · ICC" : ""}${data.hasExif ? " · Exif" : ""}${data.hasXmp ? " · XMP" : ""}`),
          );
          blocks.textContent = data.chunks.map((c) => `${c.type.trim() || "?"} ${c.size} B`).join(" · ");
        } else {
          rows.push(
            statRow("主品牌", `${data.brand}${data.sequence ? "（序列）" : ""}`),
            statRow("兼容品牌", data.brands.join(" / ") || "无"),
            statRow("尺寸", data.width && data.height ? `${data.width} × ${data.height}` : "读不出"),
            statRow("位深 / 采样", data.depth ? `${data.depth} 位 · ${data.chroma} · profile ${data.profile}` : "没有 av1C"),
            statRow("alpha 轨", data.hasAlpha ? "有（auxC）" : "无"),
            statRow("元数据", `Exif ${data.hasExif ? "有" : "无"} · XMP ${data.hasXmp ? "有" : "无"}`),
            statRow("mdat / meta", `${formatBytes(data.mdatBytes)} / ${formatBytes(data.metaBytes)}`),
            statRow("盒数", `${data.boxes.length} 个（含嵌套）`),
          );
          const top = data.boxes.filter((b) => b.depth === 0).map((b) => `${b.type} ${b.size} B`);
          blocks.textContent = top.join(" · ");
        }
        stats.replaceChildren(...rows);
        // 每条结论自己可能带句号，先削掉再统一用「；」连起来
        const text = data.verdict.map((v) => v.replace(/[。；]+$/, "")).join("；");
        note.textContent = text + "。";
      }

      const saveBtn = primaryBtn("导出报告", () => {
        if (!data || data.kind === "other") {
          ws.toast("先打开一张 WebP 或 AVIF");
          return;
        }
        const lines = [
          `文件：${ws.doc.file?.name || "?"}`,
          `体积：${formatBytes(bytes)}（${bytes} B）`,
          `容器：${data.kind === "webp" ? "WebP（RIFF）" : "AVIF（ISOBMFF）"}`,
        ];
        if (data.kind === "webp") {
          lines.push(
            `类型：${data.variant}`,
            `画布：${data.width} × ${data.height}`,
            `alpha：${data.alpha ? "有" : "无"}；动画：${data.animated ? `${data.frames} 帧 / 循环 ${data.loop || "无限"}` : "静态"}`,
            `图像数据：${data.imageBytes} B；元数据：${data.metaBytes} B`,
            "",
            "块列表：",
            ...data.chunks.map((c) => `  ${c.type} ${String(c.size).padStart(8)} B`),
          );
        } else {
          lines.push(
            `主品牌：${data.brand}（兼容 ${data.brands.join(" ")}）`,
            `尺寸：${data.width} × ${data.height}`,
            `位深：${data.depth || "?"} 位；色度：${data.chroma || "?"}；profile：${data.profile}`,
            `alpha 轨：${data.hasAlpha ? "有" : "无"}；Exif：${data.hasExif ? "有" : "无"}；XMP：${data.hasXmp ? "有" : "无"}`,
            `mdat：${data.mdatBytes} B；meta：${data.metaBytes} B`,
            "",
            "盒列表（含嵌套，缩进表示层级）：",
            ...data.boxes.slice(0, 200).map((b) => `  ${"  ".repeat(b.depth)}${b.type} ${b.size} B`),
          );
        }
        lines.push("", "结论：", ...data.verdict.map((v) => `- ${v}`));
        const blob = new Blob([lines.join("\n") + "\n"], { type: "text/plain;charset=utf-8" });
        const base = stripExt(baseName(ws.doc.file?.name || "image")) || "image";
        download(blob, `${base}-container.txt`);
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
          group("容器里的块", blocks),
          group("带走", saveBtn, againBtn, hint("报告是纯文本，块/盒列表与结论都在里面。")),
          group(
            "怎么读",
            hint(
              "WebP 的三种变体差在压缩方式：VP8 有损、VP8L 无损、VP8X 扩展（带 alpha / 动画 / 元数据时用它）。" +
                "AVIF 是盒中盒：主品牌 avif 是静态、avis 是序列；位深与色度采样从 av1C 里按位读，没有 av1C 就只报尺寸。" +
                "两种格式的元数据（ICC / Exif / XMP）都能删，删了画面不变。",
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
