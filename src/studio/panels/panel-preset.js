// 预设面板：把当前这一套调色存下来，换张图一键套回去。
// 只认效果参数（亮度/对比/曲线/锐化/颗粒…），裁剪框、打码框、水印文字这些跟某一张图
// 绑死的东西一概不进预设 —— 那叫"这一张的编辑记录"，不叫"配方"。
//
// 存的是 localStorage：这个工作台不上传任何东西，配方也不该往外走。

import { el } from "../../ui/dom.js";
import {
  BUILTIN,
  MAX_PRESETS,
  STORAGE_KEY,
  applyEffects,
  captureFrom,
  isBlank,
  makePreset,
  parse,
  serialize,
  uniqueName,
} from "../../core/preset.js";
import { group, primaryBtn, ghostBtn, statRow, hint } from "../controls.js";

export function presetPanel(ws) {
  return {
    title: "预设",
    desc: "调好一套参数存成预设，换张图一键套回去。只存调色这类跟图无关的参数，裁剪框和打码位置不进去。",
    build() {
      const list = el("div.preset-list");
      const stats = el("div.stats");
      const nameInput = el("input", { type: "text", maxlength: "24", placeholder: "给这套参数起个名字" });

      /** 读 localStorage。隐私模式下它会直接抛，兜成空表。 */
      let saved = (() => {
        try {
          return parse(localStorage.getItem(STORAGE_KEY), []);
        } catch {
          return [];
        }
      })();

      function persist() {
        try {
          localStorage.setItem(STORAGE_KEY, serialize(saved));
          return true;
        } catch (err) {
          ws.toast(`存不进去（可能是浏览器禁了本地存储）：${err.message}`, { type: "error", ttl: 5000 });
          return false;
        }
      }

      /** 套用：写回工作区 → 重画 → 压进撤销栈，一步撤回 */
      function use(effects, name) {
        applyEffects(ws, effects);
        ws.render();
        ws.commit(true);
        ws.status.done(`已套用「${name}」`);
        syncStats();
      }

      function row(p, sub, deletable) {
        const useBtn = el("button.preset-use", { type: "button", title: `套用「${p.name}」` },
          el("span.preset-name", { text: p.name }),
          el("span.preset-sub", { text: sub }),
        );
        useBtn.addEventListener("click", () => use(p.effects, p.name));
        if (!deletable) return el("div.preset-row", {}, useBtn);

        const del = el("button.preset-del", { type: "button", title: `删掉「${p.name}」`, "aria-label": `删掉 ${p.name}`, text: "×" });
        del.addEventListener("click", () => {
          saved = saved.filter((x) => x.id !== p.id);
          persist();
          paintList();
          syncStats();
          ws.status.done(`已删掉「${p.name}」`);
        });
        return el("div.preset-row", {}, useBtn, del);
      }

      function paintList() {
        const nodes = BUILTIN.map((p) => row(p, "内置", false));
        if (saved.length) {
          nodes.push(el("div.preset-sep", { text: `我存的（${saved.length}）` }));
          for (const p of saved) nodes.push(row(p, "我的", true));
        }
        list.replaceChildren(...nodes);
      }

      // 只在"这套参数能不能存"和计数上动，不重建列表：
      // preview 事件拖滑杆时一秒几十次，重建几十个按钮会明显掉帧
      function syncStats() {
        const off = isBlank(captureFrom(ws));
        stats.replaceChildren(
          statRow("当前参数", off ? "还是原样" : "已经改过"),
          statRow("已存", `${saved.length} / ${MAX_PRESETS}`),
          statRow("存在哪", "这台浏览器的本地存储"),
        );
        saveBtn.disabled = !ws.doc || off;
        saveBtn.textContent = off ? "先调出点变化" : "存下当前参数";
        exportBtn.disabled = !saved.length;
      }

      const saveBtn = primaryBtn("存下当前参数", () => {
        if (!ws.doc) return;
        const effects = captureFrom(ws);
        if (isBlank(effects)) {
          ws.toast("现在还是原样，没有可存的参数", { type: "error", ttl: 4000 });
          return;
        }
        if (saved.length >= MAX_PRESETS) {
          ws.toast(`最多存 ${MAX_PRESETS} 条，先删几条`, { type: "error", ttl: 4000 });
          return;
        }
        const name = uniqueName(nameInput.value || `预设 ${saved.length + 1}`, saved.map((p) => p.name));
        const before = saved;
        saved = [makePreset(name, effects), ...saved];
        if (!persist()) {
          saved = before;
          return;
        }
        nameInput.value = "";
        paintList();
        syncStats();
        ws.status.done(`已存下「${name}」`);
      });

      const exportBtn = ghostBtn("导出预设文件", () => {
        if (!saved.length) return;
        const blob = new Blob([serialize(saved)], { type: "application/json" });
        const url = URL.createObjectURL(blob);
        const a = el("a", { href: url, download: "image-tool-web-presets.json", hidden: true });
        document.body.append(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        ws.status.done(`已导出 ${saved.length} 条预设`);
      });

      const importInput = el("input", {
        type: "file",
        accept: "application/json,.json",
        hidden: true,
        onchange: async () => {
          const file = importInput.files?.[0];
          importInput.value = "";
          if (!file) return;
          try {
            const incoming = parse(await file.text(), []);
            if (!incoming.length) {
              ws.toast("这个文件里没有能用的预设", { type: "error", ttl: 4000 });
              return;
            }
            const used = saved.map((p) => p.name);
            const grown = [...saved];
            for (const p of incoming) {
              if (grown.length >= MAX_PRESETS) break;
              const name = uniqueName(p.name, used);
              used.push(name);
              grown.push(makePreset(name, p.effects));
            }
            const added = grown.length - saved.length;
            saved = grown;
            persist();
            paintList();
            syncStats();
            ws.status.done(added ? `导入了 ${added} 条预设` : "已经存满了，一条也没导进来");
          } catch (err) {
            ws.toast(`读不了这个文件：${err.message}`, { type: "error" });
          }
        },
      });
      const importBtn = ghostBtn("导入预设文件", () => importInput.click());

      const off1 = ws.on("load", syncStats);
      const off2 = ws.on("select", syncStats);
      const off3 = ws.on("preview", syncStats);
      const off4 = ws.on("history", syncStats);
      paintList();
      syncStats();

      return {
        nodes: [
          group("套用", list, hint("点一条就套到当前图上，之后还能用 Ctrl+Z 撤回。内置那三条删不掉也改不了。")),
          group("存下来", el("div.field", {}, el("div.field-label", {}, el("span", { text: "名字" })), nameInput), saveBtn,
            hint("存的是效果参数，不是这张图 —— 换张图套同一套，出来一模一样。")),
          group("搬走", exportBtn, importBtn, importInput, hint("导出一个 json，换台机器或换个浏览器时导回来。")),
          group("状态", stats),
        ],
        dispose() {
          off1();
          off2();
          off3();
          off4();
        },
      };
    },
  };
}
