import { el } from "../ui/dom.js";
import { pageRange } from "../core/page-range.js";
import { field } from "./controls.js";

// 联系表以打印页计数，转 PDF 和批量处理以图片在列表中的位置计数。
export function pagePicker(help, onInput, kind = "页码") {
  const input = el("input", {
    type: "text", maxlength: 256, placeholder: "留空导出全部，例如 1,3-5",
    "aria-describedby": "page-order-note", oninput: onInput,
  });
  const note = el("div.hint#page-order-note", { role: "status" });
  const node = el("div.stack", {}, field("导出" + kind, input), note);
  function read(count, sample) {
    let order = [];
    let error = "";
    try {
      order = pageRange(input.value, count, kind);
    } catch (err) {
      error = err.message;
    }
    if (sample && !error) order = sample(order);
    input.setCustomValidity(error);
    input.setAttribute("aria-invalid", String(Boolean(error)));
    note.classList.toggle("is-bad", Boolean(error));
    note.textContent = error || (input.value.trim() || order.length !== count
      ? "导出顺序 " + order.slice(0, 10).map(i => i + 1).join(" → ") + (order.length > 10 ? " …" : "")
      : help + "可倒序，如 5-3,1。重复" + kind + "只取第一次。");
    return order;
  }
  return { node, read, valid: () => input.reportValidity() };
}
