// 信息：不是编辑器，是一张体检单。
// 尺寸、格式、体积、EXIF 全表、有没有 GPS，然后一键把元数据剥掉另存一份。

import { el } from "../../ui/dom.js";
import { formatBytes, stripExt, baseName } from "../../core/format.js";
import { inspectImage, stripExif } from "../../core/exif.js";
import { download } from "../workspace.js";
import { group, primaryBtn, hint } from "../controls.js";

const ORIENT = {
  1: "正常",
  2: "水平镜像",
  3: "旋转 180°",
  4: "垂直镜像",
  5: "顺时针 90° + 镜像",
  6: "顺时针 90°",
  7: "逆时针 90° + 镜像",
  8: "逆时针 90°",
};
const orientationName = (n) => ORIENT[n] ?? "未知";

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
    desc: "这张图到底是什么：真实尺寸、体积、完整 EXIF、有没有带定位。",
    build() {
      const basic = el("div.stats");
      const exifBody = el("div", {});
      const stripBtn = primaryBtn("剥掉元数据并下载", () => doStrip());
      // 这个按钮的可用性由「有没有 EXIF」决定，不是「有没有图」——工作台的统一守卫别碰它
      stripBtn.dataset.ownState = "1";
      stripBtn.disabled = true;
      const stripNote = hint("只删 JPEG 的 APP1 段，不重新编码 —— 画质一个像素都不变。");

      const EXIF_EMPTY = "选一张图，这里会列出它带的全部 EXIF 字段。";

      function row(label, value) {
        return el("div.stat", {}, el("span", { text: label }), el("b", { text: value }));
      }

      function renderExif(info) {
        exifBody.replaceChildren();

        if (!info.isJpeg) {
          exifBody.append(el("div.hint", { text: "只有 JPEG 会带 EXIF APP1 段。" }));
          return;
        }
        if (!info.hasExif) {
          exifBody.append(el("div.hint", { text: "这张 JPEG 没有 EXIF 段 —— 拍摄设备、时间、定位一概没有。" }));
          return;
        }

        exifBody.append(
          el("div.exif-flags", {},
            el("span.exif-flag", { text: info.hasGps ? "含 GPS 定位" : "无定位", "data-kind": info.hasGps ? "warn" : "ok" }),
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

        if (info.hasGps) {
          exifBody.append(el("div.hint.exif-warn", { text: "这张图带定位。发到网上之前，先用下面的按钮剥一遍。" }));
        }
      }

      // 每张图的 EXIF 要重新读一遍字节 —— 只在换图时做，别放在预览回调里
      let buffer = null;
      let info = null;

      async function inspect(doc) {
        buffer = null;
        info = null;
        if (!doc) {
          basic.replaceChildren(row("提示", "先选一张图片"));
          exifBody.replaceChildren(el("div.hint", { text: EXIF_EMPTY }));
          stripBtn.disabled = true;
          return;
        }
        basic.replaceChildren(
          row("尺寸", `${doc.width} × ${doc.height}`),
          row("像素", `${((doc.width * doc.height) / 1e6).toFixed(1)} MP`),
          row("格式", (doc.file.type || "未知").replace("image/", "").toUpperCase()),
          row("体积", formatBytes(doc.file.size)),
        );

        try {
          buffer = await doc.file.arrayBuffer();
          info = inspectImage(buffer);
        } catch (err) {
          exifBody.replaceChildren(el("div.hint", { text: `读不出元数据：${err.message || err}` }));
          stripBtn.disabled = true;
          return;
        }

        basic.append(row("方向", info.hasExif ? `${info.orientation}（${orientationName(info.orientation)}）` : "—"));
        renderExif(info);

        stripBtn.disabled = !(info.isJpeg && info.hasExif);
        stripNote.textContent = !info.isJpeg
          ? "这个格式不带 EXIF APP1 段，没什么可剥的。"
          : info.hasExif
            ? `将删掉 ${info.app1Count} 段 APP1，共 ${formatBytes(info.app1Bytes)}；重新编码会掉画质，这条路不会。`
            : "这张 JPEG 里没有 EXIF 段，原文件就是干净的。";
      }

      function doStrip() {
        const doc = ws.doc;
        if (!doc || !buffer) { ws.toast("先选一张图片", { type: "error" }); return; }
        const { bytes, removed } = stripExif(buffer);
        if (!removed) { ws.toast("这张图本来就没有 EXIF 段", { type: "error" }); return; }
        download(new Blob([bytes], { type: "image/jpeg" }), `${baseName(stripExt(doc.file.name))}-clean.jpg`);
        ws.status.done(`已删掉 ${formatBytes(removed)} 元数据，图片本身没动`);
      }

      const onImage = () => inspect(ws.doc);
      const offLoad = ws.on("load", onImage);
      const offSelect = ws.on("select", onImage);

      inspect(ws.doc);

      return {
        nodes: [
          group("文件", basic),
          group("元数据", exifBody),
          group("清理", stripBtn, stripNote),
        ],
        dispose() {
          offLoad();
          offSelect();
        },
      };
    },
  };
}
