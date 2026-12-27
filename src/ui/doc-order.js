import { moveIndex, sortIndices } from "../core/doc-order.js";
import { formatBytes } from "../core/format.js";
import { iconButton } from "../studio/shell.js";
import { el } from "./dom.js";

const options = [
  ["", "选择排序方式"], ["name", "文件名 · 正序"], ["name-desc", "文件名 · 倒序"],
  ["bytes", "文件大小 · 从小到大"], ["bytes-desc", "文件大小 · 从大到小"],
  ["pixels", "像素数 · 从少到多"], ["pixels-desc", "像素数 · 从多到少"],
  ["original", "恢复导入顺序"],
];

function keyboardIndex(event, index, count, vertical) {
  if (event.isComposing || event.metaKey || event.ctrlKey || event.shiftKey) return null;
  const previous = vertical ? "ArrowUp" : "ArrowLeft";
  const next = vertical ? "ArrowDown" : "ArrowRight";
  if (event.key === "Home") return 0;
  if (event.key === "End") return count - 1;
  if (event.key === previous) return Math.max(0, index - 1);
  if (event.key === next) return Math.min(count - 1, index + 1);
  return null;
}

/** 缩略图栏用方向键切换，Alt + 方向键移动。拖动只在栏内交换顺序。 */
export function bindDocStrip(ws) {
  const strip = ws.docList;
  const indexOf = row => Array.prototype.indexOf.call(strip.children, row);
  strip.addEventListener("keydown", event => {
    const button = event.target.closest(".doc-open");
    if (!button) return;
    const from = indexOf(button.parentElement);
    const to = keyboardIndex(event, from, ws.docs.length, false);
    if (to === null) return;
    event.preventDefault();
    if (event.altKey) {
      if (ws.reorderDocs(moveIndex(ws.docs.map((_, i) => i), from, to))) {
        ws.toast("已移到第 " + (to + 1) + " 张", { ttl: 1200 });
      }
    } else {
      ws.select(to);
    }
    strip.children[to]?.querySelector(".doc-open").focus();
  });

  let dragged = null;
  function clear() {
    dragged = null;
    strip.querySelector(".drop-target")?.classList.remove("drop-target");
  }
  strip.addEventListener("dragstart", event => {
    dragged = event.target.closest(".doc-row");
    if (!dragged) return;
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("application/x-image-tool-index", String(indexOf(dragged)));
  });
  strip.addEventListener("dragover", event => {
    if (!dragged) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
    const target = event.target.closest(".doc-row");
    strip.querySelector(".drop-target")?.classList.remove("drop-target");
    if (target && target !== dragged) target.classList.add("drop-target");
  });
  strip.addEventListener("dragend", clear);
  strip.addEventListener("drop", event => {
    if (!dragged) return;
    event.preventDefault();
    const from = indexOf(dragged);
    const to = indexOf(event.target.closest(".doc-row"));
    clear();
    ws.reorderDocs(moveIndex(ws.docs.map((_, i) => i), from, to));
  });
  ws.on("docs", clear);
  ws.on("load", clear);
}

/** 在弹窗内先预排，确认后一次提交。弹窗关闭即释放临时缩略图。 */
export function openDocOrder(ws) {
  const docs = ws.docs.slice();
  if (docs.length < 2) return;
  let order = docs.map((_, i) => i);
  const list = el("ol.order-list", { "aria-label": "图片顺序" });
  const notice = el("span.sr-only", { role: "status" });
  const sort = el("select", { "aria-label": "排序方式" },
    ...options.map(([value, text]) => el("option", { value, text })));
  const reverse = el("button.btn.btn-ghost", { type: "button", text: "反转顺序" });
  const apply = el("button.btn.btn-primary", { type: "button", text: "应用顺序", disabled: true });
  const close = () => dialog.close();
  const dialog = el("dialog.key-help.order-dialog", { "aria-labelledby": "order-title" },
    el("div.key-head", {}, el("h2#order-title", { text: "排列图片" }),
      el("span.order-count", { text: docs.length + " 张" }), iconButton("close", "关闭", close)),
    el("p", { text: "拼接、动图、PDF 和批量导出都会使用这个顺序。" }),
    el("div.order-tools", {}, sort, reverse), list, notice,
    el("div.order-actions", {}, el("button.btn.btn-ghost", { type: "button", text: "取消", onclick: close }), apply));
  const rows = docs.map((doc, i) => {
    const thumb = el("canvas", { width: 80, height: 80, "aria-hidden": "true" });
    thumb.getContext("2d").drawImage(doc.thumb, 0, 0, 80, 80);
    const up = iconButton("moveUp", "上移 " + doc.file.name, () => move(i, order.indexOf(i) - 1));
    const down = iconButton("moveDown", "下移 " + doc.file.name, () => move(i, order.indexOf(i) + 1));
    const row = el("li.order-row", { tabindex: -1 },
      el("span.order-pos"), thumb, el("div.order-file", {},
        el("b", { text: doc.file.name, title: doc.file.name }),
        el("span", { text: doc.width + " × " + doc.height + " · " + formatBytes(doc.file.size) })),
      up, down);
    row.addEventListener("keydown", event => {
      if (!event.altKey) return;
      const to = keyboardIndex(event, order.indexOf(i), docs.length, true);
      if (to === null) return;
      event.preventDefault();
      move(i, to);
    });
    return { row, up, down };
  });

  function render() {
    for (const [pos, index] of order.entries()) {
      const { row, up, down } = rows[index];
      row.firstElementChild.textContent = String(pos + 1);
      up.disabled = pos === 0;
      down.disabled = pos === order.length - 1;
    }
    list.replaceChildren(...order.map(i => rows[i].row));
    apply.disabled = order.every((value, index) => value === index);
  }
  function move(i, to) {
    const from = order.indexOf(i);
    if (from === to) return;
    order = moveIndex(order, from, to);
    sort.value = "";
    render();
    const { row, up, down } = rows[i];
    const button = from > to ? up : down;
    // 到达边界时不要自动聚焦反方向按钮，防止继续按 Enter 把刚移好的图移回去。
    (button.disabled ? row : button).focus({ preventScroll: true });
    row.scrollIntoView({ block: "nearest" });
    notice.textContent = docs[i].file.name + " 移到第 " + (to + 1) + " 张";
  }
  function arrange(mode) {
    order = sortIndices(docs, order, mode);
    render();
    list.scrollTop = 0;
  }
  sort.addEventListener("change", () => arrange(sort.value));
  reverse.addEventListener("click", () => { sort.value = ""; arrange("reverse"); });
  apply.addEventListener("click", () => {
    close();
    if (docs.length === ws.docs.length && docs.every((doc, i) => doc === ws.docs[i])) ws.reorderDocs(order);
  });
  const offLoad = ws.on("load", close);
  const offDocs = ws.on("docs", close);
  dialog.addEventListener("close", () => {
    offLoad();
    offDocs();
    dialog.remove();
  }, { once: true });
  render();
  document.body.append(dialog);
  dialog.showModal();
}
