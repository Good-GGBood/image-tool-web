// 智能裁剪：在整张图里找"内容最密"那一扇窗，直接给三个候选。
// 打分在缩略图上做（1000px 长边足够判断"哪里有东西"），算出来的框再换算回原图。

import { el } from "../../ui/dom.js";
import { makeCanvas, ctx2d } from "../../core/encode.js";
import { RATIOS, cropOf, rankCrops } from "../../core/smartcrop.js";
import { field, group, slider, chips, primaryBtn, ghostBtn, statRow, hint } from "../controls.js";

const SAMPLE_EDGE = 1000;
const THUMB_W = 104;

/** 把原图缩到 ≤1000px 读一遍像素。k 是「原图 / 缩略图」。 */
function sample(ws) {
  const doc = ws.doc;
  const k = Math.max(1, Math.max(doc.width, doc.height) / SAMPLE_EDGE);
  const w = Math.max(1, Math.round(doc.width / k));
  const h = Math.max(1, Math.round(doc.height / k));
  const c = makeCanvas(w, h);
  const ctx = ctx2d(c);
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(doc.source, 0, 0, w, h);
  return { canvas: c, data: ctx.getImageData(0, 0, w, h).data, width: w, height: h, k: doc.width / w };
}

export function smartcropPanel(ws) {
  return {
    title: "智能裁剪",
    desc: "让程序找画面里内容最密的地方自动取景：边缘密、颜色艳的区域优先，偏心滑块管它有多看重正中间。",
    build() {
      const opts = { ratio: 1, bias: 40, zoom: 100 };
      const stats = el("div.stats");
      const row = el("div.sc-row");
      let picks = [];
      let picked = 0;
      let cached = null;

      // RATIOS 是 [键, 比值]：键当标签，比值才能拿去做算术
      const RATIO_OPTS = RATIOS.map(([key, value]) => [value, key === "free" ? "不锁" : key]);
      const ratioChips = chips(RATIO_OPTS, opts.ratio, (v) => {
        opts.ratio = v;
        run();
      });
      const bias = slider({
        min: 0,
        max: 100,
        value: opts.bias,
        format: (v) => (v === 0 ? "只看内容" : v === 100 ? "只看正中" : `${v}%`),
        onInput: (v) => {
          opts.bias = v;
          run();
        },
      });
      const zoom = slider({
        min: 50,
        max: 100,
        value: opts.zoom,
        format: (v) => `${v}%`,
        onInput: (v) => {
          opts.zoom = v;
          run();
        },
      });

      function thumbOf(s, box) {
        const h = Math.max(24, Math.round((THUMB_W * box.h) / Math.max(1, box.w)));
        const c = el("canvas", { class: "sc-thumb", width: THUMB_W, height: h });
        const ctx = ctx2d(c);
        ctx.imageSmoothingQuality = "high";
        ctx.drawImage(s.canvas, box.x, box.y, box.w, box.h, 0, 0, THUMB_W, h);
        return c;
      }

      function paint() {
        row.replaceChildren();
        if (!ws.doc) {
          stats.replaceChildren(statRow("提示", "先选一张图片"));
          return;
        }
        if (!picks.length) {
          stats.replaceChildren(statRow("提示", "点「重新找一次」"));
          return;
        }
        picks.forEach((box, i) => {
          const pic = thumbOf(cached, box);
          pic.className = "sc-thumb";
          pic.setAttribute("aria-pressed", String(i === picked));
          pic.addEventListener("click", () => {
            picked = i;
            paint();
          });
          row.append(pic);
        });
        const box = picks[picked] ?? picks[0];
        const cut = 1 - (box.w * box.h) / (ws.doc.width * ws.doc.height);
        const key = RATIOS.find(([, v]) => v === opts.ratio)?.[0] ?? "不锁";
        stats.replaceChildren(
          statRow("目标比例", opts.ratio > 0 ? key : "不锁"),
          statRow("取景框", `${Math.round(box.w * cached.k)} × ${Math.round(box.h * cached.k)}`),
          statRow("裁掉", cut > 0 ? `${Math.round(cut * 100)}%` : "没裁"),
          statRow("内容分数", (box.score * 100).toFixed(0)),
        );
      }

      /** 把选中的候选换算回原图坐标，写进裁剪状态。 */
      function apply() {
        if (!ws.doc || !picks.length) return null;
        const box = picks[picked] ?? picks[0];
        const k = cached.k;
        const rect = cropOf({ x: box.x * k, y: box.y * k, w: box.w * k, h: box.h * k }, ws.doc.width, ws.doc.height);
        ws.state.crop = rect;
        ws.showOverlay("crop");
        ws.render();
        return rect;
      }

      function run() {
        if (!ws.doc) return;
        const s = cached ?? (cached = sample(ws));
        picks = rankCrops(s.data, s.width, s.height, opts, 3);
        picked = 0;
        paint();
      }

      const againBtn = ghostBtn("重新找一次", () => run());
      const useBtn = ghostBtn("就用这个裁剪", () => {
        if (!apply()) return;
        run();
      });
      const exportBtn = primaryBtn("裁剪并下载", () => {
        if (!apply()) return;
        ws.export({ format: "png", quality: 0.92, suffix: "smartcrop" });
      });
      const resetBtn = ghostBtn("恢复整张", () => {
        if (!ws.doc) return;
        ws.state.crop = { x: 0, y: 0, w: ws.doc.width, h: ws.doc.height };
        ws.showOverlay("crop");
        ws.render();
        paint();
      });

      const onLoad = () => {
        picks = [];
        picked = 0;
        cached = null;
        if (ws.doc) run();
        else paint();
      };
      const offLoad = ws.on("load", onLoad);
      const offSelect = ws.on("select", onLoad);

      if (ws.doc) onLoad();
      else paint();

      return {
        nodes: [
          group("比例", ratioChips, hint("「不锁」就按原图比例取最大的一扇窗，只挪位置不换形状。")),
          group(
            "取景",
            field("偏心", bias.input, bias.out),
            field("取景大小", zoom.input, zoom.out),
            hint("偏心拉满是「只认正中」，拉到 0 完全让内容决定位置；取景大小往下拉，框会缩小，适合留白的头像。"),
          ),
          group("候选", row, againBtn),
          group("结果", stats, useBtn, exportBtn, resetBtn),
        ],
        dispose() {
          offLoad();
          offSelect();
          ws.hideOverlays();
        },
      };
    },
  };
}
