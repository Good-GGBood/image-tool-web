// 只变换下标，不拷贝图片、参数或历史记录。相同排序键保持用户刚调整过的相对顺序。
const byName = new Intl.Collator("zh-CN", { numeric: true, sensitivity: "base" });

export function sortIndices(docs, order, mode) {
  const next = order.slice();
  if (mode === "reverse") return next.reverse();
  const [key, direction] = mode.split("-");
  const compare = {
    name: (a, b) => byName.compare(a.file.name, b.file.name),
    bytes: (a, b) => a.file.size - b.file.size,
    pixels: (a, b) => a.width * a.height - b.width * b.height,
    original: (a, b) => a.importIndex - b.importIndex,
  };
  if (!Object.hasOwn(compare, key)) return next;
  const sign = direction === "desc" ? -1 : 1;
  return next.sort((a, b) => sign * compare[key](docs[a], docs[b]));
}

export function moveIndex(order, from, to) {
  const next = order.slice();
  if (![from, to].every(i => Number.isInteger(i) && i >= 0 && i < next.length)) return next;
  next.splice(to, 0, next.splice(from, 1)[0]);
  return next;
}
