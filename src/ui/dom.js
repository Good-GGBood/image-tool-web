// 极小 DOM 辅助，避免引入框架。

/**
 * el("div.card", {attrs}, ...children)
 * tag 支持 "div", "div.card", "button#go"
 */
export function el(tag, props = {}, ...children) {
  const m = String(tag).match(/^([a-z0-9-]+)((?:[.#][\w-]+)*)$/i);
  const name = m ? m[1] : tag;
  const node = document.createElement(name);

  if (m && m[2]) {
    for (const part of m[2].matchAll(/([.#])([\w-]+)/g)) {
      if (part[1] === ".") node.classList.add(part[2]);
      else node.id = part[2];
    }
  }

  for (const [k, v] of Object.entries(props ?? {})) {
    if (v == null || v === false) continue;
    if (k === "html") node.innerHTML = v;
    else if (k === "text") node.textContent = v;
    else if (k === "dataset") Object.assign(node.dataset, v);
    else if (k === "style" && typeof v === "object") Object.assign(node.style, v);
    else if (k.startsWith("on") && typeof v === "function") node.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === "class") node.className = v;
    else node.setAttribute(k, v === true ? "" : v);
  }

  for (const c of children.flat(3)) {
    if (c == null || c === false) continue;
    node.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }

  // .field 里的控件要能被读屏说清是什么：拿 .field-label 的第一段文字当可访问名。
  // 只补没有名字的，页面自己写的 aria-label / aria-labelledby 优先。
  if (node.classList.contains("field")) {
    const ctrl = node.querySelector("input:not([type=file]), select, textarea");
    const cap = node.querySelector(".field-label > span");
    if (ctrl && cap && !ctrl.getAttribute("aria-label") && !ctrl.getAttribute("aria-labelledby")) {
      ctrl.setAttribute("aria-label", cap.textContent.trim());
    }
  }

  return node;
}

/** 现场把 innerHTML 字符串转成节点 */
export function html(str) {
  const t = document.createElement("template");
  t.innerHTML = str.trim();
  return t.content.firstElementChild;
}

export function setRangeFill(input) {
  const min = Number(input.min || 0);
  const max = Number(input.max || 100);
  const val = Number(input.value);
  const pct = max > min ? ((val - min) / (max - min)) * 100 : 0;
  input.style.setProperty("--pct", `${pct}%`);
}

export function debounce(fn, ms) {
  let t = 0;
  const wrapped = (...args) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...args), ms);
  };
  wrapped.flush = (...args) => {
    clearTimeout(t);
    fn(...args);
  };
  wrapped.cancel = () => clearTimeout(t);
  return wrapped;
}
