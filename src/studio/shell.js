// 共享的工作台界面元素；图片和示例文件都只从本站读取。
import { el } from "../ui/dom.js";
import { toast } from "../ui/toast.js";

const paths = {
  copy: '<rect x="8" y="8" width="13" height="13" rx="2"/><path d="M16 5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2"/>',
  order: '<path d="M4 6h10M4 12h7m-7 6h4M18 5v14m-4-4 4 4 4-4"/>',
  moveUp: '<path d="m6 15 6-6 6 6"/>',
  moveDown: '<path d="m6 9 6 6 6-6"/>',
  home: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
  panel: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16"/>',
  recent: '<path d="M3 11a9 9 0 1 1 2.4 7M3 5v6h6m3-4v5l3 2"/>',
  keys: '<rect x="2" y="5" width="20" height="14" rx="2.5"/><path d="M6 9h.1M10 9h.1M14 9h.1M18 9h.1M6 12h.1M10 12h.1M14 12h.1M18 12h.1M9 15h6"/>',
  safe: '<path d="m12 2 8 3.5v6c0 4.8-3.9 8.5-8 10.5-4.1-2-8-5.7-8-10.5v-6z"/><path d="m8.5 11.5 2.5 2.6 4.8-5"/>',
  plus: '<path d="M12 4v16M4 12h16"/>',
  up: '<path d="M12 16V3m-5 5 5-5 5 5M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4"/>',
  next: '<path d="m9 6 6 6-6 6"/>',
  close: '<path d="m6 6 12 12M6 18 18 6"/>',
  undo: '<path d="M9 5 3 11l6 6M3 11h11c5 0 7 3 7 8"/>',
  redo: '<path d="m15 5 6 6-6 6m6-6H10c-5 0-7 3-7 8"/>',
  split: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M12 2v20"/>',
  expand: '<path d="M4 10V4h6M14 4h6v6m0 4v6h-6m-4 0H4v-6"/>',
  restore: '<path d="M4 10h6V4m4 0v6h6m0 4h-6v6m-4 0v-6H4"/>',
  download: '<path d="M12 3v12m-5-5 5 5 5-5M4 16v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3"/>',
};

export const icon = (key) => '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' + paths[key] + '</svg>';
export const iconButton = (name, label, handler) => el("button.icon-btn", {
  type: "button", "aria-label": label, title: label, html: icon(name), onclick: handler,
});
export const modKey = /Mac|iPhone|iPad/.test(globalThis.navigator?.platform || "") ? "⌘" : "Ctrl";

export function keyboardHelp(pick) {
  const dlg = el("dialog.key-help", { "aria-labelledby": "key-title" },
    el("div.key-head", {}, el("h2#key-title", { text: "键盘快捷键" }),
      iconButton("close", "关闭", () => dlg.close())),
    ...[["打开图片", modKey, "O"], ["粘贴图片", modKey, "V"], ["搜索工具", modKey, "K"],
      ["撤销", modKey, "Z"], ["重做", modKey, "Shift", "Z"],
      ["缩略图栏切换图片", "←", "→"], ["缩略图栏移动图片", "Alt", "←", "→"], ["关闭弹窗", "Esc"]]
      .map(([text, ...keys]) => el("div.key-row", {}, el("span", { text }),
        ...keys.map(key => el("kbd", { text: key })))),
  );
  dlg.addEventListener("click", e => { if (e.target === dlg) dlg.close(); });
  document.body.append(dlg);
  document.addEventListener("keydown", e => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "o" && !document.querySelector("dialog[open]")) {
      e.preventDefault();
      pick();
    }
  });
  const button = iconButton("keys", "键盘快捷键", () => dlg.showModal());
  button.classList.add("keyboard-help");
  return button;
}

export function emptyStage(load) {
  const files = [["lake", "山间湖泊"], ["orange", "鲜橙"], ["night", "霓虹街道"], ["puppy", "小金毛"]];
  const samples = el("div.samples", {},
    el("div.sample-label", { text: "或试试示例图片" }),
    el("div.sample-strip", {}, ...files.map(([id, label]) => {
      const src = import.meta.env.BASE_URL + "samples/" + id + ".jpg";
      const btn = el("button.sample", {
        type: "button", title: "打开示例：" + label, "aria-label": "打开示例：" + label,
      }, el("img", { src, alt: "", draggable: "false" }));
      btn.addEventListener("click", async () => {
        btn.disabled = true;
        try {
          const res = await fetch(src);
          if (!res.ok) throw new Error();
          await load(new File([await res.blob()], label + ".jpg", { type: "image/jpeg" }));
        } catch {
          toast("示例图片读取失败，请选择本地图片。", { type: "error" });
        } finally {
          btn.disabled = false;
        }
      });
      return btn;
    })),
  );
  const zone = el("button.dropzone", { type: "button", "aria-label": "选择图片" },
    el("img.prints", { src: import.meta.env.BASE_URL + "prints.svg", alt: "", draggable: "false" }),
    el("span.dropzone-title", { text: "拖放图片到这里" }),
    el("span.dropzone-sub", { text: "支持 JPG、PNG、WebP、AVIF、GIF、BMP，可多选" }),
    el("span.pick-action", { html: icon("up") + "选择图片" }),
    el("span.paste-hint", {}, "也可以按 ", el("kbd", { text: modKey }), " + ", el("kbd", { text: "V" }), " 粘贴"),
  );
  return el("div.welcome", {}, el("div.welcome-content", {}, zone, samples));
}
