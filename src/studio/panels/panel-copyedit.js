// 「套用参数」：把当前这张调好的样子，写进列表里其它图上。
//
// 跟旁边两个面板的分工（这三个经常被混为一谈，所以写清楚）：
//   批量        —— 只换格式、压体积，像素一个都不动。
//   套用到全部  —— 把效果套上去，**直接打包成 ZIP 下载**，不回写工作区。
//   套用参数    —— 把参数**写进那几张图各自的编辑状态**：不导出，之后点开哪张就能接着改，
//                  每张都有自己的撤销栈（"套用参数"是起点）；套错了整批撤掉就行。
//
// 位置类的参数（裁剪框、打码框）按比例缩放后一起套 —— 「套用到全部」当初不敢碰这块，
// 因为它只管导出；这里缩放到目标尺寸上，构图就跟着走了（4K 上裁的 3:2 到 800×600 还是 3:2）。

import { SIZE_BOUND_LABELS } from "../../core/copyedit.js";
import { describeActive } from "../../core/applyall.js";
import { KEYS, presetTransfer } from "../../core/preset.js";
import { field, ghostBtn, group, hint, primaryBtn, seg, statRow } from "../controls.js";
import { el } from "../../ui/dom.js";
import { effectDefaults } from "../editor.js";

export function copyEditPanel(ws) {
  return {
    title: "套用参数",
    desc: "选中要同步的图片，可只套调色预设。最近一次套用可以整批撤销。",
    build() {
      const info = el("div.stats");
      const list = el("div.ce-list");
      const picked = new Set(); // 按文档身份记勾选，重排、删除不串位
      const excluded = new WeakSet();
      const note = el("div.hint", { hidden: true });
      const scopeHint = hint("");
      let onlyPreset = false;
      const scope = seg([["all", "全部参数"], ["preset", "仅调色预设"]], "all", value => {
        onlyPreset = value === "preset";
        refresh();
      });

      const geometryBox = el("input", { type: "checkbox", checked: "" });
      const geometryField = field(
        "",
        el("label.ce-check", {}, geometryBox, el("span", { text: "连裁剪框、打码框一起套（按比例缩放）" })),
      );
      const keepRegions = el("input", { type: "checkbox", checked: true });
      const keepField = el("label.ce-check", {}, keepRegions, el("span", { text: "保留目标图原有的打码框" }));
      const protection = el("p.hint", { role: "status" });
      const positions = group("位置类", geometryField, keepField, protection);
      geometryBox.addEventListener("change", refresh);
      keepRegions.addEventListener("change", syncBtn);

      /** 目标候选：除当前这张以外的所有图 */
      const targets = () => {
        const out = [];
        for (let i = 0; i < ws.docs.length; i += 1) {
          const meta = ws.docMeta(i);
          if (meta && !meta.active) out.push({ ...meta, doc: ws.docs[i] });
        }
        return out;
      };

      function renderList() {
        const rows = targets();
        // 暂时切到未勾选的图片再切回来，仍保留明确排除的选择。
        picked.clear();
        for (const { doc } of rows) if (!excluded.has(doc)) picked.add(doc);
        list.replaceChildren();
        if (!rows.length) {
          list.append(el("p.dim", { text: ws.docs.length ? "只有一张图，没什么可套的。" : "先拖几张图片进来。" }));
          return;
        }
        for (const r of rows) {
          const box = el("input", { type: "checkbox" });
          box.checked = picked.has(r.doc);
          box.addEventListener("change", () => {
            if (box.checked) {
              picked.add(r.doc);
              excluded.delete(r.doc);
            } else {
              picked.delete(r.doc);
              excluded.add(r.doc);
            }
            syncBtn();
          });
          list.append(
            el(
              "label.ce-row" + (r.edited ? ".is-edited" : ""),
              { dataset: { i: String(r.index) } },
              box,
              el("span.ce-name", { text: r.name }),
              el("span.ce-meta", { text: `${r.width} × ${r.height}${r.edited ? " · 已改" : ""}` }),
            ),
          );
        }
      }

      function syncBtn() {
        const n = picked.size;
        goBtn.textContent = n ? `套用到选中的 ${n} 张` : "先勾选要套给哪几张";
        goBtn.disabled = n === 0 || !ws.doc;
        const protectedCount = [...picked].filter(d => d.snap?.regions?.length).length;
        keepRegions.disabled = !geometryBox.checked;
        protection.textContent = !geometryBox.checked
          ? "沿用目标图的裁剪和打码框。旋转、翻转和缩放仍会套用。"
          : keepRegions.checked
            ? "保留已有打码框，合并新框。导出前请逐张检查遮挡范围。"
            : "将覆盖 " + protectedCount + " 张目标图的原有打码框。源图没有打码框时会清空这些框。";
      }

      function refresh() {
        review.hidden = true;
        const active = ws.doc;
        positions.hidden = onlyPreset;
        scopeHint.textContent = onlyPreset
          ? "同步当前图的调色、色相、通道、黑白、曲线、渐变、分色调、局部对比、锐化、移轴、径向模糊、颗粒。未调整的项目会重置，保留各图裁剪、打码、水印和其他设置。"
          : "可复制效果、文字水印和尺寸设置。图片水印和双重曝光的辅助图片不会复制。";
        const source = onlyPreset ? Object.fromEntries(KEYS.map(key => [key, ws[key]])) : ws;
        const { labels } = describeActive(source, effectDefaults(), { forCopy: true });
        const crop = active && ws.state ? ws.state.crop : null;
        const geo =
          crop && (crop.w < active.width || crop.h < active.height || crop.x || crop.y)
            ? "裁剪框"
            : "";
        const parts = onlyPreset ? labels : [...(geometryBox.checked && geo ? [geo] : []),
          ...(geometryBox.checked && ws.regions.length ? ["打码框"] : []), ...labels];
        const dropped = [];
        if (active && !onlyPreset) {
          for (const d of ws.docs) {
            if (d === active || !ws.clone?.strokes?.length) continue;
            if (d.width !== active.width || d.height !== active.height) dropped.push(d.file.name);
          }
        }
        info.replaceChildren(
          statRow("张数", `${ws.docs.length} 张`),
          statRow("当前图片", active ? `${active.width} × ${active.height}` : "—"),
          statRow("会套用", parts.length ? parts.join("、") : onlyPreset ? "重置预设的 12 项效果" : "源图未调整的效果会重置目标图对应参数"),
        );
        if (dropped.length) {
          // 说清楚"哪张少了什么"，不然用户会以为图章笔触也搬过去了
          note.hidden = false;
          note.textContent = `这些图和当前这张尺寸不同，${SIZE_BOUND_LABELS.clone}不会跟着搬：${dropped.slice(0, 3).join("、")}${
            dropped.length > 3 ? ` 等 ${dropped.length} 张` : ""
          }。`;
        } else {
          note.hidden = true;
        }
        renderList();
        syncBtn();
        revertBtn.disabled = !ws.canRevertCopy();
      }

      const goBtn = primaryBtn("套用到选中的 0 张", () => {
        if (!ws.doc) {
          ws.toast("先打开一张图", { type: "error" });
          return;
        }
        const idx = [...picked].map(doc => ws.docs.indexOf(doc)).filter((i) => ws.docs[i] && i !== ws.active).sort((a, b) => a - b);
        if (!idx.length) {
          ws.toast("先勾选要套给哪几张", { type: "error" });
          return;
        }
        const r = ws.copyToDocs(idx, {
          geometry: geometryBox.checked,
          keepRegions: keepRegions.checked,
          transferPreset: onlyPreset ? presetTransfer(ws) : undefined,
        });
        if (!r.ok) {
          ws.toast("当前没有图", { type: "error" });
          return;
        }
        const extra = r.dropped.length ? "（未套用" + r.dropped.join("、") + "）" : "";
        const skipped = idx.length - r.count;
        if (!r.count) ws.toast("所选图片的调色参数已一致，无需重复套用");
        else ws.toast(`套用到 ${r.count} 张${skipped ? "，跳过相同的 " + skipped + " 张" : ""}${extra}`, { type: "ok", ttl: 3600 });
        refresh();
        revertBtn.disabled = !ws.canRevertCopy();
      });
      goBtn.dataset.ownState = "1";
      goBtn.disabled = true;

      function restore(discardLater) {
        const n = ws.revertCopy({ discardLater });
        if (n) ws.toast(`已把 ${n} 张还原成套之前的样子`, { type: "ok", ttl: 3200 });
        refresh();
      }
      const message = el("p.hint", { role: "status", style: { overflowWrap: "anywhere" } });
      const cancel = ghostBtn("保留现状", () => {
        review.hidden = true;
        revertBtn.focus();
      });
      const unchanged = ghostBtn("只还原未再编辑的图片", () => restore(false));
      const discard = ghostBtn("放弃后续修改", () => restore(true));
      const review = el("div.stack", { hidden: true }, message, cancel, unchanged, discard);
      const revertBtn = ghostBtn("撤掉上次套的", () => {
        const { total, changed } = ws.reviewCopy();
        if (!changed.length) return restore(false);
        const safe = total - changed.length;
        const names = changed.slice(0, 3).join("、") + (changed.length > 3 ? "等" : "");
        message.textContent = `${names} 共 ${changed.length} 张在套用后有新编辑。全部还原会丢失这些修改和重做记录。`;
        unchanged.hidden = !safe;
        unchanged.textContent = `只还原未再编辑的 ${safe} 张`;
        discard.textContent = `放弃后续修改，还原 ${total} 张`;
        review.hidden = false;
        cancel.focus();
      });
      revertBtn.disabled = !ws.canRevertCopy();

      const allBtn = ghostBtn("全选", () => {
        for (const r of targets()) excluded.delete(r.doc);
        renderList();
        syncBtn();
      });
      const noneBtn = ghostBtn("全不选", () => {
        for (const r of targets()) excluded.add(r.doc);
        renderList();
        syncBtn();
      });

      const offDocs = ws.on("docs", refresh);
      const offLoad = ws.on("load", refresh);
      const offSelect = ws.on("select", refresh);
      const offHistory = ws.on("history", refresh);
      refresh();

      return {
        keepOnDocChange: true,
        nodes: [
          group(
            "会套用什么",
            scope,
            info,
            note,
            scopeHint,
          ),
          group(
            "套给哪几张",
            el("div.ce-actions", {}, allBtn, noneBtn),
            list,
            hint("套用后，底部缩略图旁会出现标记。可整批撤销最近一次套用。"),
          ),
          positions,
          group("开始", goBtn, revertBtn, review),
        ],
        dispose() {
          offDocs();
          offLoad();
          offSelect();
          offHistory();
        },
      };
    },
  };
}
