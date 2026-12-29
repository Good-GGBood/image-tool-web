/**
 * 按输入顺序解析从 1 开始的页码，返回从 0 开始的列表下标。
 * 同一页只保留首次出现的位置，避免交叠区间重复编码同一张大图。
 */
export function pageRange(value, count, kind = "页码", current = -1) {
  if (!Number.isSafeInteger(count) || count < 0) throw new RangeError("图片数量无效");
  const text = String(value ?? "").normalize("NFKC").trim();
  // 不能用 input.maxLength：粘贴会静默截断，剩下的前缀可能仍是合法范围。
  if (text.length > 8192) throw new RangeError(kind + "超过 8192 个字符，请用 1-100 这样的范围简写");
  if (!text || text === "全部") return Array.from({ length: count }, (_, i) => i);
  // 快捷范围保留为短指令，换图、排序、追加后按最新列表重新计算。
  if (!count) throw new RangeError("请先导入图片");
  if (text === "当前") {
    if (!Number.isInteger(current) || current < 0 || current >= count) throw new RangeError("没有可用的当前图片");
    return [current];
  }
  if (text === "倒序") return Array.from({ length: count }, (_, i) => count - 1 - i);
  if (text === "奇数" || text === "偶数") {
    const first = text === "奇数" ? 0 : 1;
    if (first >= count) throw new RangeError("没有偶数" + kind + "，请改选其他范围");
    return Array.from({ length: Math.ceil((count - first) / 2) }, (_, i) => first + 2 * i);
  }
  const order = new Set();
  for (const term of text.split(/[,、]/)) {
    const m = /^(\d+)(?:\s*[-–—~]\s*(\d+))?$/.exec(term.trim());
    if (!m) throw new Error("请填写" + kind + "或范围，例如 1,3-5");
    const start = Number(m[1]);
    const end = Number(m[2] ?? start);
    if (Math.min(start, end) < 1 || Math.max(start, end) > count) {
      throw new RangeError(kind + "需在 1 到 " + count + " 之间");
    }
    if (order.size === count) continue; // 已选全仍校验后面的输入，不重复展开。
    const direction = start > end ? -1 : 1;
    for (let page = start; ; page += direction) {
      order.add(page - 1);
      if (page === end) break;
    }
  }
  return [...order];
}
