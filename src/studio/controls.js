// 参数面板的通用控件。所有工具的右侧面板都从这里拼，避免每个工具抄一遍。

import { el, setRangeFill } from "../ui/dom.js";
import { formatBytes, parseBytes } from "../core/format.js";

export const FORMAT_LABEL = { jpeg: "JPG", png: "PNG", webp: "WebP", avif: "AVIF", gif: "GIF", pdf: "PDF" };

/** 带标签的字段行；dom.js 会自动把 .field-label > span 的文字变成控件的 aria-label */
export function field(label, control, valueNode = null) {
  return el("div.field", {},
    el("div.field-label", {}, el("span", { text: label }), valueNode),
    control,
  );
}

export function group(title, ...nodes) {
  // 只有一个独立滑杆时，分组标题就是它在界面上的标签。
  const ranges = nodes.filter(n => n?.matches?.('input[type="range"]'));
  if (ranges.length === 1 && !ranges[0].matches("[aria-label], [aria-labelledby]")) {
    ranges[0].setAttribute("aria-label", title);
  }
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

/** 输入框的快捷值。保留原生输入事件，使校验、取消和手动修改走同一路径。 */
export function quickValues(input, label, options, valueOf = v => v) {
  const group = el("div.quick-values", { role: "group", "aria-label": label });
  const buttons = options.map(([value, text]) => el("button", {
    type: "button", text,
    onclick() {
      if (input.value === value && input.validity.valid) return;
      input.value = value;
      input.dispatchEvent(new Event("input", { bubbles: true }));
    },
  }));
  function sync() {
    const current = valueOf(input.value.trim());
    buttons.forEach((b, i) => b.setAttribute("aria-pressed", String(valueOf(options[i][0]) === current)));
  }
  group.append(...buttons);
  input.addEventListener("input", sync);
  sync();
  return group;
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

/** 压缩、批量、套用到全部共用的体积限制。空白与无效输入要明确区分。 */
export function targetSizeControl(opts, quality, onInput) {
  const input = el("input", { type: "text", placeholder: "例如 500 KB，留空则不限制" });
  const note = el("div.hint", { role: "status" });
  function sync() {
    const raw = input.value.trim();
    opts.target = parseBytes(raw);
    const invalid = !!raw && opts.target === null;
    const fixed = opts.format === "png" || opts.format === "gif";
    const message = "请输入正数和体积单位，例如 500 KB 或 1.5 MB。";
    input.setCustomValidity(invalid ? message : "");
    input.setAttribute("aria-invalid", String(invalid));
    quality.disabled = !!opts.target;
    note.hidden = !raw;
    note.textContent = invalid ? message : !raw ? "" : fixed
      ? FORMAT_LABEL[opts.format] + " 无质量选项，只检查文件大小，超出上限也会导出。"
      : "自动调整质量，目标为 " + formatBytes(opts.target) + "。超出上限也会导出。";
  }
  function changed() {
    sync();
    onInput?.(opts.target);
  }
  input.addEventListener("input", changed);
  sync();
  return {
    input, note, sync,
    set(bytes) { input.value = formatBytes(bytes); changed(); },
  };
}

/** Standard single-image output for panels that already use the workspace preview. */
export function quickOutput(ws, suffix) {
  let format = "png";
  const formats = formatSeg(["png", "jpeg", "webp"], format, (f) => {
    format = f;
    qualityField.hidden = format === "png";
  });
  const quality = slider({
    min: 30, max: 95, value: 92, format: (v) => v + "%",
    onInput: () => {},
  });
  const qualityField = field("质量", quality.input, quality.out);
  qualityField.hidden = true;
  const download = primaryBtn("应用并下载", () => ws.export({
    format, quality: quality.input.valueAsNumber / 100, suffix,
  }));
  return group("输出格式", formats, qualityField, download);
}
