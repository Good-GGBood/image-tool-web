/**
 * 按输入顺序解析从 1 开始的页码，返回从 0 开始的列表下标。
 * 同一页只保留首次出现的位置，避免交叠区间重复编码同一张大图。
 */
export function pageRange(value, count, kind = "页码") {
  if (!Number.isSafeInteger(count) || count < 0) throw new RangeError("图片数量无效");
  const text = String(value ?? "").normalize("NFKC").trim();
  if (!text) return Array.from({ length: count }, (_, i) => i);
  const order = new Set();
  for (const term of text.split(/[,、]/)) {
    const m = /^(\d+)(?:\s*[-–—~]\s*(\d+))?$/.exec(term.trim());
    if (!m) throw new Error("请填写" + kind + "或范围，例如 1,3-5");
    const start = Number(m[1]);
    const end = Number(m[2] ?? start);
    if (Math.min(start, end) < 1 || Math.max(start, end) > count) {
      throw new RangeError(count ? kind + "需在 1 到 " + count + " 之间" : "请先导入图片");
    }
    const direction = start > end ? -1 : 1;
    for (let page = start; ; page += direction) {
      order.add(page - 1);
      if (page === end) break;
    }
  }
  return [...order];
}
