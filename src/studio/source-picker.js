import { maskCount } from "./batch-source.js";
import { group, hint, seg } from "./controls.js";

/** 只有显式选择原图才可在有遮挡时覆盖自动选择。 */
export function sourcePicker(ws, opts, cancel) {
  let chosen = false;
  const note = hint("");
  const control = seg([[false, "列表原图"], [true, "各自编辑"]], false, edited => {
    chosen = true;
    if (opts.edited === edited) return;
    opts.edited = edited;
    sync();
    cancel();
  });
  control.setAttribute("aria-label", "图片来源");

  function sync() {
    const masked = maskCount(ws);
    if (!ws.docs.length) chosen = false;
    if (!chosen) opts.edited = masked > 0;
    control.set(opts.edited);
    ws.warnIfOriginal(!opts.edited, "「列表原图」会导出打码前的图片。需要保留遮挡时，请选择「各自编辑」。");
    note.textContent = opts.edited
      ? "保留每张图各自的裁剪、打码、调色等单图编辑。未编辑的图按原图处理。"
      : "忽略画布编辑，包括裁剪和打码。仅使用原文件。";
    return masked;
  }
  return { node: group("图片来源", control, note), sync };
}
