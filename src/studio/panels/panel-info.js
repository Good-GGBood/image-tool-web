// 信息：不是编辑器，是一张体检单。
// 尺寸、格式、体积、EXIF 全表、有没有 GPS，然后一键把元数据剥掉另存一份。

import { el } from "../../ui/dom.js";
import { formatBytes, stripExt, baseName } from "../../core/format.js";
import { inspectFile, ORIENTATION } from "../../core/exif.js";
import { download } from "../workspace.js";
import { readPrintDpi } from "../../core/print-dpi.js";
import { field, group, primaryBtn, hint } from "../controls.js";

/** "31, 13, 4321/100" → 31.2237（度分秒拆成十进制度，好认得多） */
function dms(value) {
  if (!value) return null;
  const parts = String(value).split(",").map((p) => {
    const [n, d] = p.trim().split("/").map(Number);
    return d ? n / d : n;
  });
  if (!parts.length || parts.some((n) => !Number.isFinite(n))) return null;
  const [d = 0, m = 0, sec = 0] = parts;
  return d + m / 60 + sec / 3600;
}

function gpsText(info) {
  const pick = (tag) => info.fields.find((f) => f.ifd === "GPS" && f.tag === tag)?.value;
  const lat = dms(pick(0x0002));
  const lon = dms(pick(0x0004));
  if (lat == null || lon == null) return null;
  const ns = pick(0x0001) === "S" ? "S" : "N";
  const ew = pick(0x0003) === "W" ? "W" : "E";
  return `${lat.toFixed(5)}° ${ns}, ${lon.toFixed(5)}° ${ew}`;
}

