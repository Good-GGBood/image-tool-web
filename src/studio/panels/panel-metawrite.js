// 元数据写回：把描述、作者、版权写进 JPEG 的 EXIF 或 PNG 的文本块。
// 唯一一个改文件但不改像素的面板，所以不走工作区状态、也不进撤销栈。

import { el } from "../../ui/dom.js";
import { DEFAULT, FIELDS, countOf, isEmpty, normalize, readMeta, supports, writeMeta } from "../../core/metawrite.js";
import { encodeCanvas } from "../../core/encode.js";
import { baseName, formatBytes, stripExt } from "../../core/format.js";
import { currentCanvas, download } from "../workspace.js";
import { field, group, seg, formatSeg, slider, primaryBtn, ghostBtn, statRow, hint } from "../controls.js";

const EXT = { jpeg: "jpg", png: "png" };

export function metawritePanel(ws) {
  return {
    title: "元数据写回",
    desc: "往文件里写描述、作者、版权这一行信息。JPEG 写进 EXIF，PNG 写进 iTXt 文本块。画面一个像素都不动，只在编码完成之后插一段字节。",
    build() {
      let meta = { ...DEFAULT };
      const opts = { format: "jpeg", quality: 0.92 };
      const info = el("div.stats");
      const note = hint("");

      const inputs = {};
      const rows = FIELDS.map(([key, label]) => {
        const input = el("input", {
          type: "text",
          value: "",
          placeholder: key === "dateTime" ? "2026-12-07 10:30:00" : "留空就不写",
          oninput: () => {
            meta[key] = input.value;
            sync();
          },
        });
        inputs[key] = input;
        return field(label, input);
      });

      const readBtn = ghostBtn("从原图读进来", () => read());
      const clearBtn = ghostBtn("清空", () => {
        meta = { ...DEFAULT };
        syncInputs();
        sync();
      });

      const fmtSeg = formatSeg(["jpeg", "png"], opts.format, (v) => {
        opts.format = v;
        sync();
      });
      const quality = slider({
        min: 30, max: 95, step: 1, value: Math.round(opts.quality * 100),
        format: (v) => (v >= 95 ? "最高" : `${v}%`),
        onInput: (v) => { opts.quality = v / 100; sync(); },
      });
      const qualityField = field("质量", quality.input, quality.out);

      const saveBtn = primaryBtn("写入并导出", () => save());

      function syncInputs() {
        for (const [key] of FIELDS) inputs[key].value = meta[key] ?? "";
      }

      function sync() {
        const n = countOf(meta);
        const ok = supports(opts.format);
        qualityField.hidden = opts.format === "png";
        note.textContent = ok
          ? "JPEG 与 PNG 都能写。存成 WebP 不行 —— 那种容器没有放这些字段的地方。"
          : "这种格式塞不进元数据。";
        note.classList.toggle("is-warn", !ok);

        if (!ws.doc) {
          info.replaceChildren(statRow("提示", "先选一张图片"));
          saveBtn.disabled = true;
          return;
        }
        const src = ws.doc ? { width: ws.doc.width, height: ws.doc.height } : { width: 0, height: 0 };
        info.replaceChildren(
          statRow("状态", isEmpty(meta) ? "还没填，导出就是不带这些字段" : `填了 ${n} 项`),
          statRow("格式", ok ? (opts.format === "png" ? "PNG（iTXt 文本块）" : "JPEG（EXIF）") : "这个格式写不进去"),
          statRow("原图", src.width ? `${src.width} × ${src.height}` : "—"),
        );
        saveBtn.disabled = !ok;
      }

      async function read() {
        if (!ws.doc?.file) return;
        try {
          const got = readMeta(new Uint8Array(await ws.doc.file.arrayBuffer()));
          meta = got;
          syncInputs();
          sync();
          const n = countOf(meta);
          ws.toast(n ? `读进来 ${n} 项` : "原图里没有这几项", { type: n ? "success" : "error", ttl: 3000 });
        } catch (err) {
          ws.toast(String(err.message || err), { type: "error", ttl: 5000 });
        }
      }

      async function save() {
        if (!ws.doc || saveBtn.disabled) return;
        const label = saveBtn.textContent;
        saveBtn.disabled = true;
        saveBtn.textContent = "正在写入…";
        try {
          // 元数据只能加在编码完成的字节上：先按当前画面编码，再把段插进去。
          const blob = await encodeCanvas(currentCanvas(ws), { format: opts.format, quality: opts.quality });
          const bytes = new Uint8Array(await blob.arrayBuffer());
          const out = writeMeta(bytes, normalize(meta), { format: opts.format });
          if (!out.format) throw new Error("这个格式写不进去");
          const base = stripExt(baseName(ws.doc.file?.name || "image")) || "image";
          const name = `${base}-meta.${EXT[out.format] ?? "bin"}`;
          download(new Blob([out.bytes], { type: blob.type }), name);
          ws.toast(`已写入 ${out.added} 段 · ${formatBytes(out.bytes.length)}`, { type: "success", ttl: 3000 });
        } catch (err) {
          ws.toast(String(err.message || err), { type: "error", ttl: 5000 });
        } finally {
          saveBtn.textContent = label;
          saveBtn.disabled = !supports(opts.format);
        }
      }

      const offLoad = ws.on("load", () => { meta = { ...DEFAULT }; syncInputs(); sync(); });
      const offSelect = ws.on("select", sync);
      const offHistory = ws.on("history", sync);

      syncInputs();
      sync();

      return {
        nodes: [
          group("写什么", ...rows),
          group("来源", readBtn, clearBtn, hint("读的是原文件里已有的那几项，读不到就空着。")),
          group("输出格式", fmtSeg, qualityField, note),
          group("结果", info),
          group("带走", saveBtn, hint("存成 JPEG 时 EXIF 会连同方向标记一起重写，所以导出的图不会歪；存成 PNG 只多一个文本块，体积几乎不变。")),
        ],
        dispose() {
          offLoad();
          offSelect();
          offHistory();
        },
      };
    },
  };
}
