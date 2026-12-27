// 参数面板的通用控件。所有工具的右侧面板都从这里拼，避免每个工具抄一遍。

import { el, setRangeFill } from "../ui/dom.js";

export const FORMAT_LABEL = { jpeg: "JPG", png: "PNG", webp: "WebP", avif: "AVIF", gif: "GIF" };

/** 带标签的字段行；dom.js 会自动把 .field-label > span 的文字变成控件的 aria-label */
export function field(label, control, valueNode = null) {
  return el("div.field", {},
    el("div.field-label", {}, el("span", { text: label }), valueNode),
    control,
  );
}

export function group(title, ...nodes) {
  return el("div.pgroup", {},
    el("h3.pgroup-title", { text: title }),
    ...nodes,
  );
}

/** 分段选择器：少量互斥选项 */
export function seg(options, current, onPick) {
  const box = el("div.seg", { role: "group" });
  const nodes = options.map(([value, label]) => {
    const b = el("button", { type: "button", text: label, "aria-pressed": String(value === current) });
    b.addEventListener("click", () => {
      for (const n of nodes) n.setAttribute("aria-pressed", String(n === b));
      onPick(value);
    });
    return b;
  });
  box.append(...nodes);
  box.set = (value) => { nodes.forEach((n, i) => n.setAttribute("aria-pressed", String(options[i][0] === value))); };
  return box;
}

/** 一组小标签按钮：预设、比例、尺寸档位 */
export function chips(options, current, onPick) {
  const box = el("div.chips");
  const nodes = options.map(([value, label]) => {
    const b = el("button.chip", { type: "button", text: label, "aria-pressed": String(value === current) });
    b.addEventListener("click", () => {
      for (const n of nodes) n.setAttribute("aria-pressed", String(n === b));
      onPick(value);
    });
    return b;
  });
  box.append(...nodes);
  box.set = (value) => { nodes.forEach((n, i) => n.setAttribute("aria-pressed", String(options[i][0] === value))); };
  return box;
}

/** 滑杆 + 右上角数值 */
export function slider({ min, max, step = 1, value, format = (v) => String(v), onInput }) {
  const out = el("b", { text: format(value) });
  const input = el("input", {
    type: "range", min, max, step, value,
    oninput: () => {
      setRangeFill(input);
      out.textContent = format(Number(input.value));
      onInput(Number(input.value));
    },
  });
  setRangeFill(input);
  return {
    input, out,
    set(v) {
      input.value = String(v);
      setRangeFill(input);
      out.textContent = format(Number(v));
    },
  };
}

export function formatSeg(formats, current, onPick) {
  return seg(formats.map((f) => [f, FORMAT_LABEL[f] ?? f.toUpperCase()]), current, onPick);
}

export function primaryBtn(text, onClick) {
  const btn = el("button.btn.btn-primary", { type: "button", text });
  btn.addEventListener("click", onClick);
  return btn;
}

export function ghostBtn(text, onClick) {
  const btn = el("button.btn.btn-ghost", { type: "button", text });
  btn.addEventListener("click", onClick);
  return btn;
}

export function statRow(label, value) {
  return el("div.stat", {}, el("span", { text: label }), el("b", { text: value }));
}

export function hint(text) {
  return el("div.hint", { text });
}
