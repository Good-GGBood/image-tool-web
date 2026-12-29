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

  let timeout;
  const messages = [];
  let task = null;
  const cancel = el("button.btn.btn-ghost.cancel-export", {
    type: "button", text: "取消导出", hidden: true,
    onclick() {
      if (!task) return;
      cancel.disabled = true;
      cancel.textContent = "正在取消…";
      task.cancel();
    },
  });
  node.append(cancel);

  function update() {
    clearTimeout(timeout);
    const busy = Boolean(task || messages.length);
    node.classList.toggle("is-on", busy);
    spinner.hidden = !busy;
    cancel.hidden = !task;
    text.textContent = task?.msg ?? messages.at(-1) ?? "";
  }

  return {
    // 单图编码有自己的生命周期。其他工具的 done() 不能关掉它的取消入口。
    beginExport(msg, onCancel, cancelText = "取消导出") {
      task = { msg, cancel: onCancel };
      cancel.disabled = false;
      cancel.textContent = cancelText;
      update();
    },
    endExport() {
      task = null;
      update();
    },
    show(msg) {
      messages.push(msg);
      update();
    },
    done() {
      messages.pop();
      update();
    },
    error(msg) {
      messages.pop();
      update();
      if (task || messages.length) {
        toast(msg, { type: "error" });
        return;
      }
      text.textContent = msg;
      node.classList.add("is-on");
      timeout = setTimeout(() => node.classList.remove("is-on"), 2600);
    },
  };
}
