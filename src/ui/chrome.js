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

/** 「本地处理 · 不上传」徽标，交给功能区自己插到右上角。 */
export function localBadge() {
  return el("span.badge-local", {
    title: "所有处理都在这个浏览器里完成，图片不会发到任何服务器",
    html: icon("safe") + "本地处理 · 不上传",
  });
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
  navigator.serviceWorker.register("/sw.js").catch(() => {
    /* 注册失败不影响任何功能 */
  });
}
