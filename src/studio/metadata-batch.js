import { isJpeg, isPng, normalize, strip } from "../core/metastrip.js";

// 文件名可能包含姓名或地点。原名仅用于在页面中核对，不传入 ZIP。
export async function cleanMetadata(files, options, { signal, update = () => {} } = {}) {
  const opts = normalize(options);
  const entries = [];
  const rows = [];
  const digits = Math.max(3, String(files.length).length);
  for (const [i, { file, skip }] of files.entries()) {
    signal?.throwIfAborted();
    update(i + 1, files.length);
    const row = { original: file.name, reason: skip || "", name: "" };
    rows.push(row);
    if (skip) continue;
    try {
      // MIME 和文件名可能不准确。只读取文件头即可跳过不支持的格式。
      const head = new Uint8Array(await file.slice(0, 12).arrayBuffer());
      signal?.throwIfAborted();
      const png = isPng(head);
      if (!png && !isJpeg(head)) {
        row.reason = "不支持此格式";
        continue;
      }
      const bytes = new Uint8Array(await file.arrayBuffer());
      signal?.throwIfAborted();
      const result = strip(bytes, opts);
      if (!result.removed) {
        row.reason = "没有匹配的可移除项";
        continue;
      }
      const name = "image-" + String(i + 1).padStart(digits, "0") + (png ? ".png" : ".jpg");
      const blob = new Blob([result.bytes], { type: png ? "image/png" : "image/jpeg" });
      entries.push({ name, blob });
      row.name = name;
    } catch {
      signal?.throwIfAborted();
      row.reason = "读取或处理失败";
    }
  }
  return { entries, rows };
}

export function metadataFiles(ws, docs) {
  return docs.map(doc => {
    const regions = doc === ws.doc ? ws.regions : doc.snap?.regions;
    let skip = "";
    if (regions?.length) skip = "包含打码，请先导入已遮挡的成品";
    else if (doc.edited && !Array.isArray(regions)) skip = "缺少编辑记录";
    return { file: doc.file, skip };
  });
}
