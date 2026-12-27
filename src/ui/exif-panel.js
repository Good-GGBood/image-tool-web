// 导出前给用户看一眼"原图里带了什么元数据"——导出走 canvas 重编码，这些都会被丢掉。

import { el } from "./dom.js";
import { inspectFile, ORIENTATION } from "../core/exif.js";

export function createExifPanel() {
  const body = el("div.exif-body");
  const node = el("div.exif", {}, body);

  let active = null;
  async function show(file) {
    clear();
    active = new AbortController();
    const { signal } = active;
    node.hidden = false;
    body.replaceChildren(el("div.hint", { text: "读取中…" }));

    let info = null;
    try {
      info = (await inspectFile(file, signal)).summary;
    } catch {
      info = null;
    }
    if (signal.aborted) return;
    if (!info) {
      node.hidden = true;
      return;
    }

    const rows = [];
    if (info.make || info.model) {
      rows.push(["相机", [info.make, info.model].filter(Boolean).join(" ")]);
    }
    if (info.original) rows.push(["拍摄时间", info.original.replace(/^(\d{4}):(\d{2}):(\d{2})/, "$1-$2-$3")]);
    else if (info.dateTime) rows.push(["修改时间", info.dateTime.replace(/^(\d{4}):(\d{2}):(\d{2})/, "$1-$2-$3")]);
    if (info.software) rows.push(["软件", info.software]);
    if (info.orientation && info.orientation !== 1) {
      rows.push(["方向标记", ORIENTATION[info.orientation] ?? `#${info.orientation}`]);
    }

    const list = el("div.exif-rows");
    for (const [k, v] of rows) {
      list.append(el("div.exif-row", {}, el("span", { text: k }), el("b", { text: v })));
    }

    const warn = el("div.exif-warn");
    if (info.hasGps) warn.append(el("div.exif-flag", { text: "含 GPS 定位" }));
    if (rows.length) warn.append(el("div.hint", { text: "导出时会一并移除，不会带走相机型号、拍摄时间或定位。" }));
    else warn.append(el("div.hint", { text: "导出时会移除全部元数据。" }));

    body.replaceChildren(...(rows.length ? [list] : []), warn);
  }

  function clear() {
    active?.abort();
    active = null;
    node.hidden = true;
    body.replaceChildren();
  }

  clear();
  return { node, show, clear };
}
