// 印刷打样：把屏幕上看到的颜色按油墨算一遍，看看印出来还剩多少。
// 这里不给"更好看"的选项 —— 它只负责变难看，而且变的是印上去真会发生的那些难看。
//
// 和"调色"那堆的分工：调色是想让画面变成什么样，打样是想知道画面落到纸上会变成什么样。

import { el } from "../../ui/dom.js";
import { makeCanvas, ctx2d } from "../../core/encode.js";
import {
  DEFAULT,
  MIN_INK,
  MAX_INK,
  PAPER_STOPS,
  PRESETS,
  normalize,
  isIdentity,
  paperLabel,
  inkOverflow,
} from "../../core/cmyk.js";
import { field, group, chips, slider, formatSeg, primaryBtn, ghostBtn, statRow, hint } from "../controls.js";

const INK_STOPS = PAPER_STOPS.map(([ink, label]) => [String(ink), label]);

export function cmykPanel(ws) {
  return {
    title: "印刷打样",
    desc: "按油墨总量、纸张吸墨、网点扩大算一遍：屏幕上鲜的颜色印到纸上会闷多少、暗部的层次会糊掉多少。给要付印的图看一眼，别等打样回来才发现。",
    build() {
      const opts = { format: "jpeg", quality: 0.92 };
      const info = el("div.stats");

      const amount = slider({
        min: 0, max: 100, value: 0, format: (v) => (v > 0 ? `按纸样看 ${v}%` : "看原件"),
        onInput: (v) => { ws.cmyk.amount = v; ws.render(); syncPresets(); syncInfo(); },
      });
      const ink = slider({
        min: MIN_INK, max: MAX_INK, value: DEFAULT.inkLimit, format: (v) => `上限 ${v}%`,
        onInput: (v) => { ws.cmyk.inkLimit = v; ws.render(); syncPresets(); syncInfo(); },
      });
      const gcr = slider({
        min: 0, max: 100, value: DEFAULT.gcr, format: (v) => `灰成分 ${v}%`,
        onInput: (v) => { ws.cmyk.gcr = v; ws.render(); syncPresets(); syncInfo(); },
      });
      const paper = slider({
        min: 0, max: 100, value: DEFAULT.paper, format: (v) => paperLabel(v),
        onInput: (v) => { ws.cmyk.paper = v; ws.render(); syncPresets(); syncInfo(); },
      });
      const gain = slider({
        min: 0, max: 100, value: DEFAULT.gain, format: (v) => `扩大 ${v}%`,
        onInput: (v) => { ws.cmyk.gain = v; ws.render(); syncPresets(); syncInfo(); },
      });
      const mark = slider({
        min: 0, max: 100, value: DEFAULT.mark, format: (v) => (v > 0 ? `标出 ${v}%` : "不标"),
        onInput: (v) => { ws.cmyk.mark = v; ws.render(); syncPresets(); syncInfo(); },
      });

      const presetBox = chips(PRESETS.map((p) => [p.key, p.label]), "none", (key) => {
        const p = PRESETS.find((x) => x.key === key);
        if (!p) return;
        Object.assign(ws.cmyk, {
          amount: p.amount, inkLimit: p.inkLimit, gcr: p.gcr, paper: p.paper, gain: p.gain, mark: p.mark,
        });
        syncSliders();
        ws.render();
        syncPresets();
        syncInfo();
      });

      function syncSliders() {
        const o = normalize(ws.cmyk);
        amount.set(o.amount);
        ink.set(o.inkLimit);
        gcr.set(o.gcr);
        paper.set(o.paper);
        gain.set(o.gain);
        mark.set(o.mark);
      }

      function syncPresets() {
        const o = normalize(ws.cmyk);
        const hit = PRESETS.find(
          (p) => p.amount === o.amount && p.inkLimit === o.inkLimit && p.gcr === o.gcr
            && p.paper === o.paper && p.gain === o.gain && p.mark === o.mark,
        );
        presetBox.set(hit ? hit.key : null);
      }

      const q = slider({ min: 30, max: 95, value: 92, format: (v) => `${v}%`, onInput: (v) => { opts.quality = v / 100; } });
      const qualityField = field("质量", q.input, q.out);
      const fmtSeg = formatSeg(["jpeg", "png", "webp"], opts.format, (f) => {
        opts.format = f;
        qualityField.hidden = f === "png";
      });
      qualityField.hidden = opts.format === "png";

      /** 整幅缩成 24×24 摸一遍最坏的那个点 —— 给一个具体数字，比说「暗部会糊」有用。 */
      function probeOverflow() {
        const src = ws.doc?.source;
        if (!src) return null;
        const size = 24;
        const cv = makeCanvas(size, size);
        const ctx = ctx2d(cv);
        ctx.drawImage(src, 0, 0, size, size);
        const d = ctx.getImageData(0, 0, size, size).data;
        let worst = 0;
        for (let i = 0; i < d.length; i += 4) {
          if (d[i + 3] === 0) continue;
          worst = Math.max(worst, inkOverflow(d[i], d[i + 1], d[i + 2], ws.cmyk));
        }
        return worst;
      }

      function syncInfo() {
        if (!ws.doc) { info.replaceChildren(statRow("提示", "先选一张图片")); return; }
        const o = normalize(ws.cmyk);
        const worst = probeOverflow();
        info.replaceChildren(
          statRow("状态", isIdentity(o) ? "未改动" : `按纸样看 ${o.amount}%`),
          statRow("油墨上限", `${o.inkLimit}%${o.inkLimit > 300 ? "（高于常规 300）" : ""}`),
          statRow("纸张", `${paperLabel(o.paper)}（${o.paper}%）`),
          statRow("画面中心的墨", worst == null ? "—" : worst > 0.02 ? `超 ${Math.round(worst * 100)}%` : "在上限内"),
          statRow("输出尺寸", `${ws.doc.width} × ${ws.doc.height}`),
        );
      }

      const resetBtn = ghostBtn("看原件", () => {
        Object.assign(ws.cmyk, DEFAULT);
        syncSliders();
        ws.render();
        syncPresets();
        syncInfo();
      });

      const exportBtn = primaryBtn("按纸样导出", () => {
        if (!ws.doc) return;
        if (isIdentity(ws.cmyk)) {
          ws.toast("打样强度是 0，跟直接导出没区别", { type: "error", ttl: 4000 });
          return;
        }
        ws.export({ format: opts.format, quality: opts.quality, suffix: "cmyk" });
      });

      const onLoad = () => { syncSliders(); syncInfo(); syncPresets(); };
      const offLoad = ws.on("load", onLoad);
      const offSelect = ws.on("select", onLoad);
      const offHist = ws.on("history", onLoad);

      onLoad();

      return {
        nodes: [
          group("纸与机", presetBox, resetBtn,
            hint("铜版纸吃得下更多墨、网点扩大也小；新闻纸反过来，暗部一糊就一片黑。"),
          ),
          group("油墨",
            field("打样强度", amount.input, amount.out),
            field("油墨上限", ink.input, ink.out),
            field("灰成分", gcr.input, gcr.out),
            hint("灰成分调高，青品黄里抽出来当黑的那部分更多：省墨、灰更稳，但彩色会发脏。"),
          ),
          group("纸",
            field("纸色", paper.input, paper.out),
            field("网点扩大", gain.input, gain.out),
          ),
          group("超墨标记",
            field("标出超限处", mark.input, mark.out),
            hint("真实印刷里超墨的那块会糊成一团、干不透、蹭脏下一张。打开标记，洋红的那些点就是印不出来的地方。"),
          ),
          group("输出格式", fmtSeg, qualityField),
          group("结果", info,
            hint("打样排在像素链最末一步：它要的是「所有效果走完之后的最终像素」，任何还在它后面的处理都不属于印刷这件事。"),
            exportBtn),
        ],
        dispose() {
          offLoad();
          offSelect();
          offHist();
        },
      };
    },
  };
}
