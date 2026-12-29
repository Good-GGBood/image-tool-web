import { baseName, stripExt } from "./format.js";
import { outputFileName } from "./zip.js";

export const MAX_START = 999999999;
const stem = name => stripExt(baseName(name)) || "image";

/** 在开始导出时固定命名规则，按实际导出顺序编号。零值允许从 000 开始。 */
export function batchNames(count, { prefix = "", start = 1, padding = "auto", original = false } = {}) {
  const label = prefix.trim().replace(/[\\/]/g, "_");
  if (label && (!Number.isSafeInteger(start) || start < 0 || start > MAX_START)) {
    throw new RangeError("起始编号需要填写 0 到 " + MAX_START + " 之间的整数");
  }
  const digits = padding === "auto" ? Math.max(3, String(start + count - 1).length) : Number(padding);
  if (label && (!Number.isInteger(digits) || digits < 0 || digits > 6) && padding !== "auto") {
    throw new RangeError("编号位数无效");
  }
  return {
    entry(name, index, ext) {
      if (!label) return stem(name) + "." + ext;
      const serial = String(start + index).padStart(digits, "0");
      return label + "-" + serial + (original ? "-" + stem(name) : "") + "." + ext;
    },
    archive(first, apply = false) {
      const suffix = apply ? "-applied.zip" : "-batch.zip";
      return outputFileName(label || stem(first), suffix);
    },
  };
}
