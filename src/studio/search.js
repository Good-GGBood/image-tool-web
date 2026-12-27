// 工具搜索：225 个工具散在三个功能区里，找起来全靠记位置。
// 这里给一个搜索框 —— 打两个字就跳过去，最近用过的排在前面。
//
// 「最近」不在这里记：命令带最左边那条「最近」组已经在记了（core/recent.js），
// 搜索只读同一份。两处各记一套的话，同一个工具会出现两个不同的"最近"。
//
// 只用 keyboard + 一个按钮，不占 ribbon 的按钮带（`.office-band .tool`），
// 所以 sweep 那套「把所有工具点一遍」的巡测不受影响。

import { el } from "../ui/dom.js";
import { modKey } from "./shell.js";
import { rank } from "../core/fuzzy.js";

const RESULT_MAX = 12;
const SEARCH_ICON = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="10.5" cy="10.5" r="6.5"/><path d="m15.4 15.4 4.6 4.6"/></svg>`;

/** 把命中的字抹上高亮。用 DOM 拼，不拼 innerHTML —— 工具名里有 `&` 之类会出事。 */
function highlight(text, hits) {
  const chars = Array.from(text);
  const mark = new Set(hits);
  const frag = document.createDocumentFragment();
  chars.forEach((c, i) => {
    if (mark.has(i)) frag.append(el("b.fz-hit", { text: c }));
    else frag.append(document.createTextNode(c));
  });
  return frag;
}

/**
 * @param {{entries: {cmd:string,label:string,tab:string,group:string}[], onPick:(cmd:string)=>void,
 *   recent?:() => string[]}} cfg recent 是"最近用过"的读口，列表由调用方持有
 */
export function createSearch({ entries, onPick, recent = () => [] }) {
  const input = el("input.fz-input", {
    type: "search",
    role: "combobox", "aria-expanded": "true", "aria-controls": "search-options",
    placeholder: "输入工具名、拼音首字母或命令…",
    "aria-label": "搜索工具",
    autocomplete: "off",
    spellcheck: "false",
  });
  const listBox = el("div#search-options.fz-list", { role: "listbox", "aria-label": "匹配到的工具" });
  const empty = el("p.fz-empty", { text: "没有匹配的工具。试试「裁剪」「噪声」「二维码」，或者直接打命令名。" });
  const panel = el("div.fz-panel", { role: "dialog", "aria-modal": "true", "aria-label": "工具搜索" }, input, listBox, empty);
  const backdrop = el("div.fz-backdrop", { hidden: "" }, panel);

  const button = el("button.icon-btn.fz-btn", {
    type: "button",
    title: "搜索工具（Ctrl+K，/）",
    "aria-label": "搜索工具",
    html: SEARCH_ICON,
  }, el("span", { text: "搜索 " + entries.length + " 个工具" }), el("kbd", { text: modKey + " K" }));

  const byCmd = new Map(entries.map((e) => [e.cmd, e]));
  let rows = [];
  let active = 0;

  const fields = (e) => [
    [e.label, 3],
    [e.cmd, 2],
    [e.alias || "", 2.5],
    // 拼音首字母略低于命令名：打 qt 时「切图」跟命令名 qietu 一样准，但原文命中永远更可信
    [e.pinyin || "", 1.8],
    [`${e.tab} / ${e.group}`, 1.2],
  ];

  /** 空查询时先列最近用过的，再补前几个工具 —— 打开就有东西可选 */
  function candidates() {
    if (input.value.trim()) return entries;
    const used = recent();
    const head = used.map((c) => byCmd.get(c)).filter(Boolean);
    const rest = entries.filter((e) => !used.includes(e.cmd));
    return [...head, ...rest];
  }

  function render() {
    const q = input.value.trim();
    const ranked = q ? rank(q, candidates(), { fields, limit: RESULT_MAX }) : candidates().slice(0, RESULT_MAX).map((item) => ({ item, hits: [], score: 0 }));
    rows = ranked.map((r) => r.item);
    if (active >= rows.length) active = Math.max(0, rows.length - 1);

    listBox.replaceChildren(
      ...ranked.map((r, i) => {
        const e = r.item;
        const btn = el(
          "button.fz-row",
          {
            type: "button",
            role: "option", id: "result-" + i, tabindex: "-1",
            "aria-selected": String(i === active),
            dataset: { cmd: e.cmd },
          },
          el("span.fz-name", {}, highlight(e.label, r.hits)),
          el("span.fz-where", { text: e.pinyin ? `${e.tab} · ${e.group} · ${e.pinyin}` : `${e.tab} · ${e.group}` }),
        );
        // 别用 el() 的 class 属性：那是直接覆盖 className，会把 .fz-row 一起抹掉
        if (i === active) btn.classList.add("is-active");
        btn.addEventListener("click", () => pick(e.cmd));
        btn.addEventListener("mousemove", () => {
          if (active === i) return;
          active = i;
          syncActive();
        });
        return btn;
      }),
    );
    listBox.hidden = !rows.length;
    empty.hidden = Boolean(rows.length);
    listBox.scrollTop = 0;
    if (rows.length) input.setAttribute("aria-activedescendant", "result-" + active);
    else input.removeAttribute("aria-activedescendant");
  }

  function syncActive() {
    input.setAttribute("aria-activedescendant", "result-" + active);
    [...listBox.children].forEach((node, i) => {
      const on = i === active;
      node.classList.toggle("is-active", on);
      node.setAttribute("aria-selected", String(on));
      if (on) node.scrollIntoView({ block: "nearest" });
    });
  }

  function pick(cmd) {
    const e = byCmd.get(cmd);
    if (!e) return;
    close();
    onPick?.(cmd);
  }

  let returnTo;
  function open(prefill = "") {
    if (isOpen()) return;
    returnTo = document.activeElement;
    document.querySelector("#app").inert = true;
    listBox.scrollTop = 0;
    if (prefill) input.value = prefill;
    active = 0;
    backdrop.hidden = false;
    document.body.classList.add("is-searching");
    render();
    input.focus();
    input.select();
  }

  function close() {
    backdrop.hidden = true;
    document.body.classList.remove("is-searching");
    document.querySelector("#app").inert = false;
    returnTo?.focus({ preventScroll: true });
    input.value = "";
    active = 0;
  }

  const isOpen = () => !backdrop.hidden;

  input.addEventListener("input", () => {
    active = 0;
    render();
  });

  input.addEventListener("keydown", (ev) => {
    if (ev.isComposing) return;
    if (ev.key === "Tab") { ev.preventDefault(); return; }
    if (ev.key === "ArrowDown") {
      ev.preventDefault();
      if (!rows.length) return;
      active = (active + 1) % rows.length;
      syncActive();
    } else if (ev.key === "ArrowUp") {
      ev.preventDefault();
      if (!rows.length) return;
      active = (active - 1 + rows.length) % rows.length;
      syncActive();
    } else if (ev.key === "Enter") {
      ev.preventDefault();
      if (rows[active]) pick(rows[active].cmd);
    } else if (ev.key === "Escape") {
      ev.preventDefault();
      close();
    }
  });

  backdrop.addEventListener("mousedown", (ev) => {
    if (ev.target.closest(".fz-row")) ev.preventDefault();
    if (ev.target === backdrop) close();
  });

  button.addEventListener("click", () => (isOpen() ? close() : open()));

  // Ctrl/Cmd+K 开关；`/` 直接开（输入框里不抢）
  const onKey = (ev) => {
    if (ev.isComposing || document.querySelector("dialog[open]")) return;
    const inField = /^(INPUT|TEXTAREA|SELECT)$/.test(ev.target?.tagName || "") || ev.target?.isContentEditable;
    if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === "k") {
      ev.preventDefault();
      isOpen() ? close() : open();
      return;
    }
    if (ev.key === "/" && !inField && !isOpen()) {
      ev.preventDefault();
      open();
    }
  };
  document.addEventListener("keydown", onKey);

  backdrop.hidden = true;
  document.body.append(backdrop);

  return {
    button,
    open,
    close,
    dispose() {
      document.removeEventListener("keydown", onKey);
      backdrop.remove();
    },
  };
}