export function infoPanel(ws) {
  return {
    title: "信息",
    desc: "查看原图尺寸、体积和打印分辨率，可试算冲印尺寸或单独移除 JPEG 的 EXIF。",
    build() {
      const basic = el("div.stats");
      const exifBody = el("div", {});
      const stripBtn = primaryBtn("移除 EXIF 并下载", () => doStrip());
      // 这个按钮的可用性由「有没有 EXIF」决定，不是「有没有图」——工作台的统一守卫别碰它
      stripBtn.dataset.ownState = "1";
      stripBtn.disabled = true;
      const stripNote = hint("");

      const EXIF_EMPTY = "选择 JPEG 图片后可查看 EXIF 字段。";

      function row(label, value) {
        return el("div.stat", {}, el("span", { text: label }), el("b", { text: value }));
      }

      function renderExif(info) {
        exifBody.replaceChildren();

        if (!info.isJpeg) {
          exifBody.append(el("div.hint", { text: "此处只列出 JPEG 的 EXIF。其他格式也可能带有元数据。" }));
          return;
        }
        if (!info.hasExif) {
          exifBody.append(el("div.hint", { text: info.app1Count ? "检测到 EXIF 段，无法解析其中的字段。" : "在 JPEG 文件头中未检测到 EXIF 段。" }));
          return;
        }

        exifBody.append(
          el("div.exif-flags", {},
            el("span.exif-flag", { text: info.hasGps ? "含 GPS 字段" : "未发现 EXIF GPS 字段", "data-kind": info.hasGps ? "warn" : "ok" }),
            el("span.exif-flag", { text: `${info.fields.length} 个字段`, "data-kind": "plain" }),
            el("span.exif-flag", { text: formatBytes(info.app1Bytes), "data-kind": "plain" }),
          ),
        );

        const rows = el("div.exif-rows");
        const coords = gpsText(info);
        if (coords) rows.append(el("div.exif-row", {}, el("span", { text: "GPS 坐标" }), el("b", { text: coords })));
        for (const f of info.fields) {
          rows.append(
            el("div.exif-row", {},
              el("span", { text: f.name ?? `0x${f.tag.toString(16).toUpperCase().padStart(4, "0")}`, title: f.ifd }),
              el("b", { text: String(f.value), title: String(f.value) }),
            ),
          );
        }
        exifBody.append(rows);

        if (info.app1Count > 1) {
          exifBody.append(hint("检测到多段 EXIF，只列出第一段可解析的字段，GPS 提示会检查每一段。"));
        }
        if (info.hasGps) {
          exifBody.append(el("div.hint.exif-warn", { text: "EXIF 中含有 GPS 信息。公开分享前请检查定位和其他元数据。" }));
        }
      }

      const trial = el("input", {
        type: "number", min: 1, max: 65535, step: "any", placeholder: "留空使用文件记录", oninput: printSize,
      });
      const density = el("div.stats");
      const physical = el("div.stats", { role: "status" });
      const printing = group("打印尺寸", density, field("按指定 DPI 试算", trial), physical,
        hint("按原图像素估算，试算不会修改文件。切换图片可沿用相同 DPI。"));
      const rounded = n => Number(n.toFixed(2));
      let fileDpi = null;

      function printSize() {
        const doc = ws.doc;
        physical.replaceChildren();
        if (!doc) return;
        if (!trial.validity.valid) {
          physical.append(hint("请输入 1 到 65535 之间的 DPI。"));
          return;
        }
        const resolution = trial.value ? { x: trial.valueAsNumber, y: trial.valueAsNumber } : fileDpi;
        if (!resolution) {
          physical.append(hint("可填写 300 等数值试算输出尺寸。"));
          return;
        }
        const w = rounded(doc.width * 25.4 / resolution.x);
        const h = rounded(doc.height * 25.4 / resolution.y);
        physical.append(row(trial.value ? "试算尺寸" : "按文件估算", w + " × " + h + " mm"));
      }

      async function inspectPrint(doc, info, signal) {
        try {
          const result = await readPrintDpi(doc.file, info, signal);
          if (signal.aborted || doc !== ws.doc) return;
          fileDpi = result;
          if (result) {
            const x = rounded(result.x), y = rounded(result.y);
            const label = (x === y ? x : x + " × " + y) + " DPI";
            density.replaceChildren(row("分辨率", label), row("来源", result.source));
          } else {
            density.replaceChildren(row("分辨率", "未读到带单位的记录"));
          }
        } catch {
          if (signal.aborted || doc !== ws.doc) return;
          density.replaceChildren(row("分辨率", "无法读取"));
        }
        printSize();
      }

      let active = null;
      let inspected = null;

      async function inspect(doc) {
        active?.abort();
        active = new AbortController();
        const { signal } = active;
        inspected = null;
        fileDpi = null;
        printing.hidden = !doc;
        density.replaceChildren(row("分辨率", "读取中…"));
        printSize();
        stripBtn.disabled = true;
        stripNote.textContent = "";
        exifBody.replaceChildren(hint("正在读取文件头…"));
        if (!doc) {
          basic.replaceChildren(row("提示", "先选一张图片"));
          exifBody.replaceChildren(hint(EXIF_EMPTY));
          return;
        }
        basic.replaceChildren(
          row("尺寸", `${doc.width} × ${doc.height}`),
          row("像素", `${((doc.width * doc.height) / 1e6).toFixed(1)} MP`),
          row("格式", (doc.file.type || "未知").replace("image/", "").toUpperCase()),
          row("体积", formatBytes(doc.file.size)),
        );

        let info;
        try {
          info = await inspectFile(doc.file, signal);
        } catch (err) {
          if (!signal.aborted) {
            density.replaceChildren(row("分辨率", "无法读取"));
            exifBody.replaceChildren(hint("无法读取元数据，" + (err.message || err)));
          }
          return;
        }
        if (signal.aborted || doc !== ws.doc) return;
        inspected = { doc, info };
        void inspectPrint(doc, info, signal);
        basic.append(row("方向", info.hasExif ? `${info.orientation}（${ORIENTATION[info.orientation] ?? "未知"}）` : "—"));
        renderExif(info);
        stripBtn.disabled = info.app1Count === 0;
        if (info.isJpeg) {
          const note = info.app1Count
            ? `将移除 ${info.app1Count} 段 EXIF，共 ${formatBytes(info.app1Bytes)}。不重新编码，原始像素及 XMP 等其他数据保留。`
            : "没有可移除的 EXIF 段。XMP 等其他元数据仍可能包含定位。";
          stripNote.textContent = note + (info.orientation !== 1
            ? " 移除方向标记可能改变图片的显示方向。若要保留当前方向，请用「转换」重新编码。" : "");
        }
      }

      function doStrip() {
        const doc = ws.doc;
        if (!doc || inspected?.doc !== doc || !inspected.info.app1Count) return;
        const { info } = inspected;
        download(info.withoutExif(), `${baseName(stripExt(doc.file.name))}-clean.jpg`);
        ws.toast(`已移除 ${formatBytes(info.app1Bytes)} 的 EXIF 数据`, { type: "ok" });
      }

      const off = ws.on("history", change => {
        if (change.switchedDoc) void inspect(ws.doc);
      });

      inspect(ws.doc);

      return {
        keepOnDocChange: true,
        nodes: [
          group("文件", basic),
          printing,
          group("元数据", exifBody),
          group("清理", stripBtn, stripNote),
        ],
        dispose() {
          active?.abort();
          inspected = null;
          off();
        },
      };
    },
  };
}
