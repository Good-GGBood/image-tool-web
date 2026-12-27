// 照片马赛克：用列表里的其它图当色块，拼出当前这张。
//
// 跟已有几个多图工具的分工（这是它存在的理由）：
//   stitch / collage / contactsheet  都是「把图摆上去」，位置由版面定
//   photomosaic                      位置由**颜色**定 —— 先给目标图切格，每格挑最像的那张素材
//
// 预览与导出共用同一份配对结果：分析用小图（长边 640）算每格平均色，
// 配对只做一次，预览按缩小的格子画、导出按你设的块边长画。
//
// 配对依据有两档：
//   color      只比平均色 —— 便宜，但「左黑右白」和「左白右黑」的平均色都是中灰，永远分不出来
//   structure  再比 4×4 块的结构 —— 贵约 4 倍（每格多算 16 块），但能对上明暗走向

import { makeCanvas, ctx2d, encodeCanvas } from "../../core/encode.js";
import {
  ALGOS,
  BLOCK_STRIDE,
  DEFAULT,
  METRICS,
  MAX_COLS,
  MAX_REUSE,
  MAX_TILE,
  MIN_COLS,
  MIN_REUSE,
  MIN_TILE,
  blocksOf,
  cellAverages,
  cellBlocks,
  matchTiles,
  mosaicSize,
  normalize,
  paintMosaic,
  tileSignature,
  usageCount,
  worstDelta,
} from "../../core/photomosaic.js";
import { baseName, formatBytes, stripExt } from "../../core/format.js";
import { el } from "../../ui/dom.js";
import { chips, field, ghostBtn, group, hint, primaryBtn, slider, statRow } from "../controls.js";
import { download } from "../workspace.js";

const ANALYZE_EDGE = 640;
const TILE_SAMPLE = 24;

