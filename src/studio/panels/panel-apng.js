// 动图 APNG：把底部列表的每张图当一帧，写成一个 APNG（PNG 的动画扩展）。
// 与「动图 GIF」分工：那边 256 色、透明只有全透/全不透；这边 24 位色 + 8 位 alpha。
// 两个面板的帧来源、节奏、画幅逻辑完全一样，差别只在编码器和「体积/画质」的取舍。

import { el } from "../../ui/dom.js";
import { formatBytes, stripExt, baseName } from "../../core/format.js";
import { DEFAULT as APNG_DEFAULT, encodeAnimatedPng, inspectApng } from "../../core/apng.js";
import { makeCanvas, ctx2d } from "../../core/encode.js";
import { download } from "../workspace.js";
import { field, group, chips, slider, primaryBtn, statRow, hint } from "../controls.js";

/** 等比例缩到统一画幅里，居中、透明补边 —— 帧尺寸必须一致，APNG 的帧也共用一块画布。 */
function toFrame(doc, width, height) {
  const c = makeCanvas(width, height);
  const ctx = ctx2d(c);
  const k = Math.min(width / doc.width, height / doc.height);
  const dw = Math.max(1, Math.round(doc.width * k));
  const dh = Math.max(1, Math.round(doc.height * k));
  ctx.drawImage(doc.source, Math.round((width - dw) / 2), Math.round((height - dh) / 2), dw, dh);
  return ctx.getImageData(0, 0, width, height);
}

const RATES = [
  [500, "2 帧/秒"],
  [200, "5 帧/秒"],
  [100, "10 帧/秒"],
  [60, "≈16 帧/秒"],
];

const QUALITY = [
  ["0", "无损"],
  ["256", "256 色"],
  ["64", "64 色"],
];

const EDGE = 720;

/** 超过这个像素总量，编码期间的内存会到几百 MB —— 提醒而不是拦。 */
const HEAVY_PIXELS = 80_000_000;

const NOTE =
  "无损档每帧整幅写，像素一比一，体积约等于每帧一张 PNG；量化档会做帧间差分（只写改动的那块），" +
  "照片类内容能小一半以上，但渐变图反而可能更大 —— 试一次看数字再定。";

