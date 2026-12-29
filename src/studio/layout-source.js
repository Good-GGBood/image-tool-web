import { outputSize } from "../core/transform.js";
import { drawStitch } from "../core/stitch.js";
import { renderToCanvas } from "../core/pipeline.js";
import { batchSource, limitOutput } from "./batch-source.js";
import { effectOptsOf } from "./workspace.js";
import { sourcePicker } from "./source-picker.js";

// 预览缓存只保存经过编辑的小图，累计最多约 8 MB 的 RGBA 像素。
const CACHE_PIXELS = 2_000_000;

export function layoutInputs(ws, docs, edited) {
  return docs.map(doc => {
    if (!edited) return { doc, width: doc.width, height: doc.height };
    const { state, edits } = batchSource(ws, doc);
    return { doc, state, edits, ...outputSize(state) };
  });
}

export function releaseLayoutInputs(items) {
  for (const item of items) {
    if (item.preview) item.preview.width = item.preview.height = 0;
    item.preview = null;
  }
}

function imageProvider(preview) {
  let cached = 0;
  return (item, edge) => {
    if (!item.edits) return { image: item.doc.source };
    const state = limitOutput(item.state, edge);
    const { width, height } = outputSize(state);
    const keep = preview && cached + width * height <= CACHE_PIXELS;
    if (keep) cached += width * height;
    if (preview && item.preview && (!keep || item.preview.width !== width || item.preview.height !== height)) {
      item.preview.width = item.preview.height = 0;
      item.preview = null;
    }
    let image = preview && item.preview;
    if (!image) {
      const opts = effectOptsOf(item.edits, { state });
      image = renderToCanvas(item.doc.source, state, opts).canvas;
      if (keep) item.preview = image;
    }
    return {
      image, ratioX: width / item.width, ratioY: height / item.height,
      release: keep ? null : () => { image.width = image.height = 0; },
    };
  };
}

export function paintStitch(ctx, items, layout, w, h, bg, preview = false) {
  const x = w / layout.width;
  const y = h / layout.height;
  const provide = imageProvider(preview);
  function imageFor(index, cell) {
    const item = items[index];
    // 网格填满模式只截取源图的中间一块，需按取样区计算所需的分辨率。
    const scale = Math.min(1, Math.max(x * cell.w / cell.sw, y * cell.h / cell.sh));
    return provide(item, Math.max(1, Math.ceil(Math.max(item.width, item.height) * scale)));
  }

  ctx.save();
  try {
    ctx.scale(x, y);
    drawStitch(ctx, imageFor, layout, 1, bg);
  } finally {
    ctx.restore();
  }
}

/** 联系表、装订和动图共用。只留当前页或帧的预览，按目标尺寸逐张渲染。 */
export function layoutSources(ws, changed) {
  const opts = {};
  const picker = sourcePicker(ws, opts, changed);
  let items = [];
  let previewPage = null;
  const cached = new Set();
  let error = "";
  function clearPage() {
    releaseLayoutInputs(cached);
    cached.clear();
  }
  function dispose() {
    clearPage();
    items = [];
    previewPage = null;
  }
  function sync() {
    dispose();
    picker.sync();
    error = "";
    try {
      items = layoutInputs(ws, ws.docs, opts.edited);
    } catch (err) {
      error = err.message || "读取编辑记录失败，请检查图片";
    }
  }
  function valid() {
    if (error) ws.toast(error, { type: "error" });
    return !error;
  }
  function paint(page = null) {
    const preview = page !== null;
    if (preview && previewPage !== page) {
      clearPage();
      previewPage = page;
    }
    const provide = imageProvider(preview);
    return {
      images: items,
      drawImage(ctx, item, x, y, w, h) {
        if (!item.edits) {
          ctx.drawImage(item.doc.source, x, y, w, h);
          return;
        }
        // 联系表预览会缩放画布，装订页有时会在格子内旋转。
        const { a, b, c, d } = ctx.getTransform();
        const edge = Math.ceil(Math.max(w * Math.hypot(a, b), h * Math.hypot(c, d)));
        const layer = provide(item, Math.max(1, edge));
        if (preview && item.preview) cached.add(item);
        try {
          ctx.drawImage(layer.image, x, y, w, h);
        } finally {
          layer.release?.();
        }
      },
    };
  }
  return { node: picker.node, sync, dispose, valid, paint, get items() { return items; }, get error() { return error; } };
}
