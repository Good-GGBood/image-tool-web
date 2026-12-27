// GIF 拆帧：列表里选一张 GIF，把它拆成一张张静图加回列表。
// 拆出来的帧和其它图一样能压缩、裁剪、拼版 —— 拆完不用再走别的入口。

import { makeCanvas, ctx2d, encodeCanvas } from "../../core/encode.js";
import { readGifFrames, totalSeconds, MAX_FRAMES } from "../../core/gifdecode.js";
import { stripExt, baseName, formatBytes } from "../../core/format.js";
import { el } from "../../ui/dom.js";
import { field, group, chips, slider, primaryBtn, hint, statRow } from "../controls.js";

const NOTE = "一帧一张图加进底部列表。想让它们变成别的动图，切到「动图 GIF」重编就行。";

const STEPS = [
  [1, "每帧都取"],
  [2, "隔一帧"],
  [3, "隔两帧"],
];

export function gifSplitPanel(ws) {
  return {
    title: "GIF 拆帧",
    desc: "把动图拆成一张张静图。拆出来的帧能接着压缩、裁剪、重新拼版。",
    build() {
      const opts = { step: 1, max: MAX_FRAMES };
      const stats = el("div.stats");
      const copy = el("div.hint");
      let info = null; // { width, height, total, frames, truncated }
      let busy = false;

      const stepChips = chips(STEPS.map(([n, label]) => [String(n), label]), "1", (key) => {
        opts.step = Number(key);
        refresh();
      });

      const maxSlider = slider({
        min: 2, max: MAX_FRAMES, step: 1, value: opts.max,
        format: (v) => `${v} 帧`,
        onInput: (v) => { opts.max = v; refresh(); },
      });

      /** 当前选中的这张是不是 GIF —— 靠类型判断，不靠扩展名 */
      function isGif() {
        const f = ws.doc?.file;
        return !!f && /^image\/gif$/.test(f.type || "");
      }

      /** 这次实际会拆出几帧 */
      function picked() {
        if (!info) return [];
        const all = info.frames.filter((_, i) => i % opts.step === 0);
        return all.slice(0, opts.max);
      }

      function refresh() {
        if (!ws.doc) {
          stats.replaceChildren(statRow("提示", "先选一张图片"));
          return;
        }
        if (!isGif()) {
          stats.replaceChildren(statRow("提示", "这张不是 GIF，选一张动图再拆"));
          return;
        }
        if (!info) {
          stats.replaceChildren(statRow("提示", "点「读出帧数」看看里面有什么"));
          return;
        }
        const rows = [
          statRow("画幅", `${info.width} × ${info.height}`),
          statRow("总帧数", `${info.total} 帧${info.truncated ? "（只读了前 " + info.frames.length + " 帧）" : ""}`),
          statRow("总时长", `${totalSeconds(info.frames).toFixed(2)} 秒`),
          statRow("这次拆出", `${picked().length} 张`),
        ];
        stats.replaceChildren(...rows);
      }

      async function read() {
        if (busy || !isGif()) return;
        busy = true;
        readBtn.disabled = true;
        copy.textContent = "";
        ws.status.show("正在读 GIF…");
        try {
          const bytes = new Uint8Array(await ws.doc.file.arrayBuffer());
          info = await readGifFrames(bytes, { maxFrames: MAX_FRAMES });
          ws.status.done(`读到 ${info.total} 帧`);
        } catch (err) {
          info = null;
          ws.toast(`读不出来：${err.message || err}`, { type: "error", ttl: 5000 });
          ws.status.error("读取失败");
        } finally {
          busy = false;
          readBtn.disabled = false;
          refresh();
          syncButtons();
        }
      }

      async function explode() {
        if (busy || !info || !ws.doc) return;
        const frames = picked();
        if (!frames.length) return;
        busy = true;
        splitBtn.disabled = true;
        copy.textContent = "";
        const base = stripExt(baseName(ws.doc.file.name)) || "frame";
        const files = [];
        try {
          for (let i = 0; i < frames.length; i++) {
            const f = frames[i];
            const c = makeCanvas(f.width, f.height);
            const ctx = ctx2d(c);
            const img = ctx.createImageData(f.width, f.height);
            img.data.set(f.data);
            ctx.putImageData(img, 0, 0);
            const blob = await encodeCanvas(c, { format: "png" });
            files.push(new File([blob], `${base}-${String(i + 1).padStart(2, "0")}.png`, { type: "image/png" }));
            ws.status.show(`拆帧 ${i + 1}/${frames.length}…`);
          }
          const added = await ws.loadFiles(files);
          const size = files.reduce((n, f) => n + f.size, 0);
          copy.textContent = `拆出 ${added.length} 张，共 ${formatBytes(size)}`;
          ws.status.done(`拆出 ${added.length} 张`);
        } catch (err) {
          ws.toast(`拆帧失败：${err.message || err}`, { type: "error", ttl: 5000 });
          ws.status.error("拆帧失败");
        } finally {
          busy = false;
          splitBtn.disabled = false;
          refresh();
          syncButtons();
        }
      }

      const readBtn = primaryBtn("读出帧数", () => read());
      const splitBtn = primaryBtn("拆成帧并加进列表", () => explode());
      // 这两个按钮的可用性取决于"选中的是不是 GIF、读到没有"，不是"有没有图"，
      // 所以标了 ownState 让 workspace 的统一守卫别插手。
      readBtn.dataset.ownState = "1";
      splitBtn.dataset.ownState = "1";

      function syncButtons() {
        const gif = isGif();
        readBtn.disabled = busy || !gif;
        splitBtn.disabled = busy || !info || !picked().length;
      }

      // 换图就把上一次的结果丢掉，别让统计停在上一张身上
      const onLoad = () => { info = null; copy.textContent = ""; refresh(); syncButtons(); };
      const offLoad = ws.on("load", onLoad);
      const offSelect = ws.on("select", onLoad);

      syncButtons();
      refresh();

      return {
        nodes: [
          group("来源", hint("选列表里的 GIF，或者先把动图拖进来。这里只读 GIF，别的格式直接跳过。")),
          group("取样", stepChips, field("最多", maxSlider.input, maxSlider.out)),
          group("结果", stats, readBtn),
          group("带走", splitBtn, copy, hint(NOTE)),
        ],
        dispose() {
          offLoad();
          offSelect();
        },
      };
    },
  };
}