export function apngPanel(ws) {
  return {
    title: "动图 APNG",
    desc: "跟「动图 GIF」同一批帧，但保留 24 位色和半透明 —— 渐变、阴影、羽化边缘不会糊成 256 色。浏览器都认，聊天软件不一定。",
    build() {
      const opts = { ...APNG_DEFAULT, maxEdge: EDGE };
      const info = el("div.stats");
      const copy = el("div.hint");

      const rateChips = chips(RATES.map(([ms, label]) => [String(ms), label]), String(opts.delay), (key) => {
        opts.delay = Number(key);
        delay.value = key;
        refresh();
      });
      const delay = el("input", {
        type: "number", min: 20, max: 60000, step: 1, required: true, value: opts.delay,
        oninput: () => {
          if (!delay.validity.valid) return;
          opts.delay = delay.valueAsNumber;
          rateChips.set(String(opts.delay));
          refresh();
        },
      });
      const plays = el("input", {
        type: "number", min: 0, max: 4294967295, step: 1, required: true, value: opts.plays,
        oninput: () => {
          if (!plays.validity.valid) return;
          opts.plays = plays.valueAsNumber;
          refresh();
        },
      });

      const qualityChips = chips(QUALITY, String(opts.colors), (key) => {
        opts.colors = Number(key);
        refresh();
      });

      const edge = slider({
        min: 120, max: 1600, step: 20, value: opts.maxEdge,
        format: (v) => `${v}px`,
        onInput: (v) => { opts.maxEdge = v; refresh(); },
      });

      /** 统一画幅：按最大帧的长边算，等比缩到 maxEdge 以内 */
      function frameSize() {
        if (!ws.docs.length) return { width: 0, height: 0 };
        const maxW = Math.max(...ws.docs.map((d) => d.width));
        const maxH = Math.max(...ws.docs.map((d) => d.height));
        const k = Math.min(1, opts.maxEdge / Math.max(maxW, maxH));
        return { width: Math.max(1, Math.round(maxW * k)), height: Math.max(1, Math.round(maxH * k)) };
      }

      function refresh() {
        if (!ws.docs.length) {
          info.replaceChildren(statRow("提示", "先拖几张图片进来"));
          copy.textContent = "";
          return;
        }
        const { width, height } = frameSize();
        const sec = (ws.docs.length * opts.delay) / 1000;
        const rows = [
          statRow("帧数", `${ws.docs.length} 帧`),
          statRow("画幅", `${width} × ${height}`),
          statRow("每轮时长", `${sec.toFixed(2)} 秒`),
          statRow("播放", opts.plays ? opts.plays + " 次" : "无限循环"),
          statRow("帧率", `${(1000 / opts.delay).toFixed(1)} 帧/秒`),
          statRow("压缩", opts.colors ? `${opts.colors} 色 + 帧间差分` : "无损真彩"),
        ];
        const pixels = width * height * ws.docs.length;
        if (pixels > HEAVY_PIXELS) {
          rows.push(statRow("提醒", `${(pixels / 1e6).toFixed(0)} 百万像素，编码要吃几百 MB 内存，把「长边」调小更稳`));
        }
        info.replaceChildren(...rows);
      }

      let busy = false;

      async function run() {
        if (busy || ws.docs.length < 2 || !delay.reportValidity() || !plays.reportValidity()) return;
        busy = true;
        exportBtn.disabled = true;
        copy.textContent = "";
        ws.status.show(`正在编码 ${ws.docs.length} 帧…`);
        try {
          const { width, height } = frameSize();
          const base = stripExt(baseName(ws.docs[0].file.name)) || "anim";
          const frames = ws.docs.map((d) => toFrame(d, width, height));
          const settings = { ...opts };
          const blob = await encodeAnimatedPng(frames, settings);
          // 写完自己验一遍结构：帧数、序号、每帧矩形都从字节里读回来，不信编码器的返回值
          const bytes = new Uint8Array(await blob.arrayBuffer());
          const check = inspectApng(bytes);
          if (!check.seqOk || check.frames !== frames.length || check.rects.length !== frames.length ||
              check.plays !== settings.plays || check.delays.some(ms => ms !== settings.delay)) {
            throw new Error("动画帧或播放参数未通过检查");
          }
          download(blob, `${base}-anim.png`);

          const full = check.rects.filter((r) => r.width === check.width && r.height === check.height).length;
          copy.textContent =
            `已导出 ${formatBytes(bytes.length)} · ${check.frames} 帧 · 自检通过：` +
            `序号 ${check.seqOk ? "连续" : "断了"}，${full}/${check.rects.length} 帧整幅` +
            (check.plays === 0 ? "，无限循环" : "，播放 " + check.plays + " 次");
          ws.status.done(`已导出 ${formatBytes(bytes.length)}`);
        } catch (err) {
          ws.toast(`编码失败：${err.message}`, { type: "error" });
          ws.status.error("编码失败");
        } finally {
          busy = false;
          exportBtn.disabled = ws.docs.length < 2;
        }
      }

      const exportBtn = primaryBtn("编成 APNG 并下载", () => run());
      exportBtn.dataset.ownState = "true";

      function syncBtn() {
        exportBtn.disabled = busy || ws.docs.length < 2;
        refresh();
      }

      const offDocs = ws.on("docs", syncBtn);
      const offLoad = ws.on("load", syncBtn);
      syncBtn();

      return {
        nodes: [
          group("帧", hint("左边有几张图就有几帧，列表顺序就是播放顺序。")),
          group("节奏", rateChips, field("每帧时长（毫秒）", delay),
            field("播放次数", plays), hint("每帧 20 到 60000 毫秒。播放次数填 0 表示无限循环。")),
          group("画幅", field("长边", edge.input, edge.out)),
          group("画质", qualityChips, hint(NOTE)),
          group("结果", info, exportBtn, copy),
        ],
        dispose() {
          offDocs();
          offLoad();
        },
      };
    },
  };
}
