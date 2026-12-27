// 主题切换 + Service Worker 注册。工作台外壳（功能区/左栏/画布/状态栏）在 src/studio/ 下。

import { icon } from "../studio/shell.js";
import { el } from "./dom.js";

const SUN = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><circle cx="12" cy="12" r="4.2"/><path d="M12 2.6v2M12 19.4v2M2.6 12h2M19.4 12h2M5.4 5.4 6.8 6.8M17.2 17.2l1.4 1.4M18.6 5.4 17.2 6.8M6.8 17.2 5.4 18.6"/></svg>`;
const MOON = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M20.5 14.3A8.6 8.6 0 0 1 9.7 3.5a8.7 8.7 0 1 0 10.8 10.8Z"/></svg>`;

const THEME_KEY = "imgtool-theme";

export function initTheme() {
  let saved;
  try { saved = localStorage.getItem(THEME_KEY); } catch { /* 关闭站点存储时仍可使用 */ }
  const prefersLight = matchMedia("(prefers-color-scheme: light)").matches;
  const theme = ["light", "dark"].includes(saved) ? saved : (prefersLight ? "light" : "dark");
  document.documentElement.dataset.theme = theme;
  return theme;
}

function setTheme(theme) {
  document.documentElement.dataset.theme = theme;
  try { localStorage.setItem(THEME_KEY, theme); } catch { /* 本次生效 */ }
}

/** 存档开关和删除分开，方便在打开敏感图片之前暂停写入。 */
export function localBadge(ws) {
  const key = "imgtool-autosave";
  const enabled = el("input", { type: "checkbox", "aria-describedby": "save-note" });
  const note = el("p", { role: "status" });
  const label = el("span");
  const button = el("button.badge-local", {
    type: "button", "aria-haspopup": "dialog", html: icon("safe"),
  }, label);
  const remove = el("button.btn.btn-ghost", { type: "button", text: "删除本机存档" });
  const dialog = el("dialog.key-help.storage-settings", { "aria-labelledby": "storage-title" },
    el("div.key-head", {}, el("h2#storage-title", { text: "本机存档" }),
      el("button.icon-btn", { type: "button", "aria-label": "关闭", html: icon("close"), onclick: () => dialog.close() })),
    el("p", { text: "图片在浏览器里处理，不会上传。自动存档只保留最近编辑的一张原图和参数，包含打码前的内容。" }),
    el("label.key-row", {}, enabled, "自动保存到本机"),
    el("p#save-note", { text: "关闭后停止后续保存，已有存档仍可恢复。删除存档不会清空当前画布和撤销记录。" }),
    remove, note,
  );
  document.body.append(dialog);
  function sync(on) {
    enabled.checked = on;
    ws.setAutosave(on);
    label.textContent = on ? "本地处理 · 不上传" : "自动存档已关";
    button.title = "本机存档设置（自动存档已" + (on ? "开启" : "关闭") + "）";
    button.setAttribute("aria-label", button.title);
  }
  let initial = true;
  try { initial = localStorage.getItem(key) !== "off"; } catch { /* 仍可在当前页切换 */ }
  sync(initial);
  window.addEventListener("storage", e => {
    if (e.key === key || e.key === null) sync(e.newValue !== "off");
  });
  enabled.addEventListener("change", () => {
    sync(enabled.checked);
    note.textContent = enabled.checked ? "下次编辑时会自动保存。" : "已关闭自动存档。";
    try { localStorage.setItem(key, enabled.checked ? "on" : "off"); }
    catch { note.textContent += "此设置仅对当前页面生效。"; }
  });
  remove.addEventListener("click", async () => {
    if (!confirm("确定删除本机保存的原图和编辑参数？此操作无法撤销。")) return;
    remove.disabled = true;
    note.textContent = "正在删除…";
    const ok = await ws.deleteAutosave();
    remove.disabled = false;
    note.textContent = ok
      ? "本机存档已清除。" + (enabled.checked ? "下次编辑时会重新保存。" : "")
      : "删除失败，请检查浏览器存储权限后重试。";
  });
  button.addEventListener("click", () => {
    note.textContent = "";
    dialog.showModal();
  });
  return button;
}

/** 明暗切换按钮，交给功能区自己插到右上角。 */
export function themeButton() {
  const theme = document.documentElement.dataset.theme;
  const btn = el("button.icon-btn", {
    type: "button",
    title: "切换明暗",
    "aria-label": "切换明暗主题",
    html: theme === "light" ? MOON : SUN,
  });
  btn.addEventListener("click", () => {
    const next = document.documentElement.dataset.theme === "light" ? "dark" : "light";
    setTheme(next);
    btn.innerHTML = next === "light" ? MOON : SUN;
  });
  return btn;
}

// 装成桌面应用 + 断网可用。dev 下不注册，免得 HMR 的旧缓存咬人。
export function registerServiceWorker() {
  if (!import.meta.env.PROD) return;
  if (!("serviceWorker" in navigator)) return;
  navigator.serviceWorker.register(import.meta.env.BASE_URL + "sw.js").catch(() => {
    /* 注册失败不影响任何功能 */
  });
}
