import { createState, fitPreview, outputSize } from "../core/transform.js";
import { stateFor } from "../core/applyall.js";
import { canvasRegions } from "../core/redact.js";

/** 最大边作用于各自的成片尺寸，已经裁剪或指定宽高的图片不能退回原图比例。 */
export function limitOutput(state, edge) {
  if (!(edge > 0)) return state;
  const { width, height } = outputSize(state);
  const fit = fitPreview(width, height, edge);
  if (fit.scale === 1) return state;
  return { ...state, resize: { w: fit.width, h: fit.height } };
}

export function maskCount(ws, docs = ws.docs) {
  return docs.filter(doc => (doc === ws.doc ? ws.regions : doc.snap?.regions)?.length).length;
}

/** 统一旋转、翻转和缩放。每张图只取自己的源坐标裁剪及遮挡，再换算到实际输出。 */
export function applySource(ws, doc, shared, { keepRegions = true, keepCrop = false } = {}) {
  const state = stateFor(doc, shared);
  if (!keepRegions && !keepCrop) return { state, regions: null };
  const own = batchSource(ws, doc);
  if (keepCrop) state.crop = { ...own.state.crop };
  const regions = keepRegions && own.edits?.regions.length
    ? canvasRegions(own.edits.regions, state, outputSize(state)) : null;
  return { state, regions };
}

/** 只借用源图与附加素材，不激活文档、不改动撤销记录。 */
export function batchSource(ws, doc, edge) {
  const live = doc === ws.doc;
  const snap = live ? ws.snapshotNow() : doc.snap;
  if (!snap && !doc.edited && !live) {
    return { state: limitOutput(createState(doc.width, doc.height), edge), edits: null };
  }
  // 已有编辑但状态缺失时，不能偷偷改用未打码的原件。
  if (!snap?.state?.crop || !Array.isArray(snap.regions) ||
      (snap.regions.length && snap.regionSpace !== "source")) {
    throw new Error("无法读取「" + doc.file.name + "」的编辑记录，请打开这张图检查后再导出。");
  }
  const state = limitOutput(snap.state, edge);
  const edits = {
    ...snap, state,
    stamp: { ...snap.stamp, src: live ? ws.stamp.src : doc.logo },
    double: { ...snap.double, src: live ? ws.double.src : doc.topImage },
  };
  return { state, edits };
}
