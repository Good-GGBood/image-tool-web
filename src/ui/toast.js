// Toast 与状态条。

import { el } from "./dom.js";

let toastHost = null;

export function toast(message, { type = "info", ttl = 3200 } = {}) {
  if (!toastHost) {
    toastHost = el("div.toasts", { role: "status", "aria-live": "polite" });
    document.body.append(toastHost);
  }
  const node = el("div.toast", { text: message });
  if (type === "error") node.classList.add("is-error");
  if (type === "ok") node.classList.add("is-ok");
  toastHost.append(node);

  setTimeout(() => {
    node.classList.add("is-leaving");
    setTimeout(() => node.remove(), 220);
  }, ttl);

  return node;
}

export function statusBar(host) {
  const text = el("span", { text: "" });
  const spinner = el("div.spinner", { hidden: true });
  const node = el("div.statusbar", {}, spinner, text);
  host.append(node);

  let depth = 0;
  return {
    show(msg) {
      text.textContent = msg;
      spinner.hidden = false;
      node.classList.add("is-on");
      depth++;
    },
    done(msg) {
      depth = Math.max(0, depth - 1);
      if (msg) text.textContent = msg;
      if (depth === 0) {
        spinner.hidden = true;
        node.classList.remove("is-on");
      }
    },
    error(msg) {
      depth = 0;
      spinner.hidden = true;
      text.textContent = msg;
      node.classList.add("is-on");
      setTimeout(() => node.classList.remove("is-on"), 2600);
    },
  };
}