export function photoMosaicPanel(ws) {
  return {
    title: "照片马赛克",
    desc: "用列表里其它图当色块拼出这一张：每格挑颜色最像的那张素材，混回原图多少由你定。",
    build() {
      const opts = { ...DEFAULT, metric: "color" };
      const stats = el("div.stats");
      const note = el("div.hint");
      let cache = null; // { targetKey, sigs, rows, cols, assignment, tiles }
      let busy = false;

      const colSlider = slider({
        min: MIN_COLS, max: MAX_COLS, step: 1, value: opts.cols,
        format: (v) => `${v} 列`,
        onInput: (v) => { opts.cols = v; analyze(); },
      });
      const tileSlider = slider({
        min: MIN_TILE, max: MAX_TILE, step: 1, value: opts.tile,
        format: (v) => `${v} px`,
        onInput: (v) => { opts.tile = v; analyze(); },
      });
      const reuseSlider = slider({
        min: MIN_REUSE, max: MAX_REUSE, step: 1, value: opts.reuse,
        format: (v) => `${v} 次`,
        onInput: (v) => { opts.reuse = v; analyze(); },
      });
      const blendSlider = slider({
        min: 0, max: 100, step: 1, value: opts.blend,
        format: (v) => `${v}%`,
        onInput: (v) => { opts.blend = v; draw(); },
      });
      const algoChips = chips(ALGOS.map(([k, label]) => [k, label]), opts.algo, (k) => {
        opts.algo = k;
        if (k === "random") opts.seed = (opts.seed * 7 + 13) % 1e6;
        analyze();
      });
      const metricChips = chips(METRICS.map(([k, label]) => [k, label]), opts.metric, (k) => {
        opts.metric = k;
        analyze();
        draw();
        ws.render();
      });

      /** 素材 = 列表里除了当前这张之外的图 */
      function tileDocs() {
        return ws.docs.filter((d) => d !== ws.doc && d.source);
      }

      function key() {
        return `${ws.doc?.file?.name || ""}|${ws.docs.length}|${opts.cols}|${opts.algo}|${opts.seed}|${opts.reuse}|${opts.metric}`;
      }

      const wantStructure = () => opts.metric === "structure";

      /** 每张素材的平均色：缩到 24×24 取均值，比 1×1 稳；结构模式下顺便取 4×4 块 */
      function signatures(docs) {
        const blocks = wantStructure() ? new Float32Array(docs.length * BLOCK_STRIDE) : null;
        const sigs = docs.map((d, i) => {
          const c = makeCanvas(TILE_SAMPLE, TILE_SAMPLE);
          const ctx = ctx2d(c);
          ctx.drawImage(d.source, 0, 0, TILE_SAMPLE, TILE_SAMPLE);
          const px = ctx.getImageData(0, 0, TILE_SAMPLE, TILE_SAMPLE);
          if (blocks) blocks.set(blocksOf(px.data, TILE_SAMPLE, TILE_SAMPLE), i * BLOCK_STRIDE);
          return tileSignature(px.data, TILE_SAMPLE, TILE_SAMPLE);
        });
        return { sigs, blocks };
      }

      /** 目标图缩到长边 640 后切格取平均色 */
      function targetCells() {
        const src = ws.doc.source;
        const k = Math.min(1, ANALYZE_EDGE / Math.max(src.width, src.height));
        const w = Math.max(1, Math.round(src.width * k));
        const h = Math.max(1, Math.round(src.height * k));
        const c = makeCanvas(w, h);
        const ctx = ctx2d(c);
        ctx.drawImage(src, 0, 0, w, h);
        const rows = Math.max(1, Math.round((opts.cols * h) / w));
        const px = ctx.getImageData(0, 0, w, h);
        const cells = cellAverages(px.data, w, h, opts.cols, rows);
        const blocks = wantStructure() ? cellBlocks(px.data, w, h, opts.cols, rows) : null;
        return { cells, rows, w, h, blocks };
      }

      function analyze() {
        if (!ws.doc) {
          cache = null;
          refresh();
          return;
        }
        const docs = tileDocs();
        if (!docs.length) {
          cache = null;
          refresh();
          return;
        }
        const o = normalize(opts);
        Object.assign(opts, o);
        const { cells, rows, blocks: cellB } = targetCells();
        const { sigs, blocks: tileB } = signatures(docs);
        const assignment = matchTiles(cells, sigs, {
          ...opts,
          cellBlocks: cellB,
          tileBlocks: tileB,
          blockWeight: 1,
        });
        cache = { targetKey: key(), sigs, rows, cols: opts.cols, cells, assignment, docs };
        refresh();
      }

      function refresh() {
        if (!ws.doc) {
          stats.replaceChildren(statRow("提示", "先选一张图片当目标"));
          note.textContent = "";
          return;
        }
        const docs = tileDocs();
        if (!docs.length) {
          stats.replaceChildren(
            statRow("目标", ws.doc.file?.name || "当前这张"),
            statRow("提示", "列表里只有这一张 —— 再拖几张图进来当素材"),
          );
          note.textContent = "";
          return;
        }
        if (!cache) {
          stats.replaceChildren(statRow("提示", "点「重新配对」试一次"));
          return;
        }
        const size = mosaicSize(opts.cols, cache.rows, opts.tile);
        const used = usageCount(cache.assignment, cache.sigs.length);
        const kinds = [...used].filter((n) => n > 0).length;
        stats.replaceChildren(
          statRow("目标", ws.doc.file?.name || "当前这张"),
          statRow("格子", `${opts.cols} × ${cache.rows} = ${opts.cols * cache.rows} 格`),
          statRow("输出", `${size.width} × ${size.height}`),
          statRow("素材", `${docs.length} 张（用了 ${kinds} 种）`),
          statRow("配对依据", opts.metric === "structure" ? "结构 4 × 4" : "平均色"),
          statRow("最差一格", `Δ ${worstDelta(cache.cells, cache.sigs, cache.assignment).toFixed(0)}`),
        );
        note.textContent =
          opts.reuse * docs.length < opts.cols * cache.rows
            ? `素材不够铺满：${docs.length} 张 × 每张 ${opts.reuse} 次 = ${opts.reuse * docs.length} 格，多出来的格子会挑用得最少的那张。`
            : "";
      }

      function draw() {
        if (!cache || !ws.doc) return;
        const plan0 = mosaicSize(opts.cols, cache.rows, opts.tile);
        const boxW = Math.max(80, ws.stage.clientWidth - 40);
        const boxH = Math.max(80, ws.stage.clientHeight - 40);
        const k = Math.min(1, boxW / plan0.width, boxH / plan0.height);
        const cell = Math.max(1, Math.round(opts.tile * k));
        const plan = {
          cols: opts.cols,
          rows: cache.rows,
          tile: cell,
          width: opts.cols * cell,
          height: cache.rows * cell,
          assignment: cache.assignment,
        };
        const c = ws.canvas;
        c.width = plan.width;
        c.height = plan.height;
        c.style.width = `${c.width}px`;
        c.style.height = `${c.height}px`;
        const ctx = c.getContext("2d");
        ctx.clearRect(0, 0, c.width, c.height);
        paintMosaic(ctx, plan, opts, {
          tiles: cache.docs.map((d) => d.source),
          target: ws.doc.source,
          drawImage: (cx, src, sx, sy, sw, sh, dx, dy, dw, dh) => cx.drawImage(src, sx, sy, sw, sh, dx, dy, dw, dh),
        });
        ws.preview = { width: c.width, height: c.height, out: plan0, scale: c.width / plan0.width };
      }

      ws.drawCustom = () => {
        if (!cache) return;
        draw();
      };

      const buildBtn = primaryBtn("拼一张并下载", async () => {
        if (busy || !cache || !ws.doc) return;
        busy = true;
        buildBtn.disabled = true;
        ws.status.show("正在铺格子…");
        try {
          const size = mosaicSize(opts.cols, cache.rows, opts.tile);
          const canvas = makeCanvas(size.width, size.height);
          paintMosaic(ctx2d(canvas), { ...size, cols: opts.cols, rows: cache.rows, tile: opts.tile, assignment: cache.assignment }, opts, {
            tiles: cache.docs.map((d) => d.source),
            target: ws.doc.source,
            drawImage: (cx, src, sx, sy, sw, sh, dx, dy, dw, dh) => cx.drawImage(src, sx, sy, sw, sh, dx, dy, dw, dh),
          });
          const blob = await encodeCanvas(canvas, { format: "png" });
          const base = stripExt(baseName(ws.doc.file?.name || "image")) || "image";
          download(blob, `${base}-mosaic.png`);
          ws.status.done(`已导出 ${size.width} × ${size.height} · ${formatBytes(blob.size)}`);
        } catch (err) {
          ws.toast(`拼不出来：${err.message || err}`, { type: "error", ttl: 5000 });
          ws.status.error("拼不出来");
        } finally {
          busy = false;
          buildBtn.disabled = false;
        }
      });

      const againBtn = ghostBtn("重新配对", () => {
        opts.seed = (opts.seed * 31 + 7) % 1e6;
        analyze();
        draw();
        ws.render();
      });

      const onDocs = () => {
        cache = null;
        analyze();
        draw();
        ws.render();
      };
      const offLoad = ws.on("load", onDocs);
      const offDocs = ws.on("docs", onDocs);
      const offSelect = ws.on("select", onDocs);

      analyze();

      return {
        nodes: [
          group("来源", hint("当前这张当目标，列表里其它图当素材。素材至少两张才看得出来。")),
          group(
            "格子",
            field("列数", colSlider.input, colSlider.out),
            field("每块", tileSlider.input, tileSlider.out),
          ),
          group(
            "配对",
            algoChips,
            field("依据", metricChips),
            field("每张最多", reuseSlider.input, reuseSlider.out),
            note,
            hint("「结构」会比「平均色」慢约 4 倍：每格多算 16 块的平均色，换来明暗走向能对上。"),
          ),
          group("成图", field("混回原图", blendSlider.input, blendSlider.out), stats),
          group("带走", buildBtn, againBtn, hint("输出是 PNG。混回 100% 时看到的就是原图，0% 是纯素材拼贴。")),
        ],
        dispose() {
          offLoad();
          offDocs();
          offSelect();
          ws.drawCustom = null;
        },
      };
    },
  };
}
