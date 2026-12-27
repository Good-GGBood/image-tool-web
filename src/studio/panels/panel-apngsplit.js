// APNG 拆帧：列表里选一张 APNG，把每一帧拆成静图加回列表。
// 每帧的像素由浏览器解（core 只负责把块拼成一张合法静态 PNG），
// 这里负责按 fcTL 的 dispose / blend 把每帧叠到整幅画布上。

import { makeCanvas, ctx2d, encodeCanvas } from "../../core/encode.js";
import { framePngs, MAX_FRAMES } from "../../core/apngsplit.js";
import { stripExt, baseName, formatBytes } from "../../core/format.js";
import { el } from "../../ui/dom.js";
import { field, group, slider, primaryBtn, hint, statRow } from "../controls.js";

const NOTE = "一帧一张图加进底部列表。想让它们变成别的动图，切到「动图 APNG」重编就行。";

export function apngSplitPanel(ws) {
  return {
    title: "APNG 拆帧",
    desc: "把 APNG 拆成一张张静图。按每一帧的矩形与叠放规则还原成整幅，透明与半透明都保留。",
    build() {
      const opts = { max: MAX_FRAMES };
      const stats = el("div.stats");
      const copy = el("div.hint");
      let info = null; // framePngs 的结果
      let busy = false;

      const maxSlider = slider({
        min: 2, max: MAX_FRAMES, step: 1, value: opts.max,
        format: (v) => `${v} 帧`,
        onInput: (v) => { opts.max = v; refresh(); },
      });

      /** 当前选中的这张是不是 PNG —— APNG 在浏览器里也是 image/png，静态 PNG 会在读完被点出来 */
      function isPng() {
        const f = ws.doc?.file;
        return !!f && (/^image\/png$/i.test(f.type || "") || /\.png$/i.test(f.name || ""));
      }

      /** 这次实际会拆出几帧 */
      function picked() {
        if (!info) return [];
        return info.frames.slice(0, opts.max);
      }

      function loopLabel() {
        if (!info || info.plays === null) return "不循环（静态一张）";
        return info.plays === 0 ? "无限循环" : `播 ${info.plays} 遍`;
      }

      function refresh() {
        if (!ws.doc) {
          stats.replaceChildren(statRow("提示", "先选一张图片"));
          return;
        }
        if (!isPng()) {
          stats.replaceChildren(statRow("提示", "这张不是 PNG，选一张 APNG 再拆"));
          return;
        }
        if (!info) {
          stats.replaceChildren(statRow("提示", "点「读出帧数」看看里面有什么"));
          return;
        }
        if (info.plays === null) {
          stats.replaceChildren(
            statRow("画幅", `${info.width} × ${info.height}`),
            statRow("提示", "这张是静态 PNG，只有一整幅，没有帧可拆"),
          );
          return;
        }
        const ms = info.frames.reduce((n, f) => n + (f.delay || 0), 0);
        stats.replaceChildren(
          statRow("画幅", `${info.width} × ${info.height}`),
          statRow("总帧数", `${info.total} 帧${info.truncated ? "（最高" + MAX_FRAMES + " 帧，可拆前 " + info.frames.length + " 帧）" : ""}`),
          statRow("总时长", `${(ms / 1000).toFixed(2)} 秒`),
          statRow("循环", loopLabel()),
          statRow("这次拆出", `${picked().length} 张`),
        );
      }

      async function read() {
        if (busy || !isPng()) return;
        busy = true;
        copy.textContent = "";
        readBtn.disabled = true;
        ws.status.show("正在读 APNG…");
        try {
          const bytes = new Uint8Array(await ws.doc.file.arrayBuffer());
          info = framePngs(bytes, { maxFrames: MAX_FRAMES });
          ws.status.done(info.plays === null ? "静态 PNG，没有帧" : `读到 ${info.total} 帧`);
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
        if (busy || !info || !isPng()) return;
        const frames = picked();
        if (!frames.length) return;
        busy = true;
        copy.textContent = "";
        syncButtons();
        const base = stripExt(baseName(ws.doc.file.name)) || "frame";
        const canvas = makeCanvas(info.width, info.height);
        const ctx = ctx2d(canvas);
        const files = [];
        let snapshot = null;
        try {
          for (let i = 0; i < frames.length; i++) {
            const f = frames[i];
            if (i > 0) {
              const prev = frames[i - 1];
              // dispose 2 = 把这帧的矩形清成透明；3 = 回到画这帧之前的样子
              if (prev.dispose === 2) ctx.clearRect(prev.x, prev.y, prev.w, prev.h);
              else if (prev.dispose === 3 && snapshot) ctx.putImageData(snapshot, 0, 0);
            }
            if (f.dispose === 3) snapshot = ctx.getImageData(0, 0, info.width, info.height);

            const bmp = await createImageBitmap(new Blob([f.png], { type: "image/png" }));
            // blend 0 = 整块替换（含透明），1 = 正常叠上去
            if (f.blend === 0) ctx.clearRect(f.x, f.y, f.w, f.h);
            ctx.drawImage(bmp, f.x, f.y);
            bmp.close?.();

            const blob = await encodeCanvas(canvas, { format: "png" });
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
          syncButtons();
        }
      }

      const readBtn = primaryBtn("读出帧数", () => read());
      const splitBtn = primaryBtn("拆成帧并加进列表", () => explode());
      // 这两个按钮的可用性取决于"选中的是不是 PNG、读到没有"，不是"有没有图"，
      // 所以标了 ownState 让 workspace 的统一守卫别插手。
      readBtn.dataset.ownState = "1";
      splitBtn.dataset.ownState = "1";

      function syncButtons() {
        const png = isPng();
        readBtn.disabled = busy || !png;
        splitBtn.disabled = busy || !info || info.plays === null || !picked().length;
      }

      // 换图就把上一次的结果丢掉，别让统计停在上一张身上
      const onLoad = () => { info = null; copy.textContent = ""; refresh(); syncButtons(); };
      const offLoad = ws.on("load", onLoad);
      const offSelect = ws.on("select", onLoad);

      syncButtons();
      refresh();

      return {
        nodes: [
          group("来源", hint("选列表里的 APNG，或者先把动图拖进来。静态 PNG 读完会直接告诉你没有帧。")),
          group("取样", field("最多", maxSlider.input, maxSlider.out)),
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
