// 历史面板：状态栏多一个「历史 N」，点开是这一步一步的列表，点哪步跳哪步。
import { el } from "../ui/dom.js";

/**
 * @param {{onJump:(index:number)=>void, onUndo:()=>void, onRedo:()=>void}} cfg
 * @returns {{node:HTMLElement, toggle():void, close():void, update(list:any[]):void, isOpen():boolean}}
 */
export function createHistoryList({ onJump, onUndo, onRedo }) {
  const list = el("div.hist-list", { role: "list" });
  const head = el("div.hist-head", {},
    el("b", { text: "历史记录" }),
    el("span.hist-hint", { text: "点一步就跳回去" }),
  );
  const body = el("div.hist-body", {}, list);
  const pop = el("div.hist-pop", { hidden: true, role: "dialog", "aria-label": "历史记录" }, head, body);

  let open = false;
  function toggle() {
    open = !open;
    pop.hidden = !open;
    if (open) {
      pop.classList.remove("hist-in");
      // 下一帧再加动画类：不加这个，同一个元素第二次打开就不会有过渡
      requestAnimationFrame(() => pop.classList.add("hist-in"));
    }
  }
  function close() {
    if (!open) return;
    open = false;
    pop.hidden = true;
  }

  /** 从老到新画一遍；当前步高亮，未来步（重做）灰着但能点。每步左侧一格 40×24 的缩略图（没有就留空位） */
  function update(entries) {
    list.replaceChildren();
    const at = entries.findIndex((e) => e.current);
    entries.forEach((e, i) => {
      const row = el("button.hist-row", {
        type: "button",
        role: "listitem",
        dataset: { index: String(e.index) },
        title: `第 ${e.index + 1} 步 · ${e.label}`,
      },
        e.thumb
          ? el("img.hist-thumb", { src: e.thumb, alt: "", loading: "lazy", decoding: "async" })
          : el("span.hist-thumb.is-empty"),
        el("span.hist-no", { text: String(e.index + 1) }),
        el("span.hist-name", { text: e.label }),
        el("span.hist-dot", { text: i === at ? "当前" : i > at ? "已撤销" : "" }),
      );
      row.classList.toggle("is-current", i === at);
      row.classList.toggle("is-future", i > at);
      row.addEventListener("click", () => onJump(e.index));
      list.append(row);
    });
    if (!entries.length) list.append(el("p.hint", { text: "还没有可回退的步骤" }));
    // 当前步滚进视野（栈到 40 步时列表比弹层高）
    const cur = list.querySelector(".is-current");
    if (cur) requestAnimationFrame(() => cur.scrollIntoView({ block: "nearest" }));
  }

  // 点外面关掉；Esc 也关。用捕获阶段，免得被画布的拖拽拦下
  document.addEventListener("pointerdown", (e) => {
    if (open && !pop.contains(e.target) && !e.target.closest?.(".sb-hist")) close();
  }, true);
  document.addEventListener("keydown", (e) => {
    if (e.isComposing || document.querySelector("dialog[open]")) return;
    if (open && e.key === "Escape") { e.stopPropagation(); close(); }
    // Alt+Z / Alt+Shift+Z：历史面板里的"上一步/下一步"，和主键盘的 Ctrl+Z 并存
    if (e.altKey && (e.key === "z" || e.key === "Z")) {
      e.preventDefault();
      if (e.shiftKey) onRedo(); else onUndo();
    }
  });

  return { node: pop, toggle, close, update, isOpen: () => open };
}
