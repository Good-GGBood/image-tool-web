// 内嵌数据：把这张图编成 data URI，直接贴进 HTML / CSS / JS / Markdown。
// 不下载文件，产出的是可以直接复制的文本。

import { outputSize } from "../../core/transform.js";
import { makeCanvas, encodeCanvas } from "../../core/encode.js";
import { formatBytes, stripExt, baseName } from "../../core/format.js";
import {
  DEFAULT as URI_DEFAULT,
  KINDS,
  MIMES,
  dataUriOf,
  reportOf,
  snippetOf,
} from "../../core/datauri.js";
import { el } from "../../ui/dom.js";
import { field, group, seg, slider, formatSeg, primaryBtn, ghostBtn, hint, statRow } from "../controls.js";
import { currentCanvas } from "../workspace.js";

const PREVIEW_EDGE = 1200;

export function dataUriPanel(ws) {
  return {
    title: "内嵌数据",
    desc: "把这张图编成 data URI，贴进 HTML、CSS、JS 或 Markdown 里，页面就不用再请求图床。小图标、配色卡适合这么干，大照片会撑爆页面。",
    build() {
      const opts = { ...URI_DEFAULT, quality: Math.round(URI_DEFAULT.quality * 100), name: "img" };
      let fmt = opts.format;
      let uri = "";
      let rawBytes = 0;
      let busy = false;

      const stats = el("div.stats");
      const out = el("textarea.uri-out", {
        rows: 6,
        readonly: true,
        spellcheck: false,
        placeholder: "选好格式，上面的数会自己出来",
      });

      const kindSeg = seg(KINDS, opts.kind, (key) => {
        opts.kind = key;
        paintSnippet();
      });

      const fmtSeg = formatSeg(["webp", "png", "jpeg"], fmt, (f) => {
        fmt = f;
        qualityField.hidden = f !== "jpeg" && f !== "webp";
        rebuild();
      });

      const quality = slider({
        min: 40,
        max: 95,
        value: opts.quality,
        format: (v) => `${v}%`,
        onInput: (v) => {
          opts.quality = v;
          rebuild();
        },
      });
      const qualityField = field("质量", quality.input, quality.out);

      const maxWidth = slider({
        min: 0,
        max: 1600,
        step: 20,
        value: opts.width,
        format: (v) => (v === 0 ? "原尺寸" : `缩到 ${v}px 宽`),
        onInput: (v) => {
          opts.width = v;
          rebuild();
        },
      });

      const altInput = el("input", {
        type: "text",
        value: opts.alt,
        placeholder: "写在 alt 里的说明（可选）",
        oninput: () => {
          opts.alt = altInput.value;
          paintSnippet();
        },
      });

      const nameInput = el("input", {
        type: "text",
        value: opts.name,
        placeholder: "变量名（JS 用）",
        oninput: () => {
          opts.name = nameInput.value.trim() || "img";
          paintSnippet();
        },
      });

      function paintSnippet() {
        const text = snippetOf(uri, opts.kind, { alt: opts.alt, name: opts.name });
        out.value = text;
      }

      function syncStats(info) {
        if (!ws.doc) {
          stats.replaceChildren(statRow("提示", "先选一张图片"));
          return;
        }
        if (!info) {
          stats.replaceChildren(statRow("状态", "正在编码…"));
          return;
        }
        const src = outputSize(ws.state);
        const rows = [
          statRow("原尺寸", `${src.width} × ${src.height}`),
          statRow("编成", `${fmt.toUpperCase()} · ${formatBytes(info.rawBytes)}`),
          statRow("内嵌后", `${formatBytes(info.uriBytes)} · ${info.chars} 字符`),
          statRow("膨胀", `${info.ratio.toFixed(2)} 倍`),
        ];
        // 内嵌的体积永远比原图大（base64 吃 4/3），所以「提醒」不按倍数判断，
        // 而是按贴进页面后的绝对长度：超过 200KB 基本就该换图床了
        if (info.uriBytes > 200000) {
          rows.push(statRow("提醒", "这段太大，贴进页面会拖慢首屏"));
        }
        stats.replaceChildren(...rows);
      }

      async function rebuild() {
        if (!ws.doc) {
          uri = "";
          rawBytes = 0;
          out.value = "";
          syncStats(null);
          return;
        }
        if (busy) return;
        busy = true;
        syncStats(null);
        ws.status.show("正在编码…");
        try {
          let source = currentCanvas(ws, PREVIEW_EDGE);
          if (opts.width > 0 && source.width > opts.width) {
            const k = opts.width / source.width;
            const w = opts.width;
            const h = Math.max(1, Math.round(source.height * k));
            const small = makeCanvas(w, h);
            const sc = small.getContext("2d");
            sc.imageSmoothingQuality = "high";
            sc.drawImage(source, 0, 0, w, h);
            source = small;
          }
          const qualityValue = fmt === "png" ? undefined : opts.quality / 100;
          const blob = await encodeCanvas(source, { format: fmt, quality: qualityValue });
          const bytes = new Uint8Array(await blob.arrayBuffer());
          rawBytes = bytes.length;
          uri = dataUriOf(bytes, fmt);
          paintSnippet();
          const info = reportOf({ rawBytes, uri, width: source.width, height: source.height });
          syncStats(info);
          ws.status.done(`已编成 ${formatBytes(info.uriBytes)} 的 data URI`);
        } catch (err) {
          uri = "";
          out.value = "";
          stats.replaceChildren(statRow("出错", err.message));
          ws.status.error("编码失败");
        } finally {
          busy = false;
        }
      }

      const copyBtn = primaryBtn("复制这段", async () => {
        if (!out.value) return;
        try {
          await navigator.clipboard.writeText(out.value);
          ws.status.done(`已复制 ${out.value.length} 个字符`);
        } catch {
          out.select();
          ws.toast("浏览器没让复制，代码已全选，按 Ctrl+C 带走", { type: "error", ttl: 4500 });
        }
      });

      const txtBtn = ghostBtn("存成 .txt", async () => {
        if (!out.value) return;
        const base = stripExt(baseName(ws.doc?.file?.name || "image")) || "image";
        const text = out.value.endsWith("\n") ? out.value : `${out.value}\n`;
        const blob = new Blob([text], { type: "text/plain;charset=utf-8" });
        const { download } = await import("../workspace.js");
        download(blob, `${base}-datauri.txt`);
        ws.status.done(`已存 ${formatBytes(blob.size)} 的文本`);
      });

      qualityField.hidden = fmt === "png";

      const onImage = () => rebuild();
      const off1 = ws.on("load", onImage);
      const off2 = ws.on("select", onImage);

      if (ws.doc) rebuild();
      else syncStats(null);

      return {
        nodes: [
          group("格式", fmtSeg, qualityField, field("缩放", maxWidth.input, maxWidth.out)),
          group("贴法", kindSeg, field("说明", altInput), field("变量名", nameInput)),
          group("结果", out, hint("点文本框全选。这段直接粘进代码里就能用，不用另外存图。")),
          group("体积账", stats),
          group(
            "带走",
            copyBtn,
            txtBtn,
            hint("浏览器对单条 data URI 有长度上限（Chrome 约 2MB），大肠面的照片编进去很容易超。"),
          ),
        ],
        dispose() {
          off1();
          off2();
        },
      };
    },
  };
}
