// 「上次的编辑还在」提示条：贴在画布顶部，两个按钮决定恢复还是丢掉。
import { el } from "./dom.js";

/**
 * @param {{text:string, when:string, onRestore:()=>void, onDiscard:()=>void}} cfg
 * @returns {HTMLElement}
 */
export function createRestoreBar({ text, when, onRestore, onDiscard }) {
  const bar = el("div.restore-bar", { role: "status" },
    el("span.rb-ico", {
      html: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12a9 9 0 1 0 3-6.7"/><path d="M3 4v4.5h4.5"/><path d="M12 8v4l3 2"/></svg>`,
    }),
    el("div.rb-text", {},
      el("b", { text: "上次的编辑还在" }),
      el("span.rb-meta", { text: `${text} · ${when}` }),
    ),
    el("button.rb-go", { type: "button", text: "接着编辑" }),
    el("button.rb-drop", { type: "button", text: "丢掉", title: "清掉本机存的这份存档" }),
  );
  bar.querySelector(".rb-go").addEventListener("click", onRestore);
  bar.querySelector(".rb-drop").addEventListener("click", onDiscard);
  return bar;
}

/**
 * "3 分钟前"这种人话时间；超过一天就说日期。
 * @param {number} at 毫秒时间戳
 * @param {number} [now]
 */
export function agoText(at, now = Date.now()) {
  const sec = Math.max(0, Math.round((now - at) / 1000));
  if (sec < 60) return "刚刚";
  const min = Math.round(sec / 60);
  if (min < 60) return `${min} 分钟前`;
  const hour = Math.round(min / 60);
  if (hour < 24) return `${hour} 小时前`;
  const d = new Date(at);
  return `${d.getMonth() + 1} 月 ${d.getDate()} 日`;
}
