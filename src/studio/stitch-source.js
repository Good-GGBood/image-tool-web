import { outputSize } from "../core/transform.js";
import { drawStitch } from "../core/stitch.js";
import { renderToCanvas } from "../core/pipeline.js";
import { batchSource, limitOutput } from "./batch-source.js";
import { effectOptsOf } from "./workspace.js";

// 预览缓存只保存经过编辑的小图，累计最多约 8 MB 的 RGBA 像素。
const CACHE_PIXELS = 2_000_000;

export function stitchInputs(ws, docs, edited) {
  return docs.map(doc => {
    if (!edited) return { doc, width: doc.width, height: doc.height };
    const { state, edits } = batchSource(ws, doc);
    return { doc, state, edits, ...outputSize(state) };
  });
}

export function releaseStitchInputs(items) {
  for (const item of items) {
    if (item.preview) item.preview.width = item.preview.height = 0;
    item.preview = null;
  }
}

export function paintStitch(ctx, items, layout, w, h, bg, preview = false) {
  const x = w / layout.width;
  const y = h / layout.height;
  let cached = 0;
  function imageFor(index, cell) {
    const item = items[index];
    if (!item.edits) return { image: item.doc.source };

    // 网格填满模式只截取源图的中间一块，需按取样区计算所需的分辨率。
    const scale = Math.min(1, Math.max(x * cell.w / cell.sw, y * cell.h / cell.sh));
    const edge = Math.max(1, Math.ceil(Math.max(item.width, item.height) * scale));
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
  }

  ctx.save();
  try {
    ctx.scale(x, y);
    drawStitch(ctx, imageFor, layout, 1, bg);
  } finally {
    ctx.restore();
  }
}
