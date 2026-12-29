// 预设面板：把当前这一套调色存下来，换张图一键套回去。
// 只认效果参数（亮度/对比/曲线/锐化/颗粒…），裁剪框、打码框、水印文字这些跟某一张图
// 绑死的东西一概不进预设 —— 那叫"这一张的编辑记录"，不叫"配方"。
//
// 存的是 localStorage：这个工作台不上传任何东西，配方也不该往外走。

import { el } from "../../ui/dom.js";
import {
  BUILTIN,
  MAX_FILE_BYTES,
  MAX_NAME,
  MAX_PRESETS,
  STORAGE_KEY,
  applyEffects,
  captureFrom,
  isBlank,
  makePreset,
  mergePresets,
  readPresets,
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
      const nameInput = el("input", { type: "text", maxlength: MAX_NAME, placeholder: "给这套参数起个名字" });

      let saved = [];
      let snapshot;
      let damaged = null;
      let deleted = null;
      let disposed = false;
      const error = (message) => ws.toast(message, { type: "error", ttl: 5000 });

      function update(next, text, previous = null, original = null) {
        snapshot = text;
        damaged = original;
        backupBtn.hidden = original === null;
        repairBtn.hidden = true;
        saved = next;
        deleted = previous;
        paintList();
        syncStats();
      }

      function refresh() {
        try {
          const text = localStorage.getItem(STORAGE_KEY);
          if (text === snapshot) return;
          const data = text == null ? { presets: [] } : readPresets(text);
          if (data.invalid || data.overflow) {
            // 仍可套用和导出能读的部分，不要在下一次操作时静默覆盖损坏的原件。
            update(data.presets, undefined, null, text);
            error("本机预设有无效或超限条目，已暂停写入。请先在「备份和恢复」保存原文件。");
          } else {
            update(data.presets, text);
          }
        } catch (err) {
          update([], undefined);
          error(`无法读取本机预设，已暂停写入。${err.message}`);
        }
      }

      function persist(next, previous = null, expected = snapshot) {
        const text = serialize(next);
        if (new Blob([text]).size > MAX_FILE_BYTES) {
          error("预设总大小超过 1 MiB，请减少条目或渐变色标");
          return false;
        }
        try {
          if (expected === undefined || localStorage.getItem(STORAGE_KEY) !== expected) {
            refresh();
            if (snapshot !== undefined) error("本机预设已经更新，请核对列表后重试");
            return false;
          }
          localStorage.setItem(STORAGE_KEY, text);
        } catch {
          error("未能写入本机预设，列表未更改。请检查浏览器存储权限和剩余空间。");
          return false;
        }
        update(next, text, previous);
        return true;
      }

      const undoBtn = ghostBtn("撤销删除", () => {
        if (deleted && persist(deleted)) ws.status.done("已恢复刚删除的预设");
      });

      /** 套用：写回工作区 → 重画 → 压进撤销栈，一步撤回 */
      function use(effects, name) {
        if (!ws.doc) return;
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
          // 老文件中的 id 可能重复，只删掉点中的那一行。
          if (!persist(saved.filter((x) => x !== p), saved)) return;
          undoBtn.focus({ preventScroll: true });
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
        const off = isBlank(ws);
        if (list.querySelector(".preset-use")?.disabled !== !ws.doc) {
          for (const btn of list.querySelectorAll(".preset-use")) btn.disabled = !ws.doc;
        }
        undoBtn.hidden = !deleted;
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
        if (!persist([makePreset(name, effects), ...saved])) return;
        nameInput.value = "";
        ws.status.done(`已存下「${name}」`);
      });

      function download(text, filename) {
        const blob = new Blob([text], { type: "application/json" });
        const url = URL.createObjectURL(blob);
        const a = el("a", { href: url, download: filename, hidden: true });
        document.body.append(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      }

      const backupBtn = ghostBtn("备份含异常条目的原文件", () => {
        if (damaged === null) return;
        download(damaged, "image-tool-web-presets-original.json");
        repairBtn.textContent = `确认备份已保存，仅保留可用的 ${saved.length} 条`;
        repairBtn.hidden = false;
      });
      const repairBtn = ghostBtn("仅保留可用预设", () => {
        if (damaged !== null && persist(saved, null, damaged)) ws.status.done("已恢复预设写入");
      });
      const exportBtn = ghostBtn("导出预设文件", () => {
        if (!saved.length) return;
        download(serialize(saved), "image-tool-web-presets.json");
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
          if (file.size > MAX_FILE_BYTES) {
            error("预设文件超过 1 MiB，请选择工作台导出的 JSON");
            return;
          }
          importBtn.disabled = true;
          try {
            const text = await file.text();
            if (disposed) return;
            const result = mergePresets(saved, text);
            const { next, added, renamed, duplicate, full, invalid } = result;
            if (added && !persist(next)) return;
            const parts = [
              added && `导入 ${added} 条`,
              renamed && `重名改名 ${renamed} 条`,
              duplicate && `跳过重复 ${duplicate} 条`,
              invalid && `无效或空白 ${invalid} 条`,
              full && `超出上限 ${full} 条`,
            ].filter(Boolean);
            if (!parts.length) error("这个文件里没有能用的预设");
            else ws.toast(parts.join("，"), { type: added ? "ok" : "info", ttl: 5000 });
          } catch (err) {
            if (!disposed) error(`读不了这个文件。${err.message}`);
          } finally {
            importBtn.disabled = false;
          }
        },
      });
      const importBtn = ghostBtn("导入预设文件", () => importInput.click());

      const off1 = ws.on("load", syncStats);
      const off2 = ws.on("select", syncStats);
      const off3 = ws.on("preview", syncStats);
      const off4 = ws.on("history", syncStats);
      const onStorage = (event) => {
        if (event.key === STORAGE_KEY || event.key === null) refresh();
      };
      window.addEventListener("storage", onStorage);
      update([], undefined);
      refresh();

      return {
        nodes: [
          group("套用", list, undoBtn, hint("点一条就套到当前图上，之后还能用 Ctrl+Z 撤回。内置那三条删不掉也改不了。")),
          group("存下来", el("div.field", {}, el("div.field-label", {}, el("span", { text: "名字" })), nameInput), saveBtn,
            hint("保存调色参数，换张图也能套用。图片、裁剪框和打码位置不会写入预设。")),
          group("备份和恢复", backupBtn, repairBtn, exportBtn, importBtn, importInput,
            hint("导入本地 JSON（最多 1 MiB）。相同预设自动跳过，同名不同参数会添加序号。")),
          group("状态", stats),
        ],
        dispose() {
          disposed = true;
          window.removeEventListener("storage", onStorage);
          off1();
          off2();
          off3();
          off4();
        },
      };
    },
  };
}
