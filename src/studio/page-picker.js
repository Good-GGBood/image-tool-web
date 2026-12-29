import { el } from "../ui/dom.js";
import { pageRange } from "../core/page-range.js";
import { field, quickValues } from "./controls.js";

// 联系表以打印页计数，转 PDF 和批量处理以图片在列表中的位置计数。
export function pagePicker(help, onInput, kind = "页码", ws = null) {
  const input = el("input", {
    type: "text", maxlength: 256, placeholder: "留空导出全部，例如 1,3-5",
    "aria-describedby": "page-order-note", oninput: onInput,
  });
  const note = el("div.hint#page-order-note", { role: "status" });
  const quick = ws && quickValues(input, "快捷选择范围", [
    ["", "全部"], ["当前", "当前"], ["倒序", "倒序"], ["奇数", "奇数"], ["偶数", "偶数"],
  ], value => value === "全部" ? "" : value);
  const node = el("div.stack.page-picker", {}, field("导出" + kind, input), quick, note);
  function read(count, sample) {
    let order = [];
    let error = "";
    try {
      order = pageRange(input.value, count, kind, ws?.active);
    } catch (err) {
      error = err.message;
    }
    if (sample && !error) order = sample(order);
    if (quick) {
      // 仅有一张图时仍需要从失效的偶数范围一键切回全部。
      quick.hidden = !count || (count === 1 && !input.value.trim());
      quick.lastElementChild.disabled = count < 2;
    }
    input.setCustomValidity(error);
    input.setAttribute("aria-invalid", String(Boolean(error)));
    note.classList.toggle("is-bad", Boolean(error));
    note.textContent = error || (input.value.trim() || order.length !== count
      ? "导出顺序 " + order.slice(0, 10).map(i => i + 1).join(" → ") + (order.length > 10 ? " …" : "")
      : ws ? "按列表编号。可填 5-3,1，重复项只导出一次。" : help + "可倒序，如 5-3,1。重复" + kind + "只取第一次。");
    return order;
  }
  return { node, read, valid: () => input.reportValidity() };
}
