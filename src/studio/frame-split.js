import { checkPixels, decodeImage, releaseSource } from "../core/decode.js";
import { baseName, formatBytes, stripExt } from "../core/format.js";
import { encodeCanvas } from "../core/encode.js";
import { createZip } from "../core/zip.js";
import { el } from "../ui/dom.js";
import { chips, field, group, hint, primaryBtn, slider, statRow } from "./controls.js";
import { pagePicker } from "./page-picker.js";
import { download } from "./workspace.js";

// 即使只提取末帧，也要从头合成此前的局部更新。仅对选中的帧编码，按指定顺序交付。
async function extract(info, frames, order, base, add, signal, progress) {
  const positions = new Map(order.map((i, position) => [i, position]));
  const end = Math.max(...order) + 1;
  const files = [];
  const images = [];
  function release() {
    for (const image of images) releaseSource(image?.source);
    images.length = files.length = 0;
  }
  signal.addEventListener("abort", release, { once: true });
  let done = 0;
  let index = 0;
  try {
    for await (const canvas of frames(info, end, signal)) {
      signal.throwIfAborted();
      const position = positions.get(index++);
      if (position === undefined) continue;
      progress("正在拆帧 " + (++done) + " / " + order.length);
      const png = await encodeCanvas(canvas, { format: "png" });
      signal.throwIfAborted();
      const name = base + "-" + String(position + 1).padStart(2, "0") + ".png";
      const file = new File([png], name, { type: "image/png" });
      files[position] = file;
      if (add) {
        images[position] = { ...await decodeImage(file), file };
        signal.throwIfAborted();
      }
    }
    if (done !== order.length) throw new Error("未能读完选定的帧");
    if (add) return { images };
    progress("正在打包…");
    const blob = await createZip(files.map(file => ({ name: file.name, blob: file })), { signal });
    return { blob, name: base + "-frames.zip" };
  } catch (error) {
    release();
    throw error;
  } finally {
    signal.removeEventListener("abort", release);
  }
}

export function frameSplitPanel(ws, { name, accepts, read, frames, maxFrames, seconds }) {
  return {
    title: name + " 拆帧",
    desc: "按原动画的叠放规则还原完整画面，可选帧加入图片列表或直接下载 PNG 压缩包。",
    build() {
      let info = null;
      let order = [];
      let active = null;
      let step = 1;
      const stats = el("div.stats");
      const note = el("div.hint", { role: "status" });
      const range = pagePicker("按原动画从 1 开始计数。", changed, "帧号");
      const sampling = chips([[1, "每帧都取"], [2, "隔一帧"], [3, "隔两帧"]], 1, value => {
        step = value;
        changed();
      });
      const max = slider({
        min: 1, max: maxFrames, value: maxFrames, format: v => v + " 帧", onInput: changed,
      });
      const settings = group("取样", range.node, sampling, field("最多", max.input, max.out),
        hint("先按帧号排列，再按间隔取样。文件按输出顺序从 01 编号。"));
      const actions = [
        ["read", "读出帧数", "取消读取"],
        ["add", "拆成帧并加进列表", "取消拆帧"],
        ["zip", "拆帧并下载 ZIP", "取消导出"],
      ].map(([mode, label, cancel]) => {
        const button = primaryBtn(label, () => run(mode));
        button.dataset.ownState = "1";
        return { mode, label, cancel, button };
      });

      function sync() {
        const available = ws.doc && accepts(ws.doc.file);
        for (const { mode, label, cancel, button } of actions) {
          button.textContent = active?.mode === mode ? cancel : label;
          button.disabled = active ? active.mode !== mode : !available || (mode !== "read" && !order.length);
        }
      }

      function refresh() {
        order = [];
        settings.hidden = !info || info.plays === null;
        if (!info) {
          const text = !ws.doc ? "先选一张图片" : accepts(ws.doc.file) ? "点「读出帧数」查看动画" : "请选择 " + name + " 文件";
          stats.replaceChildren(statRow("提示", text));
        } else if (info.plays === null) {
          stats.replaceChildren(statRow("提示", "静态 PNG，只有一整幅，没有帧可拆"));
        } else {
          order = range.read(info.frames.length, list =>
            list.filter((_, i) => i % step === 0).slice(0, Number(max.input.value)));
          const duration = seconds(info).toFixed(2) + " 秒";
          const rows = [
            statRow("画幅", info.width + " × " + info.height),
            statRow("总帧数", info.total + " 帧" + (info.truncated ? "（只读前 " + info.frames.length + " 帧）" : "")),
            statRow(info.truncated ? "已读时长" : "总时长", duration),
          ];
          if (info.plays !== undefined) rows.push(statRow("循环", info.plays === 0 ? "无限循环" : "播 " + info.plays + " 遍"));
          rows.push(statRow("这次拆出", order.length + " 张"));
          rows.push(statRow("加入列表的像素占用", "约 " + formatBytes(order.length * info.width * info.height * 4)));
          stats.replaceChildren(...rows);
        }
        sync();
      }

      function cancel() {
        if (!active) return;
        active.controller.abort();
        active = null;
        ws.status.done();
        note.textContent = "已取消，未加图或下载。";
        sync();
      }

      function changed() {
        if (active) cancel();
        else note.textContent = "";
        refresh();
      }

      async function run(mode) {
        if (active) { if (active.mode === mode) cancel(); return; }
        const file = ws.doc?.file;
        if (!file || !accepts(file)) return;
        if (mode !== "read" && (!order.length || !range.valid())) return;
        const controller = new AbortController();
        const { signal } = controller;
        active = { mode, controller };
        sync();
        const progress = text => {
          if (signal.aborted) return;
          note.textContent = text;
          ws.status.show(text);
        };
        try {
          if (mode === "read") {
            progress("正在读取 " + name + "…");
            const bytes = new Uint8Array(await file.arrayBuffer());
            signal.throwIfAborted();
            const value = await read(bytes);
            signal.throwIfAborted();
            checkPixels(value.width, value.height);
            info = value;
            note.textContent = "";
            refresh();
          } else {
            progress("正在准备拆帧…");
            const base = stripExt(baseName(file.name)) || "frame";
            const result = await extract(info, frames, order, base, mode === "add", signal, progress);
            if (signal.aborted) {
              result.images?.forEach(image => releaseSource(image.source));
              return;
            }
            if (result.images) {
              const count = result.images.length;
              // 入列会切换文档并重建面板，交接前先结束旧任务。
              active = null;
              ws.status.done();
              ws.appendImages(result.images);
              ws.toast("已加入 " + count + " 张静图");
            } else {
              download(result.blob, result.name);
              note.textContent = "已打包 " + order.length + " 帧，共 " + formatBytes(result.blob.size);
            }
          }
        } catch (error) {
          if (signal.aborted) return;
          note.textContent = (mode === "read" ? "读取失败，" : "拆帧失败，") + (error.message || error);
          ws.toast(note.textContent, { type: "error" });
        } finally {
          if (active?.controller === controller) {
            active = null;
            ws.status.done();
            sync();
          }
        }
      }

      refresh();
      return {
        nodes: [
          group("来源", hint("使用原文件，最多读取前 " + maxFrames + " 帧。导出 ZIP 不会增加列表中的图片。"), actions[0].button),
          settings,
          group("结果", stats, actions[1].button, actions[2].button, note),
        ],
        dispose() { cancel(); info = null; },
      };
    },
  };
}
